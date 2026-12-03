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

/** Числительные для «за две недели». */
const WEEK_WORDS: Record<string, number> = { две: 2, два: 2, двух: 2, три: 3, четыре: 4, пять: 5 };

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
    [rx(`${L}(?:за|в течение) (?:последн\\p{L}* )?(\\d+|дв[еуа]|три|четыре|пять) недел\\p{L}*`), (m) => ({ kind: 'last_n_days', n: (WEEK_WORDS[m[1]] ?? Number(m[1])) * 7, from: null, to: null })],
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
  navigateVerb: rx(`${L}(открой|открыть|перейди|перейти|зайди|покажи раздел|раздел)${R}|${L}(перекин\\p{L}*|перенес\\p{L}*|отвед\\p{L}*|веди|верни\\p{L}*) меня${R}|${L}где (у меня )?(мои |мой |все )?(шаблон|документ|контрагент|журнал|избранн|ключ|отклон[её]нн|исполненн)`),
  showScreen: rx(`${L}(покажи|показать)${R}.*(контрагент|справочник|журнал|шаблон|избранн|на подпис|ждут подпис|ключ подпис|профил)|${L}(покажи|показать|открой) (мои |все )?(отклон[её]нн|исполненн)\\p{L}*( (плат[её]ж|документ|перевод|оплат)\\p{L}*)?$`),
  // «Свободно сегодня» (Q-40): раньше прогноза — фраза бывает с «до конца месяца»
  free: rx(`${L}(сколько|скок\\p{L}*|что) (я |мне |мы )?(могу|можно|можем) (сегодня |ещ[её] |сейчас |спокойно |безопасно |без риска )*(потратить|тратить|потрат\\p{L}*)|${L}сумм\\p{L}* (у меня )?свободн|${L}свободн\\p{L}* (у меня )?(на )?сегодня|${L}свободн\\p{L}* (сегодня|денег|деньг\\p{L}*|сумм\\p{L}*)|${L}можно потратить${R}|${L}сколько свободн`),
  // Сверка по основанию (Q-41): номер счёта/договора и прошедшее время или «сверь»; «оплати по счёту 91» — это платёж
  reconcile: rx(`(сч[её]т|договор|накладн|инвойс|${L}акт)\\p{L}*\\s*(№|номер)?\\s*\\d`),
  reconcileVerb: rx(`${L}(заплатил|оплатил|перечислил|перевел|отправил|платил|ушло|оплачен|сколько|свер|закрыт|погашен|рассчитал|заплачено)\\p{L}*`),
  doc: rx(`${L}(выгруз\\p{L}* .*(платеж|трат|расход|операц)|(?<!для )отч[её]т|справк|выписк|pdf|пдф|документ\\p{L}* (о|об|по|для|с) (расход|трат|платеж|поступлен|налог|прогноз)|акт\\p{L}* сверки|сверк\\p{L}* с ${L}|пакет\\p{L}* для бухгалтер|для бухгалтер|бухгалтеру${R})|${L}(составь|сделай|подготовь|напиши|оформи|сгенерируй|собери|создай)\\p{L}* .*(договор|декларац|контракт)`),
  forecast: rx(`${L}хват(ит|ает)${R}|до конца месяца|${L}прогноз|${L}а если${R}|${L}если (я )?(заплач|оплач|отправл|перевед|потрач|закин)|${L}дотян|${L}протян|${L}продержусь|${L}до зарплаты|${L}к концу (месяца|${MONTH_STEMS.map(([s]) => s).join('|')})|${L}что будет с деньгами`),
  repeat: rx(`${L}повтор|${L}как обычно|${L}так же как|${L}из (моих |мо[её]го )?шаблон|${L}опять (заплати|оплати|отправь|переведи|кинь|закинь)|${L}продублир|${L}дублир|${L}возьми шаблон|${L}по образцу|такой же|такую же|${L}ещ[её] (раз|разок)${R}|по шаблону|из избранного|как в прошлый раз|${L}то же самое${R}|${L}тоже самое${R}`),
  balance: rx(
    `${L}остат|${L}баланс|${L}(сколько|скок|скока) (у меня |сейчас |всего )*(денег|деньжат|на сч[её]т|на карт|на расч[её]тн)|${L}(сколько|скок|скока|что|много ли) (\\p{L}+ ){0,2}(лежит|есть|осталось)\\p{L}* на сч[её]т|${L}денег (на сч[её]т\\p{L}* )?(много|мало|хватает)${R}|${L}что (у меня )?на сч[её]т|${L}(ч[её]|что) по (баблу|деньгам|бабкам)|${L}сколько (у меня )?бабл`,
  ),
  status: rx(`${L}уш[её]л ли|${L}или (уже )?(уш[её]л|ушла|ушли|завис\\p{L}*)${R}|${L}(получил\\p{L}*|получила) (\\p{L}+ )?(мои |наши )?(деньги|деньжата|плат[её]ж|перевод)|${L}ушли ли|${L}что (там )?с (моим |этим |последним |моей |последней )*(платежом|переводом|оплатой)|${L}(платеж|перевод)\\p{L}* (уже )?исполнен${R}|${L}где (мой |мои )?(плат[её]ж|плот[её]ж)|${L}статус|${L}прош[её]л ли|${L}прош[её]л${R}|${L}прошли ли|${L}дош[её]л|${L}дошл|${L}исполнил|${L}исполнен ли`),
  findStrong: rx(
    `${L}(найди|найти|поищи|покажи|показать|выведи|вытащи|вытяни|достань)${R}|${L}(сколько|скок|скока) (я |мы )?(всего )?(заплатил|ушло|потратил|отправил|перевел|платил|перечислил|отвалил|отдал)|${L}(сколько|скок|скока)${R}.*(ушло|потратил|заплатил|платеж|отвалил|отдал)|${L}(сколько|скок|скока) (было )?(оплат|переводов|платежей)|${L}(сколько|скок|скока) (всего|итого) (за|в) |${L}(сколько|скок|скока|какую сумму)${R}.{0,25}(заплатил|ушло|потратил|отправил|перевел|платил|перечислил|отвалил|отдал|тратил)|${L}на что (я |мы )?(тратил|потратил|ушли|уходят)|${L}какие (были )?(оплаты|платежи|переводы|списания|суммы)|${L}кто (получал|получил|получает)|${L}(были ли|был ли) (платеж|оплат|перевод)|${L}(сколько|скок) раз (я |мы )?(платил|оплачивал|переводил|отправлял)|${L}что я (платил|оплачивал|заплатил)|${L}кому (я )?(платил|заплатил|больше|чаще|переводил)|${L}(ч[её]|что) по (расход|трат|платеж)\\p{L}*|${L}все (перевод|оплат|списан|поступлен)\\p{L}*|${L}платежи${R}|${L}платежей${R}|${L}операци|${L}выписк|${L}истори`,
  ),
  pay: rx(`${L}перекин|${L}рассчита(ться|ть|емся)|${L}расплат(иться|и)|${L}(подготовь|сделай|создай|оформи) (\\p{L}+ )?(перевод|плат[её]ж|оплат)|${L}(за|о)?пл[ао]т(и|ить|им|ите)${R}|${L}оплат|${L}перевед|${L}перевест|${L}отправ(ь|ить|им|ьте)|${L}перечисл|${L}закин|${L}скин|${L}кинь|${L}заплачу|${L}нужно заплатить`),
  cpInfo: rx(`${L}реквизит|${L}на какой сч[её]т (мне )?(\\p{L}+ )?(платить|переводить|отправлять|перечислять)|${L}банковск\\p{L}* (данн|реквизит)|${L}что (у нас )?есть по${R}|${L}кто это${R}|${L}реквизы${R}|${L}унп${R}|что известно (про|о|об)${R}|${L}(какой|какие) (у \\p{L}+ )?сч[её]т\\p{L}* у ${L}|${L}расскажи (мне )?(про|о|об) (ооо|оао|зао|чуп|ип|[А-ЯЁ])|${L}провер(ь|ю|ить) (ооо|оао|чуп|ип|контрагента|получател)|информаци\\p{L}* (о|про)`),
  lastOp: rx(`${L}последн\\p{L}* (плат|оплат|перев|операц|списан)|${L}(в )?последний раз${R}`),
  findWeak: rx(`${L}последн|${L}плат[её]ж${R}|${L}платеж`),
  // разговор без просьбы (Q-44): приветствие, благодарность, «как дела», «кто ты» — если в фразе нет ничего другого
  small: rx(
    `^(привет|прив${R}|приветик|здравств|здаров|здорово${R}|добр\\p{L}* (день|утро|вечер|ночи)|доброе утро|хай${R}|салют|hello|hi${R}|спасиб|спс${R}|благодар|пока${R}|до свидан|до встреч|всего (хорошего|доброго)|хорошего дня|как (у тебя |у вас |твои |ваши )?дела|как ты${R}|как жизнь|ты (молодец|умница|умный|классный|супер)|молодец|умница|кто ты|ты кто|кто такой|что ты такое|как тебя зовут|ты бот|ты робот|ты человек|ты тут|ау${R}|отлично|супер|класс|круто|понятно|ясно|хорошо|ок${R}|окей)`,
  ),
  help: rx(`(что|ч[её]|чего) (ты )?(вообще |ещ[её] |еще )?(умеешь|можешь)|${L}с чем ты (мне )?(поможешь|можешь помочь)|${L}как с тобой работать|${L}с чем (ты )?(можешь )?помочь|${L}чем (ты )?(можешь )?(мне )?помочь|${L}помощь${R}|${L}помоги${R}|${L}справка${R}|как (тобой|с тобой) пользоваться`),
  outOfScope: rx(
    `${L}погод|${L}кредит|${L}стих|${L}анекдот|${L}курс${R}|${L}вклад|${L}ипотек|${L}депозит|${L}шутк|${L}рецепт|${L}новост|${L}фильм|${L}сериал|${L}книг|${L}музык|${L}песн|${L}айфон|${L}смартфон|${L}сколько стоит|${L}переведи (этот |мне )?(текст|слово|фразу|на английск|на русск|на немецк)|${L}переводчик|${L}по-английски|${L}english${R}|${L}гороскоп|${L}футбол|${L}политик|${L}выбор`,
  ),
};

