/**
 * Настоящие события шлюза → импульсы на схеме и строки в карточках. Всё берётся из записи: время ответа банка,
 * число записей, что поняла модель и за сколько, сколько проверок прошло, номер принятого документа.
 * События приходят пачками в одну миллисекунду — режиссёр ставит их в очередь с шагом, чтобы глаз успевал.
 */
import { formatInt, formatMoney, formatSeconds } from '@app/shared';
import type { AuditEntry } from '../lib/types';
import type { EdgeKey, FlowHandle, Kind, NodeKey } from './flow';

type Act = { pulse?: [EdgeKey, boolean?, Kind?]; light?: [NodeKey, string?, Kind?] };

const INTENT: Record<string, string> = {
  BALANCE: 'остаток',
  FIND_OPS: 'поиск платежей',
  PAY_NEW: 'новый платёж',
  PAY_REPEAT: 'повтор платежа',
  FORECAST: 'хватит ли денег',
  DOC_STATUS: 'статус документа',
  EXPLAIN: '«почему?»',
  CP_INFO: 'справка о контрагенте',
  HELP: 'что умеет Фин',
  UNKNOWN: 'не понял',
  FREE_TODAY: 'свободно сегодня',
  RECONCILE: 'сверка',
  DOC_BUILD: 'документ',
  SMALLTALK: 'разговор',
};
const ENDPOINT: Record<string, string> = { clients: 'профиль', counterparties: 'контрагенты', balance: 'остаток', documents: 'документы' };
const ms = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? (n < 1000 ? `${formatInt(Math.round(n))} мс` : formatSeconds(n)) : '';
};

export class Director {
  private queue: Act[][] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private flow: () => FlowHandle | null) {}

  private push(...acts: Act[]) {
    this.queue.push(acts);
    if (!this.timer) this.next();
  }
  private next() {
    const batch = this.queue.shift();
    if (!batch) {
      this.timer = null;
      return;
    }
    const f = this.flow();
    for (const a of batch) {
      if (a.pulse) f?.pulse(a.pulse[0], a.pulse[1], a.pulse[2]);
      if (a.light) f?.light(a.light[0], a.light[1], a.light[2]);
    }
    // очередь длинная — ускоряемся, чтобы не отставать от живого хода
    this.timer = setTimeout(() => this.next(), this.queue.length > 6 ? 160 : 340);
  }

  audit(e: AuditEntry) {
    const p = e.payload ?? {};
    switch (e.type) {
      case 'user.message':
        this.push({ light: ['phone', `«${String(p.text ?? '').slice(0, 34)}${String(p.text ?? '').length > 34 ? '…' : ''}»`] }, { pulse: ['phone-core'] });
        this.push({ light: ['core', 'слушаю'] });
        break;
      case 'nlu.parsed': {
        const model = p.parser === 'model' || p.parser === 'llm';
        if (model) {
          this.push({ pulse: ['core-model'] });
          this.push({ light: ['model', `${INTENT[String(p.intent)] ?? String(p.intent)} · ${ms(p.latencyMs)}`] }, { pulse: ['core-model', true] });
        }
        this.push({ light: ['core', model ? 'понял' : `понял по правилам · ${INTENT[String(p.intent)] ?? String(p.intent)}`] });
        break;
      }
      case 'api.request':
        if (p.method === 'GET') this.push({ pulse: ['orch-read'] }, { light: ['read', `${ENDPOINT[String(p.endpoint)] ?? String(p.endpoint)}…`] }), this.push({ pulse: ['read-bank'] });
        else this.push({ pulse: ['submit-bank', false, 'write'] }, { light: ['submit', 'пишу в банк', 'write'] });
        break;
      case 'api.response': {
        const ok = Number(p.status) >= 200 && Number(p.status) < 300;
        const kind: Kind = ok ? 'read' : 'warn';
        const what = ENDPOINT[String(p.endpoint)] ?? String(p.endpoint);
        this.push({ light: ['bank', ok ? `${p.status} · ${ms(p.latencyMs)}` : `ошибка ${String(p.status ?? 'нет ответа')}`, kind] }, { pulse: ['read-bank', true, kind] });
        this.push({ light: ['read', `${what} · ${ms(p.latencyMs)}${p.summary ? ` · ${String(p.summary)}` : ''}`, kind] }, { pulse: ['orch-read', true, kind] });
        break;
      }
      case 'forecast.computed': {
        const r = (p.result ?? {}) as Record<string, unknown>;
        this.push({ light: ['orch', typeof r.end === 'number' ? `прогноз: ${formatMoney(r.end)}` : 'посчитал прогноз'] });
        break;
      }
      case 'params.resolved':
        this.push({ light: ['orch', 'собрал параметры'] });
        break;
      case 'rule.evaluated':
        this.push({ pulse: ['orch-checks'] }, { light: ['checks', `${String(p.ruleId)} · ${p.status === 'ok' ? 'в порядке' : String(p.status)}`, p.status === 'ok' || p.status === 'info' ? 'read' : 'warn'] });
        break;
      case 'guard.blocked':
        this.push({ light: ['core', 'защита остановила шаг', 'warn'] });
        break;
      case 'confirmation.granted':
        this.push({ pulse: ['phone-sign'] }, { light: ['sign', 'клиент подписал'] });
        this.push({ pulse: ['sign-submit', false, 'write'] }, { light: ['submit', 'подпись проверена', 'write'] });
        break;
      case 'confirmation.declined':
        this.push({ light: ['sign', 'клиент не стал отправлять', 'warn'] });
        break;
      case 'submit.finished':
        this.push({ pulse: ['submit-bank', true] }, { light: ['bank', `принят № ${String(p.docNumber)}`] });
        this.push({ light: ['submit', `№ ${String(p.docNumber)} · ${String(p.statusName)}`] });
        break;
      case 'submit.failed':
        this.push({ pulse: ['submit-bank', true, 'warn'] }, { light: ['submit', 'банк не принял', 'warn'] });
        break;
      case 'document.status_changed':
        this.push({ light: ['bank', String(p.toStatusName)] }, { pulse: ['read-bank', true] });
        break;
    }
  }

  event(type: string, d: Record<string, unknown>) {
    switch (type) {
      case 'step.started':
        this.push({ pulse: ['core-orch'] }, { light: ['orch', String(d.title ?? '')] });
        break;
      case 'step.finished':
        if (d.summary) this.push({ light: ['orch', `${String(d.summary)} · ${ms(d.durationMs)}`, d.status === 'error' ? 'warn' : 'read'] });
        break;
      case 'confirmation.created': {
        const card = (d.card ?? d) as Record<string, unknown>;
        const list = Array.isArray(card.checklist) ? (card.checklist as Array<{ status: string }>) : [];
        const ok = list.filter((x) => x.status === 'ok').length;
        this.push({ pulse: ['orch-checks'] }, { light: ['checks', list.length ? `${ok} из ${list.length} в порядке` : 'проверено', list.length && ok < list.length ? 'warn' : 'read'] });
        this.push({ pulse: ['checks-sign'] }, { light: ['sign', `ждёт подписи · ${String(card.amount ?? '')}`] });
        this.push({ pulse: ['phone-sign', true] }, { light: ['phone', 'карточка на подпись'] });
        break;
      }
      case 'message.agent':
        this.push({ pulse: ['core-orch', true] });
        this.push({ pulse: ['phone-core', true] }, { light: ['core', 'ответил'] });
        this.push({ light: ['phone', 'получил ответ'] });
        break;
    }
  }
}
