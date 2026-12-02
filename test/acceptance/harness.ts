/**
 * Тестовый драйвер приёмки (tz/12-testing.md, раздел 1): шлюз и банк подняты по-настоящему (HTTP),
 * клиент заменён драйвером с настоящим ключом Ed25519. Набор данных — DATASET (dev по умолчанию).
 * Ожидаемые числа: dev — data/bank-dev/EXPECTED.json, org — tz/appendix/demo-numbers.json.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import nacl from 'tweetnacl';
import {
  computeDocHash,
  segmentsToText,
  signDocHash,
  toBase64,
  verifyCardForSigning,
  type Block,
  type ConfirmationCard,
} from '@app/shared';
import { createBank, type Bank } from '../../apps/mock-bank/src/app';
import { createGateway, type GatewayApp } from '../../apps/gateway/src/app';
import type { GatewayConfig } from '../../apps/gateway/src/config';

export const ROOT = resolve(__dirname, '../..');
export const DATASET = process.env.DATASET ?? 'dev';
export const LLM = process.env.LLM_ENABLED === 'true';

export interface Expected {
  client: string;
  roles: Record<string, string> & { newPayee?: { name: string; unp: string; account: string } };
  phrases: Record<string, string>;
  forecast_before: Record<string, string | number>;
  balances: Record<string, string>;
  last_gamma: Record<string, string>;
  repeat_gamma_5000: Record<string, string | number>;
  whatif_35000_after_payment: Record<string, string>;
  beta_block: Record<string, string | number>;
  search: { november_count: number; november_sum: string; top: Array<[string, string, number]>; over_3000: Array<[string, string, string]>; over_3000_sum: string; equipment: Array<[string, string, string]> };
  templates: Array<[string, string, string, string, string]>;
}

/** Роли и фразы для набора организаторов — дословно из tz/12-testing.md и tz/14-demo.md. */
const ORG_ROLES = {
  roles: {
    clientName: 'ИП Васин Александр Сергеевич',
    clientShortName: 'Александр Сергеевич',
    alpha: 'ООО Альфа', beta: 'ООО Бета', gamma: 'ООО Гамма',
    alphaMention: 'Альфе', betaMention: 'Бете', gammaMention: 'Гамме', gammaChip: 'Гамма', unknownMention: 'Омеге',
  },
  phrases: {
    findSupplier: 'Найди мой последний платёж поставщику',
    repeat: 'Повтори последний платёж Гамме, но на 5000',
    repeatPlain: 'Повтори последний платёж Гамме',
    betaBlock: 'Заплати Бете 1000 за услуги',
    forecast: 'Хватит ли мне денег до конца месяца?',
    november: 'Сколько ушло в ноябре',
    over3000: 'Платежи больше 3000',
    gammaWeek: 'Платежи Гамме за неделю',
    unknownCp: 'Платежи Омеге за неделю',
    gammaYesterday: 'Платежи Гамме вчера',
    lastBeta: 'Найди последний платёж Бете',
    lastAlpha: 'Найди последний платёж Альфе',
    payAlphaNeg: 'Заплати Альфе −500',
    payAlphaUsd: 'Заплати Альфе 100 долларов',
    payAlphaFormat: 'Заплати Альфе 10,555',
    whatif: 'А если заплачу Гамме 35 000?',
    template: 'Оплати Гамме по шаблону',
  },
};

export function expected(): Expected {
  if (DATASET === 'org') {
    const n = JSON.parse(readFileSync(resolve(ROOT, 'tz/appendix/demo-numbers.json'), 'utf8'));
    return { ...n, ...ORG_ROLES };
  }
  return JSON.parse(readFileSync(resolve(ROOT, 'data/bank-dev/EXPECTED.json'), 'utf8'));
}

export const sp = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

export interface Ev {
  id: number;
  event: string;
  data: Record<string, unknown> & { turnId?: string | null };
}

export class Stand {
  bank!: Bank;
  gw!: GatewayApp;
  bankUrl = '';
  gwUrl = '';

