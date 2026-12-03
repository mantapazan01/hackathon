/**
 * Клиент модели разбора: OpenAI-совместимый /v1/chat/completions (LM Studio или mlx_lm.server).
 * Контракт tz/08-agent-core.md, 2.1: response_format json_schema strict, temperature 0, max_tokens 256, таймаут 6 с,
 * рассуждения выключены, ПАРАМЕТР tools НЕ ПЕРЕДАЁТСЯ НИКОГДА (INV-5).
 * Проверка ответа кодом — 2.2. Здоровье — tz/11-models.md, 5.3.
 */
import { DOC_PLAN_JSON_SCHEMA, NLU_JSON_SCHEMA, NluResultSchema, digitsPresent, emptyNlu, parseAmount, validateDocPlan, type DocPlan, type NluResult } from '@app/shared';
import { CHAT_PROMPT, DOC_PLAN_PROMPT, SYSTEM_PROMPT, userPrompt } from './prompt';
import { normText, parsePeriodRu, restoreForm } from './rules';

export interface ModelConfig {
  baseUrl: string;
  model: string | null;
  timeoutMs: number;
  enabled: boolean;
}

export type ModelOutcome =
  | { ok: true; nlu: NluResult; latencyMs: number; modelId: string }
  | { ok: false; reason: 'disabled' | 'down' | 'timeout' | 'http' | 'invalid_json' | 'schema' | 'think' | 'rejected'; detail?: string; latencyMs: number };

/** Тело запроса к модели. Вынесено отдельно, чтобы тест UT-nlu-prompt проверял: нет tools, нет данных банка. */
export function buildModelRequest(cfg: ModelConfig, text: string, calcDate: string, prevIntent: string | null) {
  return {
    // без LLM_MODEL поле не передаём: mlx_lm.server иначе может попытаться загрузить модель по имени (сеть запрещена)
    ...(cfg.model ? { model: cfg.model } : {}),
    temperature: 0,
    max_tokens: 256,
    stream: false,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt(text, calcDate, prevIntent) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'nlu', strict: true, schema: NLU_JSON_SCHEMA } },
    chat_template_kwargs: { enable_thinking: false },
  };
}

/**
 * Запрос плана документа (Q-42): тот же контракт — без tools, без данных банка; в пользовательской части только
 * текст, расчётная дата и прошлое намерение. Ответ — только перечисления (DOC_PLAN_JSON_SCHEMA).
 */
export function buildDocPlanRequest(cfg: ModelConfig, text: string, calcDate: string, prevIntent: string | null) {
  return {
    ...(cfg.model ? { model: cfg.model } : {}),
    temperature: 0,
    max_tokens: 64,
    stream: false,
    messages: [
      { role: 'system', content: DOC_PLAN_PROMPT },
      { role: 'user', content: userPrompt(text, calcDate, prevIntent) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'doc_plan', strict: true, schema: DOC_PLAN_JSON_SCHEMA } },
    chat_template_kwargs: { enable_thinking: false },
  };
}

/** Разговорный ответ (SMALLTALK, Q-44): только промпт и текст пользователя — без tools, без данных банка (INV-5). */
export function buildChatRequest(cfg: ModelConfig, text: string) {
  return {
    ...(cfg.model ? { model: cfg.model } : {}),
    temperature: 0.4,
    max_tokens: 90,
    stream: false,
    messages: [
      { role: 'system', content: CHAT_PROMPT },
      { role: 'user', content: text.slice(0, 400) },
    ],
    chat_template_kwargs: { enable_thinking: false },
  };
}

