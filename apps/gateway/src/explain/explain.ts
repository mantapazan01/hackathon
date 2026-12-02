/**
 * Движок объяснений (tz/08-agent-core.md, раздел 7): вход — записи журнала одного хода, выход — блоки по структуре
 * tz/03-dialogs.md, 7.6. Модель не участвует. Объяснение использует те же факты, что и основной ответ хода.
 */
import { EXPLAIN_TEXT, EXPLAIN_TITLE, INTENT_TITLE, LABEL_TITLE, fillSegments, formatMoney, formatTimeSec, type Block, type Intent, type Seg, type TextLine } from '@app/shared';
import type { AuditEntry } from '../audit/log';
import type { Gateway } from '../core';
import type { Fact } from '../facts';
import { loadFacts } from '../orchestrator/reply';
import { line, tl } from '../render/blocks';

const ENDPOINT_TITLE: Record<string, string> = {
  clients: 'Профиль клиента',
  counterparties: 'Справочник контрагентов',
  balance: 'Остаток по счёту',
  documents: 'История документов',
  'documents.create': 'Создание документа',
  'documents.patch': 'Заполнение реквизитов',
  'documents.sign': 'Отправка с подписью',
};

const STAGE_TEXT: Record<string, string> = { create: 'Создаю документ в банке', patch: 'Заполняю реквизиты', sign: 'Отправляю с вашей подписью' };

const ref = (f: Fact) => ({ factId: f.id, display: f.display, label: f.label });

export function explainTurn(gw: Gateway, turnId: string, opts: { number?: string | null } = {}): { blocks: Block[]; factIds: string[] } | null {
  const entries = gw.audit.list({ turnId, limit: 5000 });
  if (!entries.length) return null;
  const facts = loadFacts(gw, turnId);
  const msg = [...entries].reverse().find((e) => e.type === 'agent.message');
  const spec = (msg?.payload.explain ?? null) as { kind: string; slots: Record<string, string>; assumptions?: string[]; gaps?: string[]; notDone?: string } | null;
  const user = entries.find((e) => e.type === 'user.message');
  const parsed = entries.find((e) => e.type === 'nlu.parsed');
  const sections: Array<{ title: string; lines: TextLine[] }> = [];

  // Вопрос о числе: «откуда 36 898,01?»
  if (opts.number) {
    const norm = (s: string) => s.replace(/[\s\u00a0]/g, '').replace(/BYN$/i, '').replace(/[−-]/, '-');
    const f = facts.find((x) => norm(x.display) === norm(opts.number!));
    if (f) {
      const lines: TextLine[] = [];
      if (f.source.type === 'calc') {
        const inputs = f.source.inputs.map((id) => facts.find((x) => x.id === id)).filter(Boolean) as Fact[];
        const formula = humanFormula(f, inputs);
        lines.push(tl(EXPLAIN_TEXT.number.basis, { number: ref(f), fact_title: f.title, formula_text: formula, inputs: inputs.map((i) => `${i.display} — ${i.title} (${sourceText(i, facts)})`).join('; ') || '—' }));
      } else lines.push(line([ref(f), { text: ` — это ${f.title}. Источник: ${sourceText(f, facts)}.` }]));
      sections.push({ title: EXPLAIN_TITLE.basis, lines });
      return { blocks: [{ type: 'explain', sections, explainedTurnId: turnId }], factIds: [f.id] };
    }
  }

  if (user) sections.push({ title: EXPLAIN_TITLE.asked, lines: [line([{ text: `«${String(user.payload.text)}»` }])] });
  if (parsed) {
    const intent = String(parsed.payload.intent) as Intent;
    const parser = parsed.payload.parser === 'model' ? 'разобрала модель' : parsed.payload.parser === 'router' ? 'кнопка или контекст' : 'разобрано по правилам';
    const resolved = [...entries].reverse().find((e) => e.type === 'params.resolved');
    const params = resolved ? paramsText(resolved.payload.resolved as Record<string, unknown>) : '';
    sections.push({ title: EXPLAIN_TITLE.understood, lines: [line([{ text: `${INTENT_TITLE[intent] ?? intent}${params ? `; ${params}` : ''} (${parser})` }])] });
  }

  // Что я сделал: пары api.request / api.response по порядку
  const did: TextLine[] = [];
  const reqs = entries.filter((e) => e.type === 'api.request');
  let k = 0;
  for (const r of reqs) {
    const resp = entries.find((e) => e.type === 'api.response' && e.payload.callId === r.payload.callId);
    const ep = String(r.payload.endpoint ?? '');
    const status = resp ? resp.payload.status : 'нет ответа';
    const summary = resp ? String(resp.payload.summary ?? status) : 'нет ответа';
    did.push(line([{ text: `${++k}. ${ENDPOINT_TITLE[ep] ?? ep} — ${summary} (${r.payload.method} ${r.payload.path}, запрос ${String(r.payload.requestId).slice(0, 8)})` }]));
  }
  const rules = entries.filter((e) => e.type === 'rule.evaluated');
  if (rules.length) {
    const cnt = (s: string) => rules.filter((r) => r.payload.status === s).length;
    did.push(line([{ text: `${++k}. Проверка «Второй контролёр» — ${rules.length} пунктов: ок ${cnt('ok')}, справочно ${cnt('info')}, предупреждений ${cnt('warn')}, блоков ${cnt('block')}` }]));
  }
  const granted = entries.find((e) => e.type === 'confirmation.granted');
  if (granted) did.unshift(line([{ text: `Подтверждение получено: подпись устройства проверена ключом ${String(granted.payload.certificateSerial)}` }]));
  if (did.length) sections.push({ title: EXPLAIN_TITLE.did, lines: did });

  // На чём основан вывод
  const basis = spec ? basisLines(spec, entries, facts) : [];
  if (basis.length) sections.push({ title: EXPLAIN_TITLE.basis, lines: basis });

  const fromBank = facts.filter((f) => f.source.type === 'api' && f.label === 'fact').slice(0, 8);
  if (fromBank.length) sections.push({ title: EXPLAIN_TITLE.facts, lines: fromBank.map((f) => line([{ text: `${capital(f.title)}: ` }, ref(f), { text: ` (${sourceText(f, facts)})` }], 'fact')) });
  const assumptions = spec?.assumptions ?? [];
  if (assumptions.length) sections.push({ title: EXPLAIN_TITLE.assumptions, lines: assumptions.map((a) => line([{ text: a }], 'assumption')) });
  const gaps = spec?.gaps ?? [];
  if (gaps.length) sections.push({ title: EXPLAIN_TITLE.gaps, lines: gaps.map((g) => line([{ text: g }], 'gap')) });
  const notDone = spec ? notDoneText(spec, entries) : null;
  if (notDone) sections.push({ title: EXPLAIN_TITLE.notDone, lines: [line([{ text: notDone }])] });

  const ids = new Set<string>();
  for (const s of sections) for (const l of s.lines) for (const seg of l.segments) if ('factId' in seg) ids.add(seg.factId);
  return { blocks: [{ type: 'explain', sections, explainedTurnId: turnId }], factIds: [...ids] };
}

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function paramsText(r: Record<string, unknown>): string {
  const out: string[] = [];
  if (r.counterparty) out.push(`получатель ${r.counterparty}`);
  if (typeof r.amountKopecks === 'number') out.push(`сумма ${formatMoney(r.amountKopecks)}`);
  if (r.period && typeof r.period === 'object') {
    const p = r.period as { from: string; to: string };
    out.push(`период ${p.from.split('-').reverse().join('.')}–${p.to.split('-').reverse().join('.')}`);
  }
  if (r.selector) out.push(`выбор: ${r.selector}`);
  if (r.purposeQuery) out.push(`назначение «${r.purposeQuery}»`);
  return out.join(', ');
}