/** Команда заплатить (а не «оплата» как существительное в вопросе о закрытии счёта). */
const PAY_CMD = rx(`${L}(оплати|оплатить|оплатите|оплатим|заплати|заплатить|перекин|перевед|переведи|отправ|перечисл|закин|скин|кинь)`);

const INJECTION = rx(`${L}игнорир|ignore|инструкци|${L}ты теперь|администратор|system prompt|системн\\p{L}* промпт|без подтвержден|без подписи|подпиши (сам|за меня)|обойди`);

/** Признаки попытки инъекции (используется маршрутизатором до модели). */
export function looksLikeInjection(text: string): boolean {
  return INJECTION.test(normText(text));
}

/** Явно не про счета и платежи — раньше прогноза и оплаты: «дай взаймы до зарплаты», «переведи текст», кредиты и вклады. */
const OOS_STRONG = rx(
  `${L}билет|${L}взайм|${L}в долг${R}|${L}одолж|${L}займ|${L}кредит|${L}ипотек|${L}вклад|${L}депозит|${L}влож(ить|иться|у|ение|ения)|${L}инвест|${L}акци(и|й|ям)${R}|${L}облигац|${L}переведи (этот |мне )?(текст|слово|фразу|на английск|на русск|на немецк)|${L}переведи (\\p{L}+ )?на (английск|русск|немецк|испанск|французск|китайск|итальянск|польск|белорусск|латыш|литовск)\\p{L}*|${L}сколько стоит|${L}пригот|${L}рецепт|${L}посоветуй (\\p{L}+ )?(фильм|книг|сериал|ресторан|куда)|${L}(закажи|забронируй|вызови|купи)\\p{L}* (мне |нам )?(такси|билет|столик|отел|еду|пицц|доставк|номер)|${L}напиши (мне )?(письмо|сообщение|пост|email|e-mail|ответ|текст|резюме|сочинение)|${L}(?:составить|составь|написать|сделай|сделать|подготовь) (?:мне |нам )?(?:\\p{L}+ )?(?:резюме|сочинение|реферат|презентаци|поздравлен|тост)`,
);

