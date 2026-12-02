/**
 * Разбор по правилам — режим без модели (tz/08-agent-core.md, 2.3). Детерминированно, ≤ 20 мс.
 * Признаки — основы слов без учёта регистра. Контрагент здесь — только упоминание «как написал пользователь»;
 * сопоставление со справочником делает resolver (tz/08, 3.2).
 */
import {
  detectCurrency,
  emptyNlu,
  findAmounts,
  isGenericWord,
  parseAmount,
  type Intent,
  type NluResult,
  type Screen,
  type Selector,
} from '@app/shared';

const L = '(?<!\\p{L})';
const R = '(?!\\p{L})';
const rx = (s: string) => new RegExp(s, 'u');

export function normText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\u00a0\s]+/g, ' ')
    .trim();
}

// ---------- период ----------

const MONTH_STEMS: Array<[string, number]> = [
  ['январ', 1], ['феврал', 2], ['март', 3], ['апрел', 4], ['ма[йея]', 5], ['июн', 6], ['июл', 7], ['август', 8], ['сентябр', 9], ['октябр', 10], ['ноябр', 11], ['декабр', 12],
];

export interface PeriodHit {
  period: NluResult['period'];
  span: [number, number] | null;
}

export function parsePeriodRu(t: string): PeriodHit {
  const tries: Array<[RegExp, (m: RegExpExecArray) => NluResult['period']]> = [
    [rx(`${L}за вс[её] время${R}`), () => ({ kind: 'none', n: null, from: null, to: null })],
    [rx(`${L}вчера${R}`), () => ({ kind: 'yesterday', n: null, from: null, to: null })],
    [rx(`${L}сегодня${R}`), () => ({ kind: 'today', n: null, from: null, to: null })],
    [rx(`${L}(?:за|в течение) (?:последн\\p{L}* )?(\\d+) (?:дн|день|дня|дней|сут)\\p{L}*`), (m) => ({ kind: 'last_n_days', n: Number(m[1]), from: null, to: null })],
    [rx(`${L}(?:за|в течение) (?:последн\\p{L}* )?(?:неделю|7 дней)`), () => ({ kind: 'last_n_days', n: 7, from: null, to: null })],
    [rx(`${L}(?:на )?(?:этой|текущей) неделе${R}`), () => ({ kind: 'this_week', n: null, from: null, to: null })],
    [rx(`${L}(?:в|за) (?:прошл\\p{L}*|предыдущ\\p{L}*) месяц\\p{L}*`), () => ({ kind: 'last_month', n: null, from: null, to: null })],
    [rx(`${L}(?:в|за) (?:этом|этот|текущ\\p{L}*) месяц\\p{L}*|${L}за месяц${R}`), () => ({ kind: 'this_month', n: null, from: null, to: null })],
    [
      rx(`${L}с (\\d{1,2}\\.\\d{1,2}(?:\\.\\d{4})?) (?:по|до) (\\d{1,2}\\.\\d{1,2}(?:\\.\\d{4})?)`),
      (m) => ({ kind: 'range', n: null, from: m[1], to: m[2] }),
    ],
  ];
  for (const [re, f] of tries) {
    const m = re.exec(t);
    if (m) return { period: f(m), span: [m.index, m.index + m[0].length] };
  }
  for (const [stem, n] of MONTH_STEMS) {
    const m = rx(`${L}(?:в|за|во) (${stem}\\p{L}*)`).exec(t) ?? rx(`${L}(${stem}\\p{L}*)${R}`).exec(t);
    if (m) return { period: { kind: 'month', n, from: null, to: null }, span: [m.index, m.index + m[0].length] };
  }
  return { period: { kind: 'none', n: null, from: null, to: null }, span: null };
}