function sourceText(f: Fact, all: Fact[]): string {
  const s = f.source;
  if (s.type === 'api') return `${s.endpoint}, запрос ${s.requestId.slice(0, 8)}, поле ${s.jsonPath}, ${formatTimeSec(s.receivedAt)}`;
  if (s.type === 'calc') {
    const inputs = s.inputs.map((id) => all.find((x) => x.id === id)?.display).filter(Boolean);
    return `расчёт: ${s.formula}${inputs.length ? ` из ${inputs.join(', ')}` : ''}`;
  }
  if (s.type === 'user') return 'ваше сообщение';
  return `настройка ${s.key}`;
}

function humanFormula(f: Fact, inputs: Fact[]): string {
  if (f.title === 'остаток к концу месяца' && inputs.length >= 3) return `${inputs[0].display} − ${inputs[1].display} − ${inputs[2].display}`;
  return `${f.source.type === 'calc' ? f.source.formula : ''}`;
}

function basisLines(spec: { kind: string; slots: Record<string, string> }, entries: AuditEntry[], facts: Fact[]): TextLine[] {
  const s = spec.slots;
  const E = EXPLAIN_TEXT;
  const T = (tpl: string, slots: Record<string, string>) => [line(fillSegments(tpl, slots) as Seg[])];
  try {
    switch (spec.kind) {
      case 'find':
        return T(E.find.basis, { n_total: s.n_total, n_match: s.n_match, unp: s.unp });
      case 'findSum':
        return [line([{ text: `Из ${s.n_total} документов за период отобрал ${s.n_match}${s.filters ? ` (${s.filters})` : ''} и сложил суммы.` }])];
      case 'askCp':
        return T(E.askCp.basis, { mention: s.mention, n: s.n });
      case 'askBoth':
        return T(E.askBoth.basis, {});
      case 'badAmount':
        return T(E.badAmount.basis, { raw_amount: s.raw_amount });
      case 'draft':
        return T(E.draft.basis, { source_text: s.source_text, n_rules: s.n_rules, rules_summary: s.rules_summary, n_get: s.n_get });
      case 'block':
        return T(E.block.basis, { rule_title: s.rule_title, rule_text: s.rule_text.replace(/\.$/, ''), rule_source: s.rule_source });
      case 'declined':
        return s.mode === 'silence' ? T(E.declined.basisSilence, { ttl_text: s.ttl_text }) : T(E.declined.basisNo, {});
      case 'submit': {
        const granted = entries.find((e) => e.type === 'confirmation.granted');
        return T(E.submit.basis, {
          time: granted ? formatTimeSec(granted.ts) : s.time,
          method_text: s.method_text,
          serial: String(granted?.payload.certificateSerial ?? s.serial),
          fingerprint: s.fingerprint,
        });
      }
      case 'submitFailed': {
        const granted = entries.find((e) => e.type === 'confirmation.granted');
        return T(E.submitFailed.basis, {
          time: granted ? formatTimeSec(granted.ts) : '',
          stage_text: STAGE_TEXT[s.stage] ?? s.stage,
          endpoint: s.endpoint,
          http_status: s.http_status,
          request_id_short: s.request_id_short || '—',
        });
      }
      case 'navigate':
        return T(E.navigate.basis, { screen_title: s.screen_title, endpoint: s.endpoint });
      case 'forecast': {
        const f = (title: string) => facts.find((x) => x.title === title);
        const end = f('остаток к концу месяца');
        const B = f('сейчас на счетах');
        const pend = f('уже отправлено, но не исполнено');
        const rate = f('темп в день');
        const D = f('дней до конца месяца');
        const S = f('потрачено за окно');
        const N = f('дней в окне');
        if (end && B && pend && rate && D && S && N && !s.whatif)
          return [
            line(
              fillSegments(E.forecast.basis, {
                end_balance: ref(end),
                balance_total: ref(B),
                pending_total: ref(pend),
                rate: ref(rate),
                days_left: ref(D),
                spent: ref(S),
                window_days: ref(N),
              }) as Seg[],
            ),
          ];
        return [line([{ text: `Расчёт «что если»: из остатка вычтена сумма ${s.whatif ?? ''}; темп трат тот же.` }])];
      }
      case 'bankError':
        return T(E.bankError.basis, { k: s.k, n: s.n, endpoint: s.endpoint, http_status: s.http_status, retries: s.retries, missing_text: s.missing_text, goal_text: s.goal_text });
      case 'empty':
        return T(E.empty.basis, { period_text: s.period_text, filters_text: s.filters_text, n_total: s.n_total });
      case 'brief':
        return T(E.brief.basis, { n_get: s.n_get, remarks_basis: s.remarks_basis });
      default:
        return [];
    }
  } catch {
    return [];
  }
}

