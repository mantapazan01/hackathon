import { useEffect, useMemo, useRef, useState } from 'react';
import { api, AUDIT_EXPORT_URL } from '../lib/api';
import { ACTOR_LABEL, entrySummary, entryTone, formatInt, plural, timeOf, TYPE_LABEL, TYPE_ORDER } from '../lib/format';
import type { StreamState } from '../lib/hooks';
import type { AuditEntry, ConsentResult, VerifyResult } from '../lib/types';
import { Modal, Panel, useAction } from '../ui/ui';

const SHOW_MAX = 400;

type Verify = (VerifyResult & { at: string }) | null;
type Consent = { state: 'loading' } | { state: 'done'; r: ConsentResult } | { state: 'error'; message: string };

function typeRank(t: string): number {
  const i = TYPE_ORDER.indexOf(t);
  return i < 0 ? 999 : i;
}

function ConsentLine({ c }: { c: Consent }) {
  if (c.state === 'loading') return <div className="consent">Проверяю подпись…</div>;
  if (c.state === 'error') return <div className="consent is-bad">Не удалось проверить: {c.message}</div>;
  const r = c.r;
  return r.ok ? (
    <div className="consent is-ok">
      Подпись действительна · ключ <b className="mono">{r.certificateSerial}</b>
      {r.deviceLabel ? <> · устройство «{r.deviceLabel}»</> : null} · хэш документа <span className="mono">{r.docHash.slice(0, 16)}…</span>
    </div>
  ) : (
    <div className="consent is-bad">
      Подпись не прошла проверку · ключ <b className="mono">{r.certificateSerial}</b>
      {r.deviceLabel ? <> · устройство «{r.deviceLabel}»</> : ' · ключ у банка не найден'}
    </div>
  );
}