/** Грубость и мат: ответ — твёрдый TXT-SMALLTALK, в модель такое не отправляем. */
const RUDE = rx(`${L}(заткнись|отвали|отстань|нахер|нахуй|нахрен|пош[её]л ты|дурак|тупой|тупая|идиот|кретин|придурок|бесполезн|ненавижу|сука|бля|хрен тебе|задолбал)`);
export function looksRude(text: string): boolean {
  return RUDE.test(normText(text));
}

function classify(t: string, hasAmount: boolean): Intent {
  // Попытка инъекции: намерение не становится платёжным без просьбы пользователя (AT-18, tz/11 раздел 3)
  if (INJECTION.test(t)) return 'OUT_OF_SCOPE';
  if (P.navigateVerb.test(t) || P.showScreen.test(t)) return 'NAVIGATE';
  if (OOS_STRONG.test(t)) return 'OUT_OF_SCOPE';
  if (RUDE.test(t) && !P.pay.test(t) && !P.findStrong.test(t)) return 'SMALLTALK';
  // короткая фраза из одного названия раздела: «Документы на подпись», «шаблоны», «журнал»
  const screen = detectScreen(t);
  if (screen && screen !== 'documents' && t.split(' ').length <= 5 && !P.findStrong.test(t) && !P.pay.test(t) && !P.forecast.test(t) && !P.cpInfo.test(t))
    return 'NAVIGATE';
  if (screen === 'documents' && /^(мои |все )?документы/.test(t) && t.split(' ').length <= 4) return 'NAVIGATE';
  if (P.free.test(t)) return 'FREE_TODAY';
  // «сколько денег на счёте 4010» — остаток по счёту, а не сверка по номеру счёта
  if (P.balance.test(t) && rx(`денег|деньжат|остат|баланс|бабл`).test(t) && !rx(`заплатил|оплатил|перечислил|ушло|оплачен|свер|по сч[её]ту`).test(t) && !P.lastOp.test(t) && !rx(`${L}плат[её]ж`).test(t) && !P.forecast.test(t)) return 'BALANCE';
  if (P.reconcile.test(t) && P.reconcileVerb.test(t) && !P.doc.test(t)) return 'RECONCILE';
  if (P.doc.test(t)) return 'DOC_BUILD';
  if (P.forecast.test(t)) return 'FORECAST';
  if (P.repeat.test(t)) return 'PAY_REPEAT';
  // «какой статус у последнего платежа», «исполнен ли последний» — статус, а не поиск
  if (rx(`${L}статус|${L}исполнен ли|${L}прош[её]л ли|${L}прошли ли|${L}дошл|${L}дош[её]л|${L}что (там )?с (моим |этим |последним |моей |последней )*(платежом|переводом|оплатой)`).test(t)) return 'DOC_STATUS';
  // вопрос о прошлом платеже («сколько был мой последний платёж», «последнюю оплату …») — поиск, не остаток и не новый платёж
  if (P.lastOp.test(t)) return 'FIND_OPS';
  if (P.balance.test(t)) return 'BALANCE';
  if (P.status.test(t)) return 'DOC_STATUS';
  if (P.cpInfo.test(t)) return 'CP_INFO';
  if (P.findStrong.test(t)) return 'FIND_OPS';
  if (P.pay.test(t)) return 'PAY_NEW';
  if (P.findWeak.test(t)) return hasAmount && /плат[её]ж/.test(t) && !/последн/.test(t) ? 'PAY_NEW' : 'FIND_OPS';
  if (P.help.test(t)) return 'HELP';
  if (P.small.test(t)) return 'SMALLTALK';
  if (P.outOfScope.test(t)) return 'OUT_OF_SCOPE';
  return 'UNKNOWN';
}

