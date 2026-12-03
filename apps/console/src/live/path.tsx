/**
 * Путь Фина по одному ходу — спокойная вертикальная линия шагов. Шаг появляется в тот момент, когда шлюз
 * его сделал; пока ход идёт, следующий шаг тихо отмечен «…». В каждом шаге — одна-две строки настоящих данных:
 * что понял (намерение и параметры), куда сходил (шаги и запросы в банк со временем), что проверил или
 * посчитал, что ответил (числа-факты подчёркнуты), и что с подписью.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatInt, formatMoney, formatSeconds } from '@app/shared';
import type { TurnTrace } from './trace';

const INTENT: Record<string, string> = {
  BALANCE: 'Остаток на счетах',
  FIND_OPS: 'Поиск платежей',
  PAY_NEW: 'Новый платёж',
  PAY_REPEAT: 'Повтор платежа',
  FORECAST: 'Хватит ли денег',
  DOC_STATUS: 'Статус документа',
  EXPLAIN: 'Объяснение «почему»',
  CANCEL: 'Отмена',
  NAVIGATE: 'Переход в раздел',
  CP_INFO: 'Справка о контрагенте',
  HELP: 'Что умеет Фин',
  OUT_OF_SCOPE: 'Вопрос не по банку',
  UNKNOWN: 'Не понял',
  FREE_TODAY: 'Свободно сегодня',
  RECONCILE: 'Сверка',
  DOC_BUILD: 'Документ по платежам',
  SMALLTALK: 'Разговор',
};
const SOURCE: Record<string, string> = { text: 'написал', voice: 'сказал голосом', chip: 'нажал подсказку', quick_action: 'нажал кнопку' };

const sec = (ms: number) => (ms < 1000 ? `${formatInt(Math.round(ms))} мс` : formatSeconds(ms));

function total(t: TurnTrace) {
  const ends = t.spans.map((s) => s.end ?? s.start);
  return Math.max(t.tEnd ?? 0, ...ends, t.t0 + 1) - t.t0;
}

/** Часы хода: пока ход идёт — от начала до сейчас, потом — его длина. */
function useClock(t: TurnTrace) {
  const live = !t.tEnd && Date.now() - t.t0 < 60000;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(id);
  }, [live]);
  return { live, now: live ? Date.now() - t.t0 : total(t) };
}

/** Параметры разбора человеческим языком: «получатель ООО «Ромашка» · сумма 5 000,00 BYN · период ноябрь». */
function params(t: TurnTrace): string[] {
  const s = t.slots ?? {};
  const out: string[] = [];
  if (s.counterparty) out.push(`получатель ${String(s.counterparty)}`);
  if (typeof s.amount === 'number') out.push(`сумма ${formatMoney(Math.round(s.amount * 100))}`);
  const p = s.period as { kind?: string; from?: string | null; to?: string | null } | undefined;
  if (p?.from && p?.to) out.push(`период ${p.from.split('-').reverse().join('.')} — ${p.to.split('-').reverse().join('.')}`);
  else if (p?.kind && p.kind !== 'none') out.push(`период: ${p.kind === 'month' ? 'месяц' : p.kind === 'today' ? 'сегодня' : p.kind === 'week' ? 'неделя' : p.kind}`);
  if (s.account_hint) out.push(`счёт ${String(s.account_hint)}`);
  return out;
}

interface Step {
  key: string;
  title: string;
  at: number | null; // мс от начала хода, когда шаг завершён (null — ещё нет)
  body: ReactNode;
  tone?: 'warn' | 'bad';
}