const CHAT_BANNED = [
  /\d/u, // числа — только из фактов (tz/08, раздел 5)
  /(руб|byn|₽|\$|€|евро|доллар|тысяч|миллион|процент)/iu,
  /(перев[её]л|отправил|оплатил|подписал|выполнил|списал|зачислил|готово|сделано)/iu,
  /(парол|код из|cvv|номер карт|https?:|www\.)/iu,
  /[<>{}[\]*#`]/u,
  // на «вы», как велит промпт: «извини», «тебе», «твой» — признак сбоя тона
  /(?<!\p{L})(извини|прости|тебе|тебя|твой|твоя|твои|твоих|скажи|напиши|давай)(?!\p{L})/iu,
];

/** Проверка разговорного ответа кодом: null — не годится (тогда твёрдый TXT-SMALLTALK). */
export function checkChatReply(raw: string): string | null {
  if (/<think>/i.test(raw)) return null;
  const t = raw
    .replace(/^["«\s]+|["»\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/платёж(ам|ами|ах|а|у|ом|е|и|ей)(?![а-яё])/giu, 'платеж$1') // «платёж», но «платежами»
    .trim();
  if (t.length < 2 || t.length > 260) return null;
  if (CHAT_BANNED.some((re) => re.test(t))) return null;
  if (!/[а-яё]/iu.test(t)) return null;
  return t;
}

export type DocPlanOutcome = { ok: true; plan: DocPlan; latencyMs: number } | { ok: false; reason: string; latencyMs: number };

const PERIOD_KINDS = new Set(['none', 'today', 'yesterday', 'last_n_days', 'this_week', 'this_month', 'last_month', 'month', 'range']);
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[\s\u00a0]+/g, ' ').trim();

/**
 * Сервер модели (mlx_lm) не держит json_schema строго: маленькая модель иногда пропускает поле или дописывает лишнее.
 * Пропущенные поля — пустые значения (как «значения нет»), лишние — отбрасываем; намерение и остальная проверка — как в 2.2.
 */
export function fillMissing(json: unknown): unknown {
  if (!json || typeof json !== 'object') return json;
  const j = json as Record<string, unknown>;
  const base = emptyNlu('UNKNOWN') as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(base)) out[k] = j[k] === undefined ? base[k] : j[k];
  const per = j.period && typeof j.period === 'object' ? (j.period as Record<string, unknown>) : {};
  const bp = base.period as Record<string, unknown>;
  out.period = Object.fromEntries(Object.keys(bp).map((k) => [k, per[k] === undefined ? bp[k] : per[k]]));
  if (j.intent === undefined) out.intent = undefined; // без намерения — не принимаем
  return out;
}

/**
 * Починка ответа модели до проверки (Q-47): модель часто понимает фразу, но ставит название в начальной форме
 * («Ива» вместо «Иве») или пишет сумму цифрами («2000» вместо «пару тысяч»). Раньше такой ответ отбрасывался целиком,
 * и фраза уходила в правила. Теперь поле приводится к фрагменту текста, а если его в тексте нет — обнуляется
 * (сумма — берётся детерминированным разборщиком). Гарантия 2.2 та же: каждое поле — дословно из фразы или пусто.
 */
export function repairModelNlu(n: NluResult, text: string): NluResult {
  const t = norm(text);
  const sub = (v: string | null) => v === null || t.includes(norm(v));
  const r = { ...n };
  if (r.counterparty && !sub(r.counterparty)) {
    const fixed = restoreForm(r.counterparty, text);
    r.counterparty = sub(fixed) ? fixed : null;
  }
  if (r.amount !== null && !digitsPresent(text, r.amount) && !t.includes(norm(r.amount))) {
    const a = parseAmount(text);
    r.amount = a.kind === 'one' ? a.raw : null;
  }
  if (!sub(r.purpose)) r.purpose = null;
  if (!sub(r.purpose_query)) r.purpose_query = null;
  if (r.amount_min !== null && !digitsPresent(text, r.amount_min)) r.amount_min = null;
  if (r.amount_max !== null && !digitsPresent(text, r.amount_max)) r.amount_max = null;
  return r;
}