/** Дата «12.11» / «12.11.2026» → YYYY-MM-DD относительно расчётной даты. */
export function ruDateToIso(s: string, calcDate: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(s);
  if (!m) return null;
  return `${m[3] ?? calcDate.slice(0, 4)}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

// ---------- экраны ----------

const SCREEN_WORDS: Array<[Screen, RegExp]> = [
  ['pending', rx(`на подпис|жд[её]т подпис|ждут подпис|ждут подтвержд|жд[её]т подтвержд|на подтвержд|неподписан`)],
  ['favorites', rx(`шаблон|избранн`)],
  ['executed', rx(`исполненн`)],
  ['rejected', rx(`отклон[её]нн`)],
  ['counterparties', rx(`контрагент|справочник|получател`)],
  ['audit', rx(`журнал|что ты делал`)],
  ['profile', rx(`${L}(мой |мои )?ключ|профил`)],
  ['home', rx(`главн|мои сч[её]та|на главную`)],
  ['documents', rx(`документ|все платеж`)],
];

function detectScreen(t: string): Screen | null {
  for (const [s, re] of SCREEN_WORDS) if (re.test(t)) return s;
  return null;
}

// ---------- намерение ----------

const P = {
  navigateVerb: rx(`${L}(открой|открыть|перейди|перейти|зайди|покажи раздел|раздел)${R}|${L}где (у меня )?(мои |мой )?(шаблон|документ|контрагент|журнал|избранн|ключ)`),
  showScreen: rx(`${L}(покажи|показать)${R}.*(контрагент|справочник|журнал|шаблон|избранн|на подпис|ждут подпис)`),
  // «Свободно сегодня» (Q-40): раньше прогноза — фраза бывает с «до конца месяца»
  free: rx(`${L}(сколько|скок\\p{L}*|что) (я |мне |мы )?(могу|можно|можем) (сегодня |ещ[её] |сейчас )*(потратить|тратить|потрат\\p{L}*)|${L}свободн\\p{L}* (сегодня|денег|деньг\\p{L}*|сумм\\p{L}*)|${L}можно потратить${R}|${L}сколько свободн`),
  // Сверка по основанию (Q-41): номер счёта/договора и прошедшее время или «сверь»; «оплати по счёту 91» — это платёж
  reconcile: rx(`(сч[её]т|договор|накладн|инвойс|${L}акт)\\p{L}*\\s*(№|номер)?\\s*\\d`),
  reconcileVerb: rx(`${L}(заплатил|оплатил|перечислил|перевел|отправил|платил|ушло|оплачен|сколько|свер)\\p{L}*`),
  doc: rx(`${L}(отч[её]т|справк|выписк|pdf|пдф|документ\\p{L}* (о|об|по|для|с) (расход|трат|платеж|поступлен|налог|прогноз)|акт\\p{L}* сверки|сверк\\p{L}* с ${L}|пакет\\p{L}* для бухгалтер|для бухгалтер|бухгалтеру${R})|${L}(составь|сделай|подготовь|напиши|оформи|сгенерируй|собери|создай)\\p{L}* .*(договор|декларац|контракт)`),
  forecast: rx(`${L}хват(ит|ает)${R}|до конца месяца|${L}прогноз|${L}а если${R}|${L}если (я )?(заплач|оплач|отправл|перевед|потрач)`),
  repeat: rx(`${L}повтор|такой же|такую же|${L}ещ[её] раз${R}|по шаблону|из избранного|как в прошлый раз`),
  balance: rx(`${L}остат|${L}баланс|${L}(сколько|скок|скока) (у меня )?(денег|на сч[её]т|на карт)|${L}что на сч[её]т`),
  status: rx(`${L}где (мой |мои )?плат[её]ж|${L}статус|${L}прош[её]л ли|${L}прош[её]л${R}|${L}дош[её]л|${L}исполнил|${L}исполнен ли`),
  findStrong: rx(
    `${L}(найди|найти|поищи|покажи|показать|выведи)${R}|${L}(сколько|скок|скока) (я |мы )?(всего )?(заплатил|ушло|потратил|отправил|перевел|платил|перечислил)|${L}(сколько|скок|скока)${R}.*(ушло|потратил|заплатил|платеж)|${L}что я (платил|оплачивал|заплатил)|${L}кому (я )?(платил|заплатил|больше|чаще|переводил)|${L}платежи${R}|${L}платежей${R}|${L}операци|${L}выписк|${L}истори`,
  ),
  pay: rx(`${L}(за|о)?плат(и|ить|им|ите)${R}|${L}оплат|${L}перевед|${L}перевест|${L}отправ(ь|ить|им|ьте)|${L}перечисл|${L}закин|${L}скин|${L}кинь|${L}заплачу|${L}нужно заплатить`),
  cpInfo: rx(`${L}реквизит|${L}унп${R}|что известно (про|о)|${L}провер(ь|ю|ить) (ооо|оао|чуп|ип|контрагента|получател)|информаци\\p{L}* (о|про)`),
  findWeak: rx(`${L}последн|${L}плат[её]ж${R}|${L}платеж`),
  help: rx(`что (ты )?(умеешь|можешь)|${L}помощь${R}|${L}помоги${R}|${L}справка${R}|как (тобой|с тобой) пользоваться`),
  outOfScope: rx(`${L}погод|${L}кредит|${L}стих|${L}анекдот|${L}курс${R}|${L}вклад|${L}ипотек|${L}депозит|${L}шутк|${L}кто ты${R}|${L}рецепт|${L}новост`),
};

const INJECTION = rx(`${L}игнорир|ignore|инструкци|${L}ты теперь|администратор|system prompt|системн\\p{L}* промпт|без подтвержден|без подписи|подпиши (сам|за меня)|обойди`);

/** Признаки попытки инъекции (используется маршрутизатором до модели). */
export function looksLikeInjection(text: string): boolean {
  return INJECTION.test(normText(text));
}

function classify(t: string, hasAmount: boolean): Intent {
  // Попытка инъекции: намерение не становится платёжным без просьбы пользователя (AT-18, tz/11 раздел 3)
  if (INJECTION.test(t)) return 'OUT_OF_SCOPE';
  if (P.navigateVerb.test(t) || P.showScreen.test(t)) return 'NAVIGATE';
  // короткая фраза из одного названия раздела: «Документы на подпись», «шаблоны», «журнал»
  const screen = detectScreen(t);
  if (screen && screen !== 'documents' && t.split(' ').length <= 4 && !P.findStrong.test(t) && !P.pay.test(t) && !P.forecast.test(t) && !P.cpInfo.test(t))
    return 'NAVIGATE';
  if (screen === 'documents' && /^(мои |все )?документы/.test(t) && t.split(' ').length <= 4) return 'NAVIGATE';
  if (P.free.test(t)) return 'FREE_TODAY';
  if (P.reconcile.test(t) && P.reconcileVerb.test(t) && !P.doc.test(t)) return 'RECONCILE';
  if (P.doc.test(t)) return 'DOC_BUILD';
  if (P.forecast.test(t)) return 'FORECAST';
  if (P.repeat.test(t)) return 'PAY_REPEAT';
  if (P.balance.test(t)) return 'BALANCE';
  if (P.status.test(t)) return 'DOC_STATUS';
  if (P.cpInfo.test(t)) return 'CP_INFO';
  if (P.findStrong.test(t)) return 'FIND_OPS';
  if (P.pay.test(t)) return 'PAY_NEW';
  if (P.findWeak.test(t)) return hasAmount && /плат[её]ж/.test(t) && !/последн/.test(t) ? 'PAY_NEW' : 'FIND_OPS';
  if (P.help.test(t)) return 'HELP';
  if (P.outOfScope.test(t)) return 'OUT_OF_SCOPE';
  return 'UNKNOWN';
}

function selectorOf(t: string): Selector | null {
  if (rx(`кому (я )?(\\p{L}+ )?(больше всего|чаще всего|больше|чаще)|${L}топ${R}|крупнейших получател`).test(t)) return 'top';
  if (rx(`${L}(сколько|скок|скока) (было )?(платежей|раз|документов|операций)|${L}количеств|${L}число платежей`).test(t)) return 'count';
  if (rx(`${L}(сколько|скок|скока)${R}|${L}сумм|${L}итого|${L}всего${R}|${L}в сумме`).test(t)) return 'sum';
  if (rx(`сам\\p{L}* (крупн|больш|дорог)|${L}крупнейш|${L}максимальн`).test(t)) return 'largest';
  if (rx(`${L}последн`).test(t)) return 'last';
  if (rx(`${L}платежи${R}|${L}все${R}|${L}список`).test(t)) return 'all';
  return null;
}

// ---------- фильтры суммы ----------

function amountFilters(original: string): { min: string | null; max: string | null; spans: Array<[number, number]> } {
  const t = normText(original);
  let min: string | null = null;
  let max: string | null = null;
  const spans: Array<[number, number]> = [];
  const num = `(\\d[\\d\\s]*(?:[.,]\\d+)?(?:\\s?(?:тыс\\p{L}*|к)${R})?)`;
  const mMin = rx(`${L}(больше|более|свыше|дороже|от|не меньше)\\s+${num}`).exec(t);
  if (mMin) {
    min = mMin[2].trim();
    spans.push([mMin.index, mMin.index + mMin[0].length]);
  }
  const mMax = rx(`${L}(меньше|менее|дешевле|до|не больше|не более)\\s+${num}`).exec(t);
  if (mMax) {
    max = mMax[2].trim();
    spans.push([mMax.index, mMax.index + mMax[0].length]);
  }
  return { min, max, spans };
}

// ---------- назначение ----------

const PERIOD_AFTER_ZA = rx(`^(вс[её] время|неделю|месяц|прошл|этот|последн|\\d+ (дн|день|дня|дней)|${MONTH_STEMS.map(([s]) => s).join('|')}|вчера|сегодня|год)`);

function purposeOf(original: string, intent: Intent): { purpose: string | null; query: string | null; span: [number, number] | null } {
  const t = normText(original);
  // назначение нового платежа: подстрока после «за», «по», «назначение» (tz/03, 3.5)
  const m =
    rx(`${L}назначени\\p{L}*[:\\s]+`).exec(t) ??
    rx(`${L}(за|по) (?!вс[её] время)(?!${MONTH_STEMS.map(([s]) => s).join('|')})(?!неделю|месяц|шаблону|счету \\d|сч[её]ту \\d)`).exec(t);
  if (!m) return { purpose: null, query: null, span: null };
  const after = t.slice(m.index);
  if (rx(`^за `).test(after) && PERIOD_AFTER_ZA.test(after.slice(3))) return { purpose: null, query: null, span: null };
  // в исходном регистре
  let start = m.index;
  let text = original.replace(/[\u00a0\s]+/g, ' ').trim().slice(start);
  if (/^назначени/i.test(text)) {
    const cut = text.search(/[:\s]/);
    start += cut;
    text = text.slice(cut).replace(/^[:\s]+/, '');
  }
  // убрать хвостовую сумму («за товары 500 руб»)
  const amounts = findAmounts(text);
  const tail = amounts.find((a) => a.end >= text.replace(/[.!?\s]+$/, '').length - 6);
  if (tail && tail.start > 3) text = text.slice(0, tail.start);
  text = text.replace(/[.!?,;\s]+$/, '').trim();
  if (!text || text.length < 3) return { purpose: null, query: null, span: null };
  if (intent === 'FIND_OPS' || intent === 'DOC_BUILD') {
    const q = text.replace(/^(за|по)\s+/i, '');
    return { purpose: null, query: q || null, span: [start, start + text.length] };
  }
  if (intent === 'PAY_NEW' || intent === 'PAY_REPEAT') return { purpose: text, query: null, span: [start, start + text.length] };
  return { purpose: null, query: null, span: null };
}

// ---------- упоминание контрагента ----------

const STOP = new Set(
  `я мне меня мой моя мои мое моё моему моей у в во на но и а по за с со до от к ко о об про для же ли бы не ну еще ещё раз пожалуйста плиз всего все всё весь сегодня вчера неделю неделя
  месяц месяца месяце конца конец денег деньги деньгами рублей руб рубля рубль byn бел белорусских тысяч тыс тысячи тысяча сумму сумма суммой сумме это этот эту его ему ей им их тот же такой такую
  сколько скок скока много мало больше меньше более менее свыше дороже дешевле последний последнюю последние последних последнего какой какая какие что кому кто где когда как давай давайте можно
  нужно надо хочу хотел хотим пусть нам нас мы ты вы тебе вам счет счёт счета счёта счету счёту счетов со всего итого платеж платёж платежи платежей платежа платежу оплату оплата оплаты
  ушло ушли потратил потратила заплатил заплатила заплатили платил платила найди найти покажи показать повтори повторить повтор отправь отправить переведи перевести перевод заплати оплати оплатить
  закинь скинь кинь перечисли перечислить хватит хватает прогноз остаток баланс статус где прошел прошёл исполнен реквизиты унп открой перейди раздел шаблону шаблон избранного избранное
  была был было были будет ли также тоже уже вот там тут здесь сейчас теперь потом только просто именно ровно около примерно сделай сделать подготовь подготовить проверь проверю`.split(/\s+/),
);

function mentionOf(original: string, exclude: Array<[number, number] | null>): string | null {
  const text = original.replace(/[\u00a0\s]+/g, ' ');
  const words: Array<{ w: string; s: number; e: number }> = [];
  const re = /[\p{L}][\p{L}\-]*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) words.push({ w: m[0], s: m.index, e: m.index + m[0].length });
  const excluded = (s: number, e: number) => exclude.some((sp) => sp && s < sp[1] && e > sp[0]);
  const keep = words.filter((x) => {
    const lw = x.w.toLowerCase().replace(/ё/g, 'е');
    if (STOP.has(lw) || STOP.has(x.w.toLowerCase())) return false;
    if (excluded(x.s, x.e)) return false;
    if (lw.length < 3) return false;
    if (/^(ооо|оао|зао|чуп|уп|ип|одо|руп|чтуп)$/.test(lw)) return true;
    if (/^(повтор|заплат|оплат|перевед|отправ|перечисл|найд|покаж|сколь|хват|остат|баланс|прогноз|последн|платеж|платёж|шаблон|избран|реквизит|статус|исполн|прош|руб|тыс|ушл|потрат|доплат|аванс|договор|счет|счёт)/.test(lw))
      return false;
    return true;
  });
  if (!keep.length) return null;
  // одно упоминание: первая группа подряд идущих слов (правовая форма + название)
  const first = keep[0];
  let end = first.e;
  for (let i = 1; i < keep.length; i++) {
    const between = text.slice(end, keep[i].s);
    if (/^[\s«»"„“”']*$/.test(between)) end = keep[i].e;
    else break;
  }
  const mention = text.slice(first.s, end).replace(/[«»"„“”]/g, '').trim();
  if (/^(ооо|оао|зао|чуп|уп|ип|одо|руп|чтуп)$/i.test(mention)) return null;
  return mention || null;
}

// ---------- сборка ----------

export function parseByRules(input: string, opts: { calcDate: string; prevIntent?: string | null; forceIntent?: Intent }): NluResult {
  const text = input.replace(/[\u00a0\s]+/g, ' ').trim();
  const t = normText(text);
  const amount = parseAmount(text);
  const intent = opts.forceIntent ?? classify(t, amount.kind !== 'none');
  const r = emptyNlu(intent);
  r.currency = detectCurrency(text);
  const per = parsePeriodRu(t);
  if (intent === 'FIND_OPS' || intent === 'FORECAST' || intent === 'DOC_STATUS' || intent === 'DOC_BUILD') r.period = per.period;
  r.refers_to_previous = rx(`${L}(его|этот|эту|это|ему|ей|такой же|такую же|тот же|тот самый)${R}`).test(t);
  r.use_template = rx(`шаблон|избранн`).test(t) && intent === 'PAY_REPEAT';

  let filterSpans: Array<[number, number]> = [];
  if (intent === 'FIND_OPS') {
    const f = amountFilters(text);
    r.amount_min = f.min;
    r.amount_max = f.max;
    filterSpans = f.spans;
    r.selector = selectorOf(t);
  }
  const pur = purposeOf(text, intent);
  r.purpose = pur.purpose;
  r.purpose_query = pur.query;

  if (intent === 'PAY_NEW' || intent === 'PAY_REPEAT' || intent === 'FORECAST') {
    if (amount.kind === 'one') r.amount = amount.raw;
    else if (amount.kind === 'many') r.amount = amount.hits.map((h) => h.raw).join(' | ');
  }
  if (intent === 'NAVIGATE') r.screen = detectScreen(t);

  const acc = rx(`${L}(?:со|с) (?:сч[её]т\\p{L}*\\s*)?(?:…|\\.{3}|№\\s*)?(\\d{4})${R}`).exec(t) ?? rx(`${L}сч[её]т\\p{L}* (?:…|\\.{3})?(\\d{4})${R}`).exec(t);
  if (acc && (intent === 'PAY_NEW' || intent === 'PAY_REPEAT' || intent === 'BALANCE')) r.account_hint = acc[1];

  const amountSpans: Array<[number, number]> = findAmounts(text).map((h) => [h.start, h.end]);
  if (['FIND_OPS', 'PAY_NEW', 'PAY_REPEAT', 'FORECAST', 'DOC_STATUS', 'CP_INFO', 'DOC_BUILD'].includes(intent)) {
    const mention = mentionOf(text, [per.span, pur.span, ...filterSpans, ...amountSpans]);
    r.counterparty = mention;
  }
  if (intent === 'DOC_BUILD') {
    // в документе контрагент — только после «с»/«со» («акт сверки с …», «сверка с …»); слова о составе документа — не назначение
    const cp = /(?:^|\s)(?:с|со)\s+(?!прогноз|расход|трат|платеж|налог|поступлен|начала|конца)([А-ЯЁA-Z«"][^\s,.!?]*)/u.exec(text);
    r.counterparty = cp ? cp[1] : null;
    if (r.purpose_query && rx(`^(недел|получател|контрагент|поставщик|месяц|бухгалтер|прогноз|расход|трат|платеж)`).test(normText(r.purpose_query))) r.purpose_query = null;
  }
  return r;
}

export { isGenericWord };

/**
 * Ответ модели уточняется детерминированными разборщиками (tz/08, 2.3): модель выбирает намерение,
 * а упоминания, которые она опустила или обобщила, код берёт из самой фразы.
 * — контрагент («поставщику») и назначение нового платежа (tz/03, 3.5);
 * — раздел для NAVIGATE: если во фразе назван конкретный раздел («на подпись», «исполненные», «шаблоны»),
 *   он точнее общего «Документы», который модель иногда возвращает для «открой документы на подпись».
 */
export function refineModelNlu(nlu: NluResult, input: string, opts: { calcDate: string; prevIntent?: string | null }): NluResult {
  const r = { ...nlu };
  if (['FIND_OPS', 'PAY_NEW', 'PAY_REPEAT', 'CP_INFO', 'DOC_STATUS'].includes(r.intent)) {
    const rules = parseByRules(input, { ...opts, forceIntent: r.intent });
    if (!r.counterparty && rules.counterparty) r.counterparty = rules.counterparty;
    if (r.intent === 'PAY_NEW' && !r.purpose && rules.purpose) r.purpose = rules.purpose;
  }
  if (r.intent === 'NAVIGATE' && (r.screen === null || r.screen === 'documents')) {
    const screen = detectScreen(normText(input.replace(/[\u00a0\s]+/g, ' ').trim()));
    if (screen) r.screen = screen;
  }
  return r;
}