  static async start(opts: { execDelayMs?: number; ttlMs?: number; testHooks?: boolean; llm?: boolean } = {}): Promise<Stand> {
    const s = new Stand();
    s.bank = await createBank({
      root: ROOT, dataset: DATASET, calcDate: '2026-11-24', latencyMs: 0, execDelayMs: opts.execDelayMs ?? 300, enrollAfterResetSec: 600, dbFile: ':memory:', jwtSecret: 'test',
    });
    await s.bank.app.listen({ port: 0, host: '127.0.0.1' });
    s.bankUrl = `http://127.0.0.1:${(s.bank.app.server.address() as { port: number }).port}`;
    const cfg: GatewayConfig = {
      root: ROOT,
      dataset: DATASET,
      calcDate: '2026-11-24',
      bankUrl: s.bankUrl,
      bankPublicUrl: s.bankUrl,
      publicHost: '127.0.0.1',
      llmBaseUrl: process.env.LLM_BASE_URL ?? 'http://127.0.0.1:1234',
      llmModel: process.env.LLM_MODEL ?? null,
      llmTimeoutMs: 6000,
      llmEnabled: opts.llm ?? LLM,
      speechUrl: process.env.SPEECH_URL ?? 'http://127.0.0.1:4030',
      confirmTtlMs: opts.ttlMs ?? 300000,
      bankTimeoutMs: 1500,
      bankRetryDelayMs: 50,
      statusPollMs: 100,
      statusPollMaxMs: 20000,
      dbFile: ':memory:',
      auditDir: null,
      testHooks: opts.testHooks ?? true,
      consoleDir: null,
    };
    s.gw = await createGateway(cfg);
    // как на сцене: стенд выходит в работу после прогрева модели (demo:check «llm: ok»)
    if (cfg.llmEnabled) await s.gw.gw.model.warmup();
    await s.gw.app.listen({ port: 0, host: '127.0.0.1' });
    s.gwUrl = `http://127.0.0.1:${(s.gw.app.server.address() as { port: number }).port}`;
    return s;
  }

  async stop() {
    await this.gw.close();
    await this.bank.close();
  }

  async admin(path: string, body?: unknown, method = 'POST') {
    const r = await fetch(`${this.bankUrl}/__admin${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }

  async bankRequests(): Promise<Array<{ id: number; method: string; path: string; status: number; ts: string }>> {
    return (await fetch(`${this.bankUrl}/__admin/requests?limit=1000`)).json();
  }

  async gwGet<T = unknown>(path: string): Promise<T> {
    return (await fetch(`${this.gwUrl}${path}`)).json() as Promise<T>;
  }

  async gwPost<T = unknown>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const r = await fetch(`${this.gwUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as T };
  }

  async bankDocs(clientId: string): Promise<Array<{ id: number; status: { id: number; name: string } }>> {
    const tok = (await (await fetch(`${this.bankUrl}/__demo/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId }) })).json()).token;
    const r = await fetch(`${this.bankUrl}/api/v1/clients/${clientId}/documents?limit=100`, { headers: { Authorization: `Bearer ${tok}`, 'X-Request-ID': crypto.randomUUID() } });
    return r.json();
  }
}

export interface TurnResult {
  turnId: string;
  events: Ev[];
  texts: string[];
  blocks: Block[];
  templateIds: string[];
  chips: Array<{ label: string; payload: Record<string, unknown> }>;
  card: ConfirmationCard | null;
  parsed: Ev | null;
  /** Весь текст ответа (тексты блоков) одной строкой, без неразрывных пробелов. */
  all: string;
}

export function blockText(b: Block): string[] {
  switch (b.type) {
    case 'text':
    case 'error':
      return b.lines.map((l) => segmentsToText(l.segments));
    case 'forecast':
    case 'free_today':
      return b.lines.map((l) => segmentsToText(l.segments));
    case 'explain':
      return b.sections.flatMap((s) => [s.title, ...s.lines.map((l) => segmentsToText(l.segments))]);
    case 'brief':
      return [b.greeting, ...b.lines.map((l) => segmentsToText(l.segments)), ...b.remarks.map((r) => r.text)];
    case 'checklist':
      return b.items.map((i) => `${i.ruleId}: ${i.title}: ${i.text}`);
    default:
      return [];
  }
}

export class Device {
  kp = nacl.sign.keyPair();
  serial = '';
  sessionId = '';
  events: Ev[] = [];
  private abort = new AbortController();
  private waiters: Array<() => void> = [];
  private msgN = 0;

  constructor(public stand: Stand, public clientId: string, public label = 'Тестовый драйвер') {}

  async register(): Promise<number> {
    const r = await fetch(`${this.stand.bankUrl}/__demo/clients/${this.clientId}/signing-keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: toBase64(this.kp.publicKey), deviceLabel: this.label }),
    });
    const body = await r.json();
    this.serial = body.certificateSerial;
    return r.status;
  }

  async open(): Promise<void> {
    if (!this.serial) await this.register();
    const r = await this.stand.gwPost<{ sessionId: string }>('/v1/sessions', { clientId: this.clientId, certificateSerial: this.serial });
    if (r.status !== 200) throw new Error(`session ${r.status} ${JSON.stringify(r.body)}`);
    this.sessionId = r.body.sessionId;
    void this.listen();
    await new Promise((r2) => setTimeout(r2, 50));
  }

  close() {
    this.abort.abort();
  }