/** Проверка ответа модели кодом (tz/08, 2.2). null — принят; строка — причина отказа. */
export function validateModelNlu(n: NluResult, text: string): string | null {
  const t = norm(text);
  const sub = (v: string | null) => v === null || t.includes(norm(v));
  if (n.amount !== null && !digitsPresent(text, n.amount) && !t.includes(norm(n.amount))) return 'amount_not_in_text';
  if (!sub(n.purpose)) return 'purpose_not_substring';
  if (!sub(n.counterparty)) return 'counterparty_not_substring';
  if (n.amount_min !== null && !digitsPresent(text, n.amount_min)) return 'amount_min_not_in_text';
  if (n.amount_max !== null && !digitsPresent(text, n.amount_max)) return 'amount_max_not_in_text';
  if (!sub(n.purpose_query)) return 'purpose_query_not_substring';
  return null;
}

export class ModelClient {
  status: 'ok' | 'down' | 'disabled' = 'down';
  /** Отказов подряд: «упрощённый режим» объявляется только после трёх (tz/11, 5.3), а не во время прогрева. */
  failures = 0;
  private lastOkAt = 0;
  private timer: NodeJS.Timeout | null = null;
  readonly latencies: number[] = [];
  onStatus?: (s: 'ok' | 'down' | 'disabled') => void;

  constructor(public cfg: ModelConfig) {
    if (!cfg.enabled) this.status = 'disabled';
  }

  setEnabled(on: boolean) {
    this.cfg.enabled = on;
    this.setStatus(on ? 'down' : 'disabled');
    if (on) void this.warmup();
  }

  private setStatus(s: 'ok' | 'down' | 'disabled') {
    if (s !== this.status) {
      this.status = s;
      this.onStatus?.(s);
    }
  }