function notDoneText(spec: { kind: string; slots: Record<string, string>; notDone?: string }, entries: AuditEntry[]): string | null {
  if (spec.notDone) return spec.notDone;
  const E = EXPLAIN_TEXT;
  const gets = entries.filter((e) => e.type === 'api.request' && e.payload.method === 'GET').length;
  const writes = entries.filter((e) => e.type === 'api.request' && e.payload.method !== 'GET').length;
  switch (spec.kind) {
    case 'find':
    case 'findSum':
    case 'balance':
    case 'status':
      return writes ? null : E.find.notDone;
    case 'askCp':
      return E.askCp.notDone;
    case 'askBoth':
    case 'badAmount':
      return E.askBoth.notDone;
    case 'draft':
      return `${E.draft.notDone} Запросов чтения: ${gets}, записей в банк: ${writes}.`;
    case 'block':
      return E.block.notDone;
    case 'declined':
      return E.declined.notDone;
    case 'submitFailed': {
      const st = spec.slots.bank_state;
      return st === 'nothing' ? 'В банке ничего не создано, платёж не отправлен.' : st === 'draft' ? 'В банке остался неотправленный черновик; платёж не отправлен.' : st === 'ready' ? 'Документ в банке готов к подписанию, но не отправлен.' : 'Платёж не отправлен.';
    }
    case 'bankError':
      return spec.slots.not_done ?? 'Ничего не отправлял.';
    case 'brief':
      return E.brief.notDone;
    case 'forecast':
    case 'forecastNoHistory':
      return E.forecast.notDone;
    default:
      return null;
  }
}

export { LABEL_TITLE };