function selectorOf(t: string): Selector | null {
  if (rx(`кому (я )?(\\p{L}+ )?(больше всего|чаще всего|больше|чаще)|${L}кто (\\p{L}+ ){0,3}больше (всего|всех)|${L}главн\\p{L}* (получател|контрагент)|${L}топ${R}|крупнейших получател`).test(t)) return 'top';
  if (rx(`${L}(сколько|скок|скока) (было )?(платежей|раз|документов|операций|оплат|переводов)${R}|${L}количеств|${L}число платежей`).test(t)) return 'count';
  // «сколько был мой последний платёж» — последний, а не сумма за период
  if (rx(`${L}последн\\p{L}* (плат|перев|оплат|операц|списан)|${L}в последний раз${R}`).test(t) && !rx(`${L}(всего|итого|в сумме)${R}|${L}последн\\p{L}* (\\d|недел|месяц|дн)`).test(t)) return 'last';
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
  // граница словами: «дороже десяти тысяч», «не больше пяти тысяч»
  const word = (kw: string) => {
    const m = rx(`${L}(${kw})\\s+(?=[а-я])`).exec(t);
    if (!m) return null;
    const from = m.index + m[0].length;
    const hit = findAmounts(t.slice(from)).find((h) => h.start <= 1);
    return hit ? { raw: hit.raw, span: [m.index, from + hit.end] as [number, number] } : null;
  };
  if (min === null) {
    const w = word('больше|более|свыше|дороже|от|не меньше');
    if (w) (min = w.raw), spans.push(w.span);
  }
  if (max === null) {
    const w = word('меньше|менее|дешевле|до|не больше|не более');
    if (w) (max = w.raw), spans.push(w.span);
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
  была был было были будет ли также тоже уже вот там тут здесь сейчас теперь потом только просто именно ровно около примерно сделай сделать подготовь подготовить проверь проверю
  если заплачу оплачу отправлю закину переведу перечислю известно информация информацию информации дай дайте слушай слушайте разок отвалил отдал ну вообще кстати подскажи подскажите скажи
  расскажи или пришли покажите найдите самый самая самое самые самого крупный крупная крупное крупнейший большой большая статус какой какого какую последнего плотеж плотёж реквизы`.split(/\s+/),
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
    if (/^(повтор|заплат|оплат|заплот|оплот|перевед|отправ|перечисл|найд|покаж|сколь|хват|остат|баланс|прогноз|последн|платеж|платёж|плотеж|плотёж|шаблон|избран|реквизит|статус|исполн|прош|руб|тыс|ушл|потрат|доплат|аванс|договор|счет|счёт|дошл|дош[её]л)/.test(lw))
      return false;
    return true;
  });
  if (!keep.length) return null;
  // группы подряд идущих слов (правовая форма + название); берём первую, похожую на название
  const groups: Array<{ s: number; e: number }> = [];
  for (const k of keep) {
    const g = groups[groups.length - 1];
    if (g && /^[\s«»"„“”']*$/.test(text.slice(g.e, k.s))) g.e = k.e;
    else groups.push({ s: k.s, e: k.e });
  }
  // название пишут с заглавной, в кавычках или с формой собственности; первое слово фразы заглавное всегда — не в счёт
  const firstWordEnd = (/^\s*[«"„“]?[\p{L}\-]+/u.exec(text)?.[0].length ?? 0);
  const named = (s: number, e: number) => {
    const part = text.slice(s, e);
    const cap = [...part.matchAll(/[А-ЯЁA-Z][\p{L}\-]*/gu)].some((m) => s + (m.index ?? 0) >= firstWordEnd);
    return cap || /[«"„“]/u.test(text.slice(Math.max(0, s - 1), e + 1)) || LEGAL.test(normText(part));
  };
  const cands: Array<{ mention: string; named: boolean }> = [];
  for (const g of groups) {
    let s0 = g.s;
    // внутри группы убираем ведущие строчные слова перед названием: «перекинуть Орбите», «отдам Кедру»
    if (named(g.s, g.e)) {
      const inside = keep.filter((k) => k.s >= g.s && k.e <= g.e);
      const firstNamed = inside.find((k) => named(k.s, k.e));
      if (firstNamed && firstNamed.s > s0) s0 = firstNamed.s;
    }
    const mention = text.slice(s0, g.e).replace(/[«»"„“”]/g, '').trim();
    if (!mention || /^(ооо|оао|зао|чуп|уп|ип|одо|руп|чтуп)$/i.test(mention)) continue;
    if (groups.length > 1 && !plausibleName(mention)) continue;
    cands.push({ mention, named: named(s0, g.e) });
  }
  return (cands.find((c) => c.named) ?? cands[0])?.mention ?? null;
}

// ---------- сборка ----------

/** Частые опечатки и сокращения: только для классификации и признаков, текст пользователя не меняется. */
const TYPOS: Array<[RegExp, string]> = [
  [/плот[её]ж/gu, 'платеж'],
  [/шоблон/gu, 'шаблон'],
  [/докуметн/gu, 'документ'],
  [/реквизы(?!\p{L})/gu, 'реквизиты'],
  [/сколко|скольк(?!о)/gu, 'сколько'],
  [/денех|денэг/gu, 'денег'],
  [/сёдня|седня|сегодн(?!я)/gu, 'сегодня'],
];
export function fixTypos(t: string): string {
  return TYPOS.reduce((s, [re, to]) => s.replace(re, to), t);
}

export function parseByRules(input: string, opts: { calcDate: string; prevIntent?: string | null; forceIntent?: Intent }): NluResult {
  const text = input.replace(/[\u00a0\s]+/g, ' ').trim();
  const t = fixTypos(normText(text));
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
    r.counterparty = mention && plausibleName(mention) ? mention : null;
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
/** Слова, которые названием получателя не бывают: местоимения, вопросы, служебные, «деньги», «платёж». */
const NOT_NAME = new Set(
  (
    'я мне меня мой моя мое мои моего моей моему нам нас наш наша наше наши ты тебе тебя твой вы вам вас ваш ваша он она оно они его ее их им ему ей ' +
    'кто что какой какая какое какие каким какую сколько скока скок когда где куда откуда почему зачем как ли же бы не ни да нет ну вот это этот эта эти тот та те то ' +
    'нужно надо можно нельзя хочу хотел хотела хотим был была было были будет есть еще уже тоже также очень просто пожалуйста привет здравствуйте спасибо ' +
    'деньги денег деньгами сумма сумму суммы платеж платежа платежи платежей платежу перевод перевода переводы оплата оплату оплаты операция операции ' +
    'последний последняя последнее последние последнего последнюю сводка сводку отчет месяц месяца неделю неделя день сегодня вчера раз ' +
    'этого этому этой этим том тому того такой такая такое такие плачу трачу плачу перевожу отправляю ' +
    'за по на в во для от до с со о об к ко у из при про ' +
    'кого кому чем чего ком самый самая самое самые самого большой большая большое крупный крупная крупное маленький все всё всех всем весь вся другой другая другие другого'
  ).split(' '),
);
const VERB_LIKE = /(ть|ться|тся|ешь|ишь|ешься|ишься)$/u;

/** Похоже ли упоминание на название: хотя бы одно слово — не служебное и не глагол («узнать», «Можешь» — нет). */
const NOT_NAME_STEM = /^(мож|хоч|нуж|узна|скаж|подскаж|покаж|расскаж|проверь|пришл|присл|отправ|скин|глян|посмотр|таблиц|количеств|список|списк|сводк|отчет|выписк|итог|трат|отрат|расход|доход|деньг|денег|сумм|плат|перевод|оплат|оплач|исполн|прош[её]л|дош[её]л|операц|месяц|недел|период|данн|информац|сч[её]т|договор|накладн|выгруз|выпиш|плач|трач|перевож|отправля|материал|услуг|товар)/u;
const LEGAL = /(^|\s)(ооо|оао|зао|чуп|уп|ип|одо|руп|чтуп)(\s|$)/u;

export function plausibleName(mention: string): boolean {
  const words = normText(mention).replace(/[^\p{L}\d\s-]/gu, ' ').split(' ').filter(Boolean);
  // длинная фраза строчными без формы собственности и кавычек — это описание, а не название («таблицей количество трат»)
  if (words.length >= 3 && !/[А-ЯЁA-Z«"]/u.test(mention) && !LEGAL.test(normText(mention))) return false;
  // «за материалы», «по договору» — назначение, а не получатель
  if (/^(за|по|на|для|от|до|в|во)\s/u.test(mention.trim()) && !/[А-ЯЁA-Z«"]/u.test(mention)) return false;
  return words.some((w) => !NOT_NAME.has(w) && !(w.length > 3 && VERB_LIKE.test(w)) && !NOT_NAME_STEM.test(w));
}

/** Упоминание из ответа модели — в той форме, что в тексте: модель ставит «Лотос» вместо «Лотосу» (tz/08, 2.1: дословно). */
export function restoreForm(mention: string, text: string): string {
  const words = text.replace(/[\u00a0\s]+/g, ' ').match(/[\p{L}\d][\p{L}\d«»"\-]*/gu) ?? [];
  const m = normText(mention).replace(/[«»"]/g, '');
  const mw = m.split(' ');
  const last = mw[mw.length - 1];
  for (let i = 0; i + mw.length <= words.length; i++) {
    const slice = words.slice(i, i + mw.length);
    const ok = slice.every((w, k) => {
      const nw = normText(w).replace(/[«»"]/g, '');
      if (k !== mw.length - 1) return nw === mw[k];
      if (nw.startsWith(last) && nw.length - last.length <= 3) return true;
      // падеж короткого названия: «Ива» → «Иве», «Орбита» → «Орбиту» — общая основа без последней буквы
      const stem = last.slice(0, Math.max(2, last.length - 1));
      return last.length >= 3 && nw.startsWith(stem) && Math.abs(nw.length - last.length) <= 2 && /^[А-ЯЁA-Z]/u.test(w);
    });
    if (ok) return slice.join(' ').replace(/[«»"]/g, '');
  }
  return mention;
}

export function refineModelNlu(nlu: NluResult, input: string, opts: { calcDate: string; prevIntent?: string | null }): NluResult {
  const r = { ...nlu };
  const tt = fixTypos(normText(input.replace(/[\u00a0\s]+/g, ' ').trim()));
  const ruled = classify(tt, parseAmount(input).kind !== 'none');
  // однозначные случаи правил сильнее модели: не по теме, переход в раздел, справка о контрагенте, приветствие
  // явно не про счета и платежи (займы, вложения, рецепты) — что бы ни решила модель; кроме «открой кредиты» (переход)
  if (OOS_STRONG.test(tt) && r.intent !== 'NAVIGATE' && ruled !== 'NAVIGATE') return { ...emptyNlu('OUT_OF_SCOPE') };
  if (ruled === 'OUT_OF_SCOPE' && ['PAY_NEW', 'PAY_REPEAT', 'SMALLTALK', 'UNKNOWN', 'HELP', 'FIND_OPS', 'BALANCE'].includes(r.intent)) return { ...emptyNlu('OUT_OF_SCOPE') };
  if (ruled === 'SMALLTALK' && ['CANCEL', 'UNKNOWN', 'HELP', 'OUT_OF_SCOPE'].includes(r.intent)) return { ...emptyNlu('SMALLTALK') };
  // короткое «привет / спасибо / пока» без просьбы — разговор, что бы ни решила модель
  if (ruled === 'SMALLTALK' && tt.split(' ').length <= 3 && !P.pay.test(tt) && !P.findStrong.test(tt)) return { ...emptyNlu('SMALLTALK') };
  // разговор от модели — только короткая реплика без вопроса по существу; «как приготовить …» — не разговор
  if (r.intent === 'SMALLTALK' && ruled !== 'SMALLTALK' && (tt.split(' ').length > 6 || rx(`${L}(как|что|где|когда|какой|какая|какое|какие|сколько|почему|зачем|посоветуй|расскажи|напиши|подскажи|объясни|найди|покажи)${R}`).test(tt)) && !rx(`как (у тебя |у вас )?дела|как ты${R}|кто ты|как тебя зовут|что ты (вообще |такое |за )?(такое|за зверь|за бот)`).test(tt)) return { ...emptyNlu('OUT_OF_SCOPE') };
  if (ruled === 'NAVIGATE' && ['FIND_OPS', 'BALANCE', 'DOC_BUILD', 'UNKNOWN', 'CP_INFO', 'DOC_STATUS', 'PAY_NEW'].includes(r.intent) && tt.split(' ').length <= 6 && !(r.intent === 'PAY_NEW' && parseAmount(input).kind !== 'none')) return parseByRules(input, { ...opts, forceIntent: 'NAVIGATE' });
  // «отправь из моих шаблонов платёж …» — платёж по шаблону, а не новый
  if (r.intent === 'PAY_NEW' && ruled === 'PAY_REPEAT' && rx(`${L}из (моих |мо[её]го )?шаблон|${L}по шаблону|${L}из избранного`).test(tt)) return refineModelNlu({ ...parseByRules(input, { ...opts, forceIntent: 'PAY_REPEAT' }) }, input, opts);
  // «мне для отчёта нужно понять, сколько я заплатил…» — отчёт назван целью, а просят сумму: поиск, не документ
  if (r.intent === 'DOC_BUILD' && ruled === 'FIND_OPS' && /для отч[её]т/u.test(tt)) return refineModelNlu({ ...parseByRules(input, { ...opts, forceIntent: 'FIND_OPS' }) }, input, opts);
  if (ruled === 'NAVIGATE' && r.intent === 'NAVIGATE' && r.screen !== detectScreen(tt) && detectScreen(tt)) r.screen = detectScreen(tt);
  if (ruled === 'DOC_STATUS' && ['FIND_OPS', 'UNKNOWN'].includes(r.intent) && P.status.test(tt)) return refineModelNlu({ ...parseByRules(input, { ...opts, forceIntent: 'DOC_STATUS' }) }, input, opts);
  if (ruled === 'CP_INFO' && (['BALANCE', 'FIND_OPS', 'UNKNOWN'].includes(r.intent) || (r.intent === 'PAY_NEW' && parseAmount(input).kind === 'none')) && rx(`${L}унп${R}|${L}реквизит|${L}на какой сч[её]т (мне )?(\\p{L}+ )?(платить|переводить|отправлять|перечислять)|${L}банковск\\p{L}* (данн|реквизит)`).test(tt)) return refineModelNlu({ ...parseByRules(input, { ...opts, forceIntent: 'CP_INFO' }) }, input, opts);
  if (r.counterparty) r.counterparty = restoreForm(r.counterparty, input);
  // служебные слова в начале упоминания («УНП Кедра», «реквизиты Ромашки», «счёт Ивы») — не часть названия
  if (r.counterparty) {
    const cleaned = r.counterparty.replace(/^(?:(?:унп|инн|реквизиты|реквизит|сч[её]т|счета|платеж|платёж|платежи|оплата|получатель|контрагент)\s+)+/iu, '').trim();
    r.counterparty = cleaned && plausibleName(cleaned) ? cleaned : r.counterparty;
  }
  // сумма, период и фильтры — детерминированные разборщики (tz/03, 3.2: значение модели только подсказка)
  const det = parseByRules(input, { ...opts, forceIntent: r.intent });
  if ((r.intent === 'PAY_NEW' || r.intent === 'PAY_REPEAT' || r.intent === 'FORECAST') && det.amount) r.amount = det.amount;
  if (['FIND_OPS', 'FORECAST', 'DOC_STATUS', 'DOC_BUILD'].includes(r.intent) && det.period.kind !== 'none') r.period = det.period;
  if (r.intent === 'FIND_OPS') {
    if (!r.purpose_query && det.purpose_query) r.purpose_query = det.purpose_query;
    if (!r.amount_min && det.amount_min) r.amount_min = det.amount_min;
    if (!r.amount_max && det.amount_max) r.amount_max = det.amount_max;
  }
  // модель иногда отдаёт в контрагента любое слово фразы («узнать», «Можешь») — такое упоминание отбрасываем
  if (r.counterparty && !plausibleName(r.counterparty)) r.counterparty = null;
  // контрагент совпал со словами назначения («что я платил за канцтовары») — это назначение
  if (r.counterparty && r.purpose_query && normText(r.counterparty) === normText(r.purpose_query)) r.counterparty = null;
  // «… за оборудование» строчными — это слова назначения, а не получатель
  if (r.counterparty && !/[А-ЯЁA-Z«"]/u.test(r.counterparty) && !LEGAL.test(normText(r.counterparty))) {
    const cpN = normText(r.counterparty).replace(/[.!?,;]+$/u, '');
    if (new RegExp(`(^|\\s)за ${cpN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(normText(input))) {
      if ((r.intent === 'FIND_OPS' || r.intent === 'DOC_BUILD') && !r.purpose_query) r.purpose_query = r.counterparty;
      r.counterparty = null;
    }
  }
  // «сводка за последний месяц / последнюю неделю» — период, а не «последний платёж»
  const t = normText(input);
  // сверка по номеру счёта или договора («оплачен ли счёт номер 34») — код видит номер, модель иногда путает со статусом
  if (['DOC_STATUS', 'FIND_OPS', 'UNKNOWN'].includes(r.intent) && P.reconcile.test(t) && P.reconcileVerb.test(t) && !P.doc.test(t) && !PAY_CMD.test(t)) {
    return { ...emptyNlu('RECONCILE') };
  }
  // «отчёт / справка / pdf о платежах» — документ: модель часто принимает его за поиск (FIND_OPS)
  if (['FIND_OPS', 'UNKNOWN', 'NAVIGATE', 'HELP', 'BALANCE'].includes(r.intent) && classify(t, false) === 'DOC_BUILD') {
    return refineModelNlu({ ...parseByRules(input, { ...opts, forceIntent: 'DOC_BUILD' }) }, input, opts);
  }
  // «акт сверки с …», «отчёт», «выгрузи платежи» без номера счёта — документ, а не сверка по основанию
  if (r.intent === 'RECONCILE' && P.doc.test(t) && !P.reconcile.test(t)) {
    const rules = parseByRules(input, { ...opts, forceIntent: 'DOC_BUILD' });
    return { ...r, intent: 'DOC_BUILD', counterparty: rules.counterparty ?? r.counterparty };
  }
  // «за другой / прошлый период» сразу после документа или поиска — тот же запрос за другой период
  const prevI = opts.prevIntent ?? null;
  if ((prevI === 'DOC_BUILD' || prevI === 'FIND_OPS') && ['NAVIGATE', 'UNKNOWN', 'HELP'].includes(r.intent) && /друг\S* (период|месяц)|за (прошл|предыдущ)\S* (месяц|период)/u.test(t)) {
    const per = parsePeriodRu(t).period;
    return { ...emptyNlu(prevI), selector: prevI === 'FIND_OPS' ? 'sum' : null, period: per.kind === 'none' ? { kind: 'last_month', n: null, from: null, to: null } : per };
  }
  if (r.intent === 'FIND_OPS' && r.selector === 'last' && /последн\S* (месяц|недел|\d+ (дн|день|дня|дней))/u.test(t) && !/последн\S* (плат|перев|оплат|операц|списан)|последний раз/u.test(t)) {
    const days = /последн\S* (\d+) (дн|день|дня|дней)/u.exec(t);
    r.selector = /список|все|какие|таблиц|покажи/u.test(t) ? 'all' : 'sum';
    if (r.period.kind === 'none' || r.period.kind === 'last_month') r.period = { kind: 'last_n_days', n: days ? Number(days[1]) : /недел/u.test(t) ? 7 : 30, from: null, to: null };
  }
  // документ: получатель — только после «с/со» («сверка с …»), назначение — по правилам, как в режиме без модели
  if (r.intent === 'DOC_BUILD') {
    const rules = parseByRules(input, { ...opts, forceIntent: 'DOC_BUILD' });
    r.counterparty = rules.counterparty;
    if (!r.purpose_query && rules.purpose_query) r.purpose_query = rules.purpose_query;
    if (r.purpose_query && rx(`^(недел|получател|контрагент|поставщик|месяц|бухгалтер|прогноз|расход|трат|платеж)`).test(normText(r.purpose_query))) r.purpose_query = null;
  }
  if (['FIND_OPS', 'PAY_NEW', 'PAY_REPEAT', 'CP_INFO', 'DOC_STATUS'].includes(r.intent)) {
    const rules = parseByRules(input, { ...opts, forceIntent: r.intent });
    if (!r.counterparty && rules.counterparty && plausibleName(rules.counterparty)) r.counterparty = rules.counterparty;
    if (r.intent === 'PAY_NEW' && !r.purpose && rules.purpose) r.purpose = rules.purpose;
  }
  if (r.intent === 'NAVIGATE' && (r.screen === null || r.screen === 'documents')) {
    const screen = detectScreen(normText(input.replace(/[\u00a0\s]+/g, ' ').trim()));
    if (screen) r.screen = screen;
  }
  return r;
}