  async parse(text: string, calcDate: string, prevIntent: string | null): Promise<ModelOutcome> {
    const started = Date.now();
    if (!this.cfg.enabled) return { ok: false, reason: 'disabled', latencyMs: 0 };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    try {
      // сервер локальной модели (127.0.0.1), не банк: запрос без tools и без данных банка (INV-5, test/prompt.test.ts)
      // eslint-disable-next-line no-restricted-syntax -- вызов модели разбора, а не банка
      const res = await fetch(`${this.cfg.baseUrl}/v1/chat/completions`, {
        // eslint-disable-next-line no-restricted-syntax -- POST к серверу модели, не к банку
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildModelRequest(this.cfg, text, calcDate, prevIntent)),
        signal: ctrl.signal,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) return this.fail({ ok: false, reason: 'http', detail: String(res.status), latencyMs });
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; model?: string };
      const content = body.choices?.[0]?.message?.content ?? '';
      if (/<think>/i.test(content)) return this.fail({ ok: false, reason: 'think', latencyMs });
      const m = /\{[\s\S]*\}/.exec(content.replace(/^```(?:json)?|```$/gm, ''));
      if (!m) return this.fail({ ok: false, reason: 'invalid_json', latencyMs });
      let json: unknown;
      try {
        json = JSON.parse(m[0]);
      } catch {
        return this.fail({ ok: false, reason: 'invalid_json', latencyMs });
      }
      // период с видом не из списка («week», «quarter») — берём период из самой фразы, остальное от модели сохраняем
      const filled = fillMissing(json) as Record<string, unknown> | undefined;
      if (filled && typeof filled === 'object') {
        const kind = (filled.period as { kind?: unknown } | undefined)?.kind;
        if (!PERIOD_KINDS.has(String(kind))) filled.period = parsePeriodRu(normText(text)).period;
      }
      const parsed = NluResultSchema.safeParse(filled);
      if (!parsed.success) return this.fail({ ok: false, reason: 'schema', detail: parsed.error.issues[0]?.message, latencyMs });
      this.ok(latencyMs);
      const repaired = repairModelNlu(parsed.data, text);
      const why = validateModelNlu(repaired, text);
      if (why) return { ok: false, reason: 'rejected', detail: why, latencyMs };
      return { ok: true, nlu: repaired, latencyMs, modelId: body.model ?? this.cfg.model ?? 'model' };
    } catch (e) {
      const latencyMs = Date.now() - started;
      return this.fail({ ok: false, reason: ctrl.signal.aborted ? 'timeout' : 'down', detail: String((e as Error).message), latencyMs });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Разговорный ответ модели; любой сбой или отказ проверки — null, ответ берётся из каталога (TXT-SMALLTALK). */
  async chat(text: string): Promise<{ text: string; latencyMs: number } | null> {
    const started = Date.now();
    if (!this.cfg.enabled || this.status !== 'ok') return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    try {
      // eslint-disable-next-line no-restricted-syntax -- вызов модели (127.0.0.1), не банка; без tools и без данных банка
      const res = await fetch(`${this.cfg.baseUrl}/v1/chat/completions`, {
        // eslint-disable-next-line no-restricted-syntax -- POST к серверу модели, не к банку
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildChatRequest(this.cfg, text)),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const reply = checkChatReply(body.choices?.[0]?.message?.content ?? '');
      return reply ? { text: reply, latencyMs: Date.now() - started } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** План документа от модели; любой сбой или отказ проверки — ok: false, документ собирается по правилам. */
  async planDocument(text: string, calcDate: string, prevIntent: string | null): Promise<DocPlanOutcome> {
    const started = Date.now();
    if (!this.cfg.enabled || this.status !== 'ok') return { ok: false, reason: 'disabled', latencyMs: 0 };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    try {
      // eslint-disable-next-line no-restricted-syntax -- вызов модели (127.0.0.1), не банка; без tools и без данных банка
      const res = await fetch(`${this.cfg.baseUrl}/v1/chat/completions`, {
        // eslint-disable-next-line no-restricted-syntax -- POST к серверу модели, не к банку
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildDocPlanRequest(this.cfg, text, calcDate, prevIntent)),
        signal: ctrl.signal,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) return { ok: false, reason: 'http', latencyMs };
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = body.choices?.[0]?.message?.content ?? '';
      const m = /\{[\s\S]*\}/.exec(content.replace(/^```(?:json)?|```$/gm, ''));
      if (!m) return { ok: false, reason: 'invalid_json', latencyMs };
      let json: unknown;
      try {
        json = JSON.parse(m[0]);
      } catch {
        return { ok: false, reason: 'invalid_json', latencyMs };
      }
      const v = validateDocPlan(json);
      return v.ok ? { ok: true, plan: v.plan, latencyMs } : { ok: false, reason: v.reason, latencyMs };
    } catch (e) {
      return { ok: false, reason: ctrl.signal.aborted ? 'timeout' : `down: ${(e as Error).message}`, latencyMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  private ok(latencyMs: number) {
    this.failures = 0;
    this.lastOkAt = Date.now();
    this.latencies.push(latencyMs);
    if (this.latencies.length > 500) this.latencies.shift();
    this.setStatus('ok');
  }

  private fail<T extends ModelOutcome>(o: T): T {
    this.failures++;
    if (this.failures >= 3) this.setStatus('down');
    return o;
  }

  /** Прогрев: настоящий запрос разбора; llm: ok — только после валидного ответа (tz/11, 5.3). */
  async warmup(): Promise<boolean> {
    if (!this.cfg.enabled) return false;
    const r = await this.parse('скок у меня в ноябре ушло всего', '2026-11-24', null);
    if (r.ok) {
      this.setStatus('ok');
      return true;
    }
    if (r.reason !== 'rejected') this.setStatus('down');
    return false;
  }

  /** Каждые 60 с простоя — проверочный запрос, чтобы сервер не выгрузил модель. */
  startKeepAlive() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.cfg.enabled) return;
      if (Date.now() - this.lastOkAt > 60000) void this.warmup();
    }, 60000);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  percentile(p: number): number | null {
    if (!this.latencies.length) return null;
    const s = [...this.latencies].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  }
}