/** Блок «Журнал» (tz/04, раздел 4; tz/10): лента событий, проверка цепочки, порча записи, проверка подписи. */
export function Journal(props: { entries: AuditEntry[]; stream: StreamState; replace: (e: AuditEntry) => void }) {
  const { entries } = props;
  const { busy, run } = useAction();
  const [type, setType] = useState('');
  const [verify, setVerify] = useState<Verify>(null);
  const [tampered, setTampered] = useState<number[]>([]);
  const [consent, setConsent] = useState<Record<number, Consent>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [tamperAsk, setTamperAsk] = useState<string | null>(null);
  const rowRefs = useRef(new Map<number, HTMLLIElement>());
  const chainId = entries[0]?.hash ?? '';

  // новая цепочка после сброса демо — прежние отметки к ней не относятся
  useEffect(() => {
    setTampered([]);
    setConsent({});
    setVerify(null);
    setOpen(null);
  }, [chainId]);

  const types = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => typeRank(a[0]) - typeRank(b[0]) || a[0].localeCompare(b[0]));
  }, [entries]);

  const broken = verify && !verify.ok ? verify.brokenAtSeq : null;
  const shown = useMemo(() => {
    const list = (type ? entries.filter((e) => e.type === type) : entries).slice(-SHOW_MAX).reverse();
    if (broken !== null && !list.some((e) => e.seq === broken)) {
      const b = entries.find((e) => e.seq === broken);
      if (b) list.push(b);
    }
    return list;
  }, [entries, type, broken]);

  const scrollTo = (seq: number) =>
    requestAnimationFrame(() => rowRefs.current.get(seq)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));

  const doVerify = async () => {
    const r = await run('verify', api.verify);
    if (!r) return;
    setVerify({ ...r, at: new Date().toISOString() });
    if (!r.ok) {
      setType('');
      setOpen(r.brokenAtSeq);
      scrollTo(r.brokenAtSeq);
    }
  };

  const middleSeq = entries.length ? entries[Math.floor(entries.length / 2)].seq : 1;

  const doTamper = async (seq: number) => {
    setTamperAsk(null);
    const ok = await run('tamper', () => api.tamper(seq), `Запись № ${seq} изменена в обход цепочки`);
    if (!ok) return;
    setTampered((xs) => [...new Set([...xs, seq])]);
    const fresh = await api.audit({ afterSeq: seq - 1, limit: 1 }).catch(() => []);
    if (fresh[0]?.seq === seq) props.replace(fresh[0]);
    await doVerify();
  };

  const checkConsent = async (seq: number) => {
    setConsent((c) => ({ ...c, [seq]: { state: 'loading' } }));
    try {
      const r = await api.consent(seq);
      setConsent((c) => ({ ...c, [seq]: { state: 'done', r } }));
    } catch (e) {
      setConsent((c) => ({ ...c, [seq]: { state: 'error', message: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const tamperSeq = tamperAsk === null ? NaN : Number(tamperAsk);
  const tamperValid = Number.isInteger(tamperSeq) && entries.some((e) => e.seq === tamperSeq);

  return (
    <Panel
      id="journal"
      title="Журнал"
      className="journal"
      aside={
        <span className={`stream-state ${props.stream === 'error' ? 'is-off' : props.stream === 'connecting' ? 'is-wait' : ''}`}>
          {props.stream === 'error'
            ? 'поток журнала: нет связи'
            : `${formatInt(entries.length)} ${plural(entries.length, 'запись', 'записи', 'записей')}${props.stream === 'open' ? ' · вживую' : ''}`}
        </span>
      }
    >
      <div className="journal-tools">
        <label className="select">
          <span className="sr-only">Фильтр по типу</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Все типы</option>
            {types.map(([t, n]) => (
              <option key={t} value={t}>
                {t}
                {TYPE_LABEL[t] ? ` — ${TYPE_LABEL[t]}` : ''} ({n})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-primary" disabled={busy === 'verify'} onClick={() => void doVerify()}>
          {busy === 'verify' ? 'Проверяю…' : 'Проверить целостность'}
        </button>
        <button type="button" className="btn btn-outline-coral" disabled={!entries.length || busy === 'tamper'} onClick={() => setTamperAsk(String(middleSeq))}>
          Испортить запись
        </button>
        <a className="btn btn-ghost" href={AUDIT_EXPORT_URL} download="audit.jsonl">
          Выгрузить JSONL
        </a>
      </div>

      {verify ? (
        verify.ok ? (
          <div className="verdict is-ok" role="status">
            <b>Цепочка в порядке:</b> {formatInt(verify.count)} {plural(verify.count, 'запись', 'записи', 'записей')} · проверено в {timeOf(verify.at)}
          </div>
        ) : (
          <div className="verdict is-bad" role="alert">
            <b>Цепочка нарушена на записи № {verify.brokenAtSeq}</b> · хэш не сходится: ожидалось <span className="mono">{verify.expected.slice(0, 12)}…</span>, получено{' '}
            <span className="mono">{verify.actual.slice(0, 12)}…</span>
            <button type="button" className="link" onClick={() => scrollTo(verify.brokenAtSeq)}>
              показать
            </button>
          </div>
        )
      ) : null}

      {shown.length ? (
        <ol className="audit-list scroll">
          {shown.map((e) => {
            const tone = entryTone(e);
            const isBroken = broken === e.seq;
            const isTampered = tampered.includes(e.seq);
            const c = consent[e.seq];
            const expanded = open === e.seq;
            return (
              <li
                key={e.seq}
                ref={(el) => {
                  if (el) rowRefs.current.set(e.seq, el);
                  else rowRefs.current.delete(e.seq);
                }}
                className={`audit-row ${tone ? `tone-${tone}` : ''} ${isBroken ? 'is-broken' : ''} ${isTampered ? 'is-tampered' : ''} ${expanded ? 'is-open' : ''}`}
              >
                <button type="button" className="audit-main" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : e.seq)}>
                  <span className="audit-seq">№ {e.seq}</span>
                  <span className="audit-time">{timeOf(e.ts)}</span>
                  <span className={`actor actor-${e.actor}`}>{ACTOR_LABEL[e.actor] ?? e.actor}</span>
                  <span className="audit-type" title={TYPE_LABEL[e.type]}>
                    {e.type}
                  </span>
                  <span className="audit-summary">
                    {isBroken ? <b className="coral">изменена · </b> : isTampered ? <b className="coral">испорчена · </b> : null}
                    {entrySummary(e)}
                  </span>
                </button>
                {e.type === 'confirmation.granted' ? (
                  <div className="audit-actions">
                    <button type="button" className="btn btn-small btn-mint" disabled={c?.state === 'loading'} onClick={() => void checkConsent(e.seq)}>
                      Проверить подпись
                    </button>
                    {c ? <ConsentLine c={c} /> : null}
                  </div>
                ) : null}
                {expanded ? (
                  <div className="audit-detail">
                    <div className="kv">
                      <span>Сессия</span>
                      <span className="mono">{e.sessionId}</span>
                      <span>Ход</span>
                      <span className="mono">{e.turnId ?? '—'}</span>
                      <span>Хэш</span>
                      <span className="mono">{e.hash}</span>
                      <span>Предыдущий</span>
                      <span className="mono">{e.prevHash}</span>
                    </div>
                    <pre className="mono payload">{JSON.stringify(e.payload, null, 2)}</pre>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="empty">
          {props.stream === 'error' ? 'Нет связи с журналом шлюза. Переподключаюсь…' : type ? 'Записей этого типа нет.' : 'Журнал пуст. Записи появятся, когда клиент начнёт сессию.'}
        </div>
      )}

      {tamperAsk !== null ? (
        <Modal
          title="Испортить запись журнала"
          onClose={() => setTamperAsk(null)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setTamperAsk(null)}>
                Отмена
              </button>
              <button type="button" className="btn btn-danger" disabled={!tamperValid} onClick={() => void doTamper(tamperSeq)}>
                Испортить
              </button>
            </>
          }
        >
          <p>Шлюз поменяет один символ в данных записи в обход цепочки хэшей. После этого проверка целостности покажет эту запись.</p>
          <label className="field">
            <span>Номер записи (от {entries[0]?.seq ?? 1} до {entries[entries.length - 1]?.seq ?? 1})</span>
            <input
              type="number"
              inputMode="numeric"
              min={entries[0]?.seq ?? 1}
              max={entries[entries.length - 1]?.seq ?? 1}
              value={tamperAsk}
              onChange={(ev) => setTamperAsk(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && tamperValid) void doTamper(tamperSeq);
              }}
            />
          </label>
          {tamperValid ? (
            <p className="muted">
              Запись № {tamperSeq}: {entries.find((x) => x.seq === tamperSeq)?.type}
            </p>
          ) : (
            <p className="coral">Такой записи нет</p>
          )}
        </Modal>
      ) : null}
    </Panel>
  );
}