function stepsOf(t: TurnTrace, now: number): Step[] {
  const rel = (abs: number | null | undefined) => (abs === null || abs === undefined ? null : abs - t.t0);
  const steps: Step[] = [];
  steps.push({
    key: 'heard',
    title: 'Услышал',
    at: 0,
    body: <p className="p-muted">Клиент {SOURCE[t.source] ?? t.source} фразу. Модель получает только её и расчётную дату — данных банка у неё нет.</p>,
  });

  const nlu = t.spans.find((s) => s.id === 'nlu');
  const model = t.parser === 'model' || t.parser === 'llm';
  const pr = params(t);
  steps.push({
    key: 'nlu',
    title: 'Понял',
    at: nlu && t.intent ? rel(nlu.end) : null,
    body: (
      <>
        <p className="p-lead">{INTENT[t.intent ?? ''] ?? t.intent}</p>
        {pr.length ? <p className="p-muted">{pr.join(' · ')}</p> : null}
        <p className="p-meta">{model ? 'Локальная модель на этом Mac' : 'Правила разбора, без модели'}{t.nluMs !== undefined ? ` · ${sec(t.nluMs)}` : ''}</p>
      </>
    ),
  });

  const work = t.spans.filter((s) => s.kind === 'step');
  const calls = t.spans.filter((s) => s.kind === 'bank');
  if (work.length || calls.length || !t.tEnd) {
    const doneWork = work.filter((s) => s.end !== null && s.end - t.t0 <= now);
    const last = [...doneWork, ...calls.filter((c) => c.end !== null && c.end - t.t0 <= now)].reduce((m, s) => Math.max(m, s.end ?? 0), 0);
    const allDone = work.length > 0 && doneWork.length === work.length;
    steps.push({
      key: 'data',
      title: 'Собрал данные',
      at: allDone ? rel(last) : null,
      body: (
        <>
          <ul className="p-list">
            {work
              .filter((s) => s.start - t.t0 <= now)
              .slice(0, 3)
              .map((s) => {
                const inner = calls.filter((c) => c.start >= s.start && (s.end === null || c.start < s.end));
                return (
                  <li key={s.id}>
                    <span className="li-title">{s.title}</span>
                    <span className="li-res">{s.end !== null && s.end - t.t0 <= now ? s.sub || 'готово' : '…'}</span>
                    <span className="li-time">{s.end !== null && s.end - t.t0 <= now ? sec(s.end - s.start) : ''}</span>
                    {inner.length ? <span className="li-sub">банк: {inner.map((c) => c.title.replace(/^GET /, '')).join(', ')}</span> : null}
                  </li>
                );
              })}
          </ul>
          {work.filter((s) => s.start - t.t0 <= now).length > 3 ? <p className="p-more">ещё {work.filter((s) => s.start - t.t0 <= now).length - 3} шага</p> : null}
          <p className="p-meta">Только чтение из банка. Записать в банк может один модуль — отправка, и только после подписи клиента.</p>
        </>
      ),
    });
  }

  if (t.checks.length && t.card) {
    const card = t.spans.find((s) => s.id === 'card');
    const ok = t.checks.filter((c) => c.status === 'ok').length;
    const notes = t.checks.filter((c) => c.status !== 'ok' && c.status !== 'info');
    steps.push({
      key: 'checks',
      title: 'Проверил',
      at: card ? rel(card.start) : null,
      tone: notes.length ? 'warn' : undefined,
      body: (
        <>
          <p className="p-lead">
            {t.checks.length} проверок: {ok} в порядке{notes.length ? `, ${notes.length} ${notes.length === 1 ? 'замечание' : 'замечания'}` : ''}
          </p>
          {notes.length ? (
            <ul className="p-notes">
              {notes.slice(0, 3).map((c) => (
                <li key={c.ruleId}>
                  <b>{c.title ?? c.ruleId}</b> {c.text}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ),
    });
  } else if (t.forecast) {
    const calc = t.spans.find((s) => s.kind === 'calc');
    const i = t.forecast.inputs;
    const r = t.forecast.result;
    const m = (k: string) => (typeof i[k] === 'number' ? formatMoney(i[k] as number) : '—');
    steps.push({
      key: 'calc',
      title: 'Посчитал',
      at: calc ? rel(calc.start) : null,
      body: (
        <>
          <p className="p-formula">{t.forecast.formula}</p>
          <p className="p-muted">
            остаток {m('B')} · траты за {formatInt(Number(i.N ?? 0))} дн. {m('S')} · до конца месяца {formatInt(Number(i.D ?? 0))} дн.
          </p>
          <p className="p-meta">Расчёт по формуле, без модели{typeof r.runwayDays === 'number' ? ` · хватит на ${formatInt(r.runwayDays)} дн.` : ''}</p>
        </>
      ),
    });
  }

  const ans = t.spans.find((s) => s.kind === 'answer');
  const text = t.answer.filter((b) => Array.isArray(b.lines));
  const facts = text.flatMap((b) => b.lines!.flatMap((l) => l.segments.filter((s) => s.factId))).length;
  steps.push({
    key: 'answer',
    title: 'Ответил',
    at: ans ? rel(ans.start) : null,
    body: (
      <>
        <div className="p-answer">
          {text
            .flatMap((b) => b.lines!)
            .slice(0, 3)
            .map((l, j) => (
              <p key={j}>
                {l.segments.map((s, k) =>
                  s.factId ? (
                    <span key={k} className="fact" title={`факт ${s.factId}`}>
                      {s.display}
                    </span>
                  ) : (
                    <span key={k}>{s.text}</span>
                  ),
                )}
              </p>
            ))}
        </div>
        <p className="p-meta">
          Текст — из каталога ответов{text[0]?.templateId ? ` (${text[0].templateId})` : ''}
          {facts ? ` · подчёркнутые числа (${facts}) взяты из данных банка или расчёта` : ''}
        </p>
      </>
    ),
  });

  if (t.card) {
    const sign = t.spans.find((s) => s.kind === 'sign');
    const sub = t.spans.find((s) => s.kind === 'submit');
    const card = t.spans.find((s) => s.id === 'card');
    const resolved = card?.end !== null && card?.end !== undefined;
    steps.push({
      key: 'sign',
      title: sub ? 'Отправлено в банк' : sign ? 'Подписано' : resolved ? 'Без подписи' : 'Ждёт подписи',
      at: sub ? rel(sub.start) : sign ? rel(sign.start) : resolved ? rel(card!.end) : null,
      tone: sub?.status === 'error' ? 'bad' : undefined,
      body: (
        <>
          <p className="p-lead">
            {t.card.amount} → {t.card.payee}
          </p>
          <p className="p-muted">
            {sub ? `${sub.title} · ${sub.sub}` : sign ? sign.sub : resolved ? card?.sub : `Клиент подтверждает свайпом и кодом телефона · отпечаток ${t.card.fingerprint}`}
          </p>
          <p className="p-meta">В банке ничего не создаётся, пока клиент не подписал на своём телефоне.</p>
        </>
      ),
    });
  }
  return steps;
}

export function PathView({ t, client }: { t: TurnTrace; client?: string }) {
  const { live, now } = useClock(t);
  const box = useRef<HTMLDivElement>(null);
  const steps = stepsOf(t, now);
  // показываем сделанные шаги и один следующий (пока ход идёт)
  const firstPending = steps.findIndex((s) => s.at === null || s.at > now);
  const visible = firstPending < 0 ? steps : steps.slice(0, firstPending + (live || t.waiting ? 1 : 0));
  // пока ход идёт, держим в кадре последний шаг
  useEffect(() => {
    if (live && box.current) box.current.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' });
  }, [visible.length, live]);
  return (
    <div className="path" ref={box}>
      <div className="p-head">
        <div className="p-who">
          {client ?? 'клиент'} · {new Date(t.t0).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
        </div>
        <h1 className="p-phrase">«{t.text}»</h1>
        <div className="p-total">{live ? `Фин работает · ${sec(now)}` : `Ответ за ${sec(total(t))}`}</div>
      </div>
      <ol className="p-steps">
        {visible.map((s, i) => {
          const done = s.at !== null && s.at <= now;
          return (
            <li key={s.key} className={`p-step step-${s.key} ${done ? 'done' : 'pending'} ${s.tone ? `tone-${s.tone}` : ''}`} style={{ animationDelay: `${Math.min(i, 3) * 40}ms` }}>
              <span className="p-node" aria-hidden />
              <div className="p-row">
                <span className="p-title">{s.title}</span>
                <span className="p-at">{done && s.at ? `+${sec(s.at)}` : ''}</span>
              </div>
              {done ? <div className="p-body">{s.body}</div> : <div className="p-body p-wait">…</div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function Recent({ turns, selected, names, onPick }: { turns: TurnTrace[]; selected: string | null; names: Record<string, string>; onPick: (id: string) => void }) {
  return (
    <div className="recent">
      <div className="r-title">Недавние</div>
      {[...turns]
        .reverse()
        .slice(0, 12)
        .map((t) => (
          <button key={t.id} type="button" className={`r-item ${t.id === selected ? 'on' : ''}`} onClick={() => onPick(t.id)}>
            <span className="r-text">{t.text}</span>
            <span className="r-meta">
              {INTENT[t.intent ?? ''] ?? '…'} · {sec(total(t))}
              {t.waiting ? ' · ждёт подписи' : ''}
            </span>
            <span className="r-who">{names[t.sid] ?? ''}</span>
          </button>
        ))}
    </div>
  );
}