  private async listen() {
    const res = await fetch(`${this.stand.gwUrl}/v1/sessions/${this.sessionId}/events`, { signal: this.abort.signal }).catch(() => null);
    if (!res?.body) return;
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const ev: Partial<Ev> = {};
          for (const l of raw.split('\n')) {
            if (l.startsWith('id: ')) ev.id = Number(l.slice(4));
            else if (l.startsWith('event: ')) ev.event = l.slice(7);
            else if (l.startsWith('data: ')) ev.data = JSON.parse(l.slice(6));
          }
          if (ev.event) {
            this.events.push(ev as Ev);
            this.waiters.splice(0).forEach((w) => w());
          }
        }
      }
    } catch {
      /* закрыто */
    }
  }

  async waitFor(pred: (e: Ev) => boolean, timeoutMs = 15000, from = 0): Promise<Ev> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.events.slice(from).find(pred);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error(`timeout waiting event; last: ${JSON.stringify(this.events.slice(-3).map((e) => e.event))}`);
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 100);
      });
    }
  }

  async say(text: string, opts: { source?: 'text' | 'voice' | 'chip' | 'quick_action'; payload?: Record<string, unknown> } = {}): Promise<TurnResult> {
    const from = this.events.length;
    const r = await this.stand.gwPost<{ turnId: string }>(`/v1/sessions/${this.sessionId}/messages`, {
      clientMsgId: `m${++this.msgN}_${Date.now()}`,
      text,
      source: opts.source ?? 'text',
      payload: opts.payload,
    });
    if (r.status !== 202) throw new Error(`message ${r.status}`);
    await this.waitFor((e) => e.event === 'turn.finished' && e.data.turnId === r.body.turnId, 20000, from);
    return this.collect(r.body.turnId, from);
  }

  collect(turnId: string, from = 0): TurnResult {
    const events = this.events.slice(from).filter((e) => e.data.turnId === turnId);
    const msgs = events.filter((e) => e.event === 'message.agent');
    const blocks = msgs.flatMap((m) => m.data.blocks as Block[]);
    const texts = blocks.flatMap(blockText);
    const cardEv = events.find((e) => e.event === 'confirmation.created');
    const parsed = [...events].reverse().find((e) => e.event === 'nlu.parsed') ?? null;
    return {
      turnId,
      events,
      texts,
      blocks,
      templateIds: msgs.flatMap((m) => m.data.templateIds as string[]),
      chips: msgs.flatMap((m) => m.data.chips as TurnResult['chips']),
      card: (cardEv?.data.card as ConfirmationCard) ?? null,
      parsed,
      all: sp(texts.join('\n')),
    };
  }

  async chip(t: TurnResult, label: string): Promise<TurnResult> {
    const c = t.chips.find((x) => x.label === label || sp(x.label) === sp(label));
    if (!c) throw new Error(`no chip «${label}»; есть: ${t.chips.map((x) => x.label).join(', ')}`);
    return this.say(c.label, { source: 'chip', payload: c.payload });
  }

  /** Клиентский путь подписи: пересчитать хэш из полей карточки, сверить, подписать (confirmAndSign). */
  signatureFor(card: ConfirmationCard, kp = this.kp): string {
    // тот же путь, что в confirmAndSign(): показанное = подписываемое, хэш пересчитан на клиенте
    if (!verifyCardForSigning(card).ok) throw new Error('hash mismatch on client');
    return signDocHash(kp.secretKey, computeDocHash(card.clientId, card.createKey, card.hashFields));
  }

  async sign(card: ConfirmationCard, opts: { ack?: string[]; signature?: string; serial?: string; method?: 'button' | 'text_yes'; docHash?: string } = {}) {
    const r = await this.stand.gwPost<Record<string, unknown>>(`/v1/sessions/${this.sessionId}/confirmations/${card.cardId}/sign`, {
      docHash: opts.docHash ?? card.docHash,
      signature: opts.signature ?? this.signatureFor(card),
      certificateSerial: opts.serial ?? this.serial,
      method: opts.method ?? 'button',
      ackWarnings: opts.ack ?? card.warnings.map((w) => w.ruleId),
    });
    return r;
  }

  async decline(card: ConfirmationCard, reason: 'user_no' | 'user_cancel' = 'user_no') {
    return this.stand.gwPost(`/v1/sessions/${this.sessionId}/confirmations/${card.cardId}/decline`, { reason });
  }

  /** Последнее сообщение помощника с данным шаблоном после индекса событий. */
  async waitMessage(templateId: string, from = 0, timeoutMs = 15000): Promise<TurnResult> {
    const ev = await this.waitFor((e) => e.event === 'message.agent' && (e.data.templateIds as string[]).includes(templateId), timeoutMs, from);
    return this.collect(ev.data.turnId as string, from);
  }
}
