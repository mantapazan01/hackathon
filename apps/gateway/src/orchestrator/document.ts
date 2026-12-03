/**
 * DOC_BUILD — документы Фина (решение команды, Q-42; тексты — tz/03-dialogs.md, 7.12).
 * Модель (если включена) выбирает только вид документа и блоки из закрытого списка; план с цифрой или неизвестным
 * блоком отклоняется — тогда план по правилам. Все числа, строки таблиц и подписи считает этот модуль по данным банка
 * (только чтение) и форматирует format.ts. Чего в данных банка нет (поступления, начисленные налоги) — раздел-пробел
 * без чисел. Содержимое хэшируется каноническим JSON (documentHash); отпечаток уходит в подвал документа и в запись
 * журнала `document.built`, номер записи — в блок. PDF собирает устройство. Договоры и декларации — отказ.
 */
import {
  CHIP,
  TXT,
  addDays,
  documentHash,
  formatClientShort,
  formatCpAccountTail,
  formatDate,
  formatDateShort,
  formatFingerprint,
  formatInt,
  formatMoney,
  formatMonthYear,
  formatPeriod,
  monthEnd,
  monthStart,
  normalizeIban,
  paginate,
  plural,
  resolvePeriod,
  type Chip,
  type DocBlockKind,
  type DocContent,
  type DocKind,
  type DocSection,
  type NluResult,
  type TextLine,
} from "@app/shared";
import { ref } from "../facts";
import { computeForecast } from "../forecast/forecast";
import { chip, textBlock, tl, whyChip } from "../render/blocks";
import type { Reply, TurnContext } from "./context";
import { cpNotFound, askMany } from "./find";
import {
  STEP,
  loadBalances,
  loadDirectory,
  loadHistory,
  loadProfile,
} from "./load";
import {
  buildCandidates,
  purposeMatches,
  resolveMention,
  type Candidate,
} from "./resolve";

const STEP_DOC = "Собираю документ";

/** Договоры и декларации — юридические документы: Фин их не составляет (решает код, не модель). */
const REFUSE = /(договор|декларац|контракт|доверенност)/iu;
const PAY_BY_CONTRACT = /(по|за)\s+договор/iu;

/** Вид документа по словам пользователя; null — слов о виде нет (тогда вид из плана модели или «расходы»). */
export function docKindMatch(text: string, nlu: NluResult): DocKind | null {
  const t = text.toLowerCase().replace(/ё/g, "е");
  if (/поступлен|приход|выручк|доход/.test(t)) return "income";
  if (/налог|взнос|фсзн/.test(t) && !/пакет/.test(t)) return "taxes";
  if (/прогноз|до конца месяца|хватит/.test(t)) return "forecast";
  if (/сверк/.test(t) && nlu.counterparty) return "counterparty";
  if (/недел/.test(t)) return "weekly";
  if (/расход|трат|платеж/.test(t)) return "expenses";
  if (/пакет|бухгалтер/.test(t)) return "accountant";
  return null;
}

/** Блоки по умолчанию и допустимые для вида документа. */
const DEFAULT_BLOCKS: Record<DocKind, DocBlockKind[]> = {
  expenses: ["headline", "filters", "by_payee", "table"],
  weekly: ["headline", "filters", "by_week", "table"],
  counterparty: ["headline", "filters", "table"],
  forecast: ["headline", "chart", "table"],
  accountant: ["headline", "by_payee", "table"],
  income: [],
  taxes: [],
};
const ALLOWED: Record<DocKind, readonly DocBlockKind[]> = {
  expenses: ["headline", "filters", "by_payee", "by_week", "table"],
  weekly: ["headline", "filters", "by_payee", "by_week", "table"],
  counterparty: ["headline", "filters", "by_week", "table"],
  forecast: ["headline", "chart", "table"],
  accountant: ["headline", "filters", "by_payee", "by_week", "table"],
  income: [],
  taxes: [],
};

const GAP_INCOME = {
  title: "Поступления",
  text: "В данных банка нет поступлений: банк передаёт только исходящие платёжные поручения. Раздел оставлен пустым — ничего не досчитано.",
  what: "поступлений",
};
const GAP_TAXES = {
  title: "Налоги и взносы",
  text: "Начисленных налогов и взносов в данных банка нет — их считает бухгалтер. Платежи в бюджет, если были, входят в расходы.",
  what: "начисленных налогов и взносов",
};

const permille = (part: number, whole: number) =>
  whole > 0
    ? Math.max(0, Math.min(1000, Math.round((part / whole) * 1000)))
    : 0;
const nPay = (n: number) =>
  `${formatInt(n)} ${plural(n, "платёж", "платежа", "платежей")}`;

export interface DocExtra {
  docKind?: string | null;
}

export async function buildDocument(
  ctx: TurnContext,
  nlu: NluResult,
  extra: DocExtra = {},
): Promise<Reply> {
  const F = ctx.facts;
  const text = ctx.userText;
  // 0. Договор, декларация — отказ, документа нет
  if (REFUSE.test(text) && !PAY_BY_CONTRACT.test(text) && !extra.docKind) {
    return {
      blocks: [textBlock("TXT-DOC-REFUSE", [tl(TXT["TXT-DOC-REFUSE"])])],
      chips: [
        chip(CHIP.expensesReport, { intent: "DOC_BUILD", docKind: "expenses" }),
      ],
      templateIds: ["TXT-DOC-REFUSE"],
      explain: {
        kind: "doc_refuse",
        slots: {},
        notDone: "Документа не составлял, в банк ничего не отправлял.",
      },
    };
  }

  // 1. План: модель (только перечисления, проверка кодом) или правила
  const fromChip =
    extra.docKind && (DEFAULT_BLOCKS as Record<string, unknown>)[extra.docKind]
      ? (extra.docKind as DocKind)
      : null;
  // вид документа решает код по словам запроса; модель — только при отсутствии таких слов
  const rulesKind = fromChip ?? docKindMatch(text, nlu);
  let kind: DocKind = rulesKind ?? "expenses";
  let blocks = DEFAULT_BLOCKS[kind];
  let planSource: "model" | "rules" = "rules";
  // модель видит только то, что человек набрал или сказал: подпись чипа может быть названием из банка (INV-5)
  const ownText = ctx.source === "text" || ctx.source === "voice";
  if (!extra.docKind && ownText && ctx.gw.model.cfg.enabled) {
    const p = await ctx.gw.model.planDocument(
      text,
      ctx.calcDate,
      ctx.state.lastIntent ?? null,
    );
    if (p.ok) {
      if (!rulesKind) kind = p.plan.kind;
      let allowed = p.plan.blocks.filter((b) => ALLOWED[kind].includes(b));
      // разбивку по неделям модель ставит и там, где о неделях не просили: тогда разбивка — по получателям
      if (allowed.includes("by_week") && !/недел/i.test(text) && kind !== "weekly") {
        allowed = allowed.filter((b) => b !== "by_week");
        if (ALLOWED[kind].includes("by_payee") && !allowed.includes("by_payee")) {
          const at = allowed.indexOf("table");
          allowed.splice(at < 0 ? allowed.length : at, 0, "by_payee");
        }
      }
      blocks =
        allowed.length || !DEFAULT_BLOCKS[kind].length
          ? allowed
          : DEFAULT_BLOCKS[kind];
      planSource = "model";
    } else if (p.reason !== "disabled") {
      ctx.log("document.plan_rejected", {
        reason: p.reason,
        latencyMs: p.latencyMs,
        fallback: { kind, blocks },
      });
    }
  }
  if (kind === "counterparty" && !nlu.counterparty) kind = "expenses";
  const has = (b: DocBlockKind) => blocks.includes(b);

  // 2. Данные банка (только чтение)
  const prof = await loadProfile(ctx);
  const client = formatClientShort(prof.client.name);
  const range0 = resolvePeriod(nlu.period, ctx.calcDate);
  let cp: Candidate | null = null;
  let dir: Awaited<ReturnType<typeof loadDirectory>> | null = null;
  if (
    nlu.counterparty &&
    (kind === "counterparty" ||
      kind === "expenses" ||
      kind === "weekly" ||
      kind === "accountant")
  ) {
    dir = await loadDirectory(ctx);
    const cands = buildCandidates(dir.dir, null);
    const res = resolveMention(nlu.counterparty, text, cands);
    if (res.kind === "one") cp = res.c;
    else if (res.kind === "many")
      return askMany(ctx, nlu, res.mention, res.list);
    else if (res.kind === "none")
      return cpNotFound(ctx, nlu, res.mention, res.nearest);
  }
  const filtered = !!(cp || nlu.purpose_query);
  // период: названный; без периода — текущий месяц, а при отборе по получателю или назначению — вся история
  const hist = await loadHistory(
    ctx,
    range0 ? { dateFrom: range0.from, dateTo: range0.to } : {},
  );
  const histDates = hist.docs.map((d) => d.date).sort();
  const from =
    range0?.from ??
    (filtered
      ? (histDates[0] ?? monthStart(ctx.calcDate))
      : monthStart(ctx.calcDate));
  const to = range0
    ? range0.to > ctx.calcDate
      ? ctx.calcDate
      : range0.to
    : ctx.calcDate;
  let docs = hist.docs.filter((d) => d.date >= from && d.date <= to);
  const nRead = docs.length;
  const filters: string[] = [];
  if (cp) {
    docs = docs.filter((d) => d.payeeUnp === cp!.unp);
    filters.push(`получатель ${cp.name}`);
  }
  if (nlu.purpose_query) {
    docs = docs.filter((d) => purposeMatches(nlu.purpose_query!, d.purpose));
    filters.push(`назначение «${nlu.purpose_query}»`);
  }
  docs = [...docs].sort((a, b) =>
    a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1,
  );
  const total = docs.reduce((a, d) => a + d.amountKopecks, 0);
  const wholeMonth =
    from === monthStart(from) &&
    (to === monthEnd(from) || to === ctx.calcDate) &&
    from.slice(0, 7) === to.slice(0, 7);
  const periodWord = wholeMonth
    ? formatMonthYear(from)
    : formatPeriod(from, to);
  const periodText = formatPeriod(from, to);
  const asOf = formatDate(ctx.calcDate);

  const histF = hist.fact;
  const nReadF = F.calc(
    "число документов за период",
    [histF],
    "count",
    nRead,
    String(nRead),
    "просмотрено документов",
  );
  const totalF = F.calc(
    "сумма платежей документа",
    [histF],
    "money",
    total,
    formatMoney(total),
    "итог документа",
  );
  const asOfF = F.config(
    "CALC_DATE",
    "date",
    ctx.calcDate,
    asOf,
    "данные банка на дату",
  );

  // 3. Разделы — всё строками, посчитанными здесь
  const sections: DocSection[] = [];
  const gaps: Array<typeof GAP_INCOME> = [];
  let title: string;

  if (kind === "income" || kind === "taxes") {
    const g = kind === "income" ? GAP_INCOME : GAP_TAXES;
    title =
      kind === "income"
        ? `Поступления за ${periodWord}`
        : `Налоги и взносы за ${periodWord}`;
    gaps.push(g);
  } else if (kind === "forecast") {
    title = `Прогноз остатка на ${formatDate(monthEnd(ctx.calcDate))}`;
    const balances = (
      await loadBalances(
        ctx,
        prof.client.accounts.map((a) => a.accountNumber),
      )
    ).filter((b) => b.kopecks !== null);
    if (!balances.length) {
      // остатков нет — прогноз не строим с нулём, раздел-пробел (tz/03 4.6: без остатка прогноза нет)
      gaps.push({
        title: "Остаток на счетах",
        text: "Банк сейчас не вернул остатки по счетам — без них прогноз не считается. Попробуйте позже.",
        what: "остатков по счетам",
      });
    } else {
      const fc = await ctx.step(STEP.forecast, async () =>
        computeForecast({
          calcDate: ctx.calcDate,
          balances: balances.map((b) => ({
            account: b.account,
            kopecks: b.kopecks!,
          })),
          docs: hist.docs,
          agentDocIds: ctx.gw.agentDocIds(),
        }),
      );
      const me = formatDateShort(fc.monthEnd);
      if (has("headline"))
        sections.push({
          type: "headline",
          title: `Останется на ${me}`,
          value: formatMoney(fc.end),
          note: fc.hasHistory
            ? `по темпу трат за ${formatInt(fc.N)} ${plural(fc.N, "день", "дня", "дней")}`
            : "без истории трат",
        });
      if (has("chart")) {
        const max = Math.max(fc.B, fc.end, fc.end7, 1);
        sections.push({
          type: "chart",
          title: "Остаток",
          points: [
            {
              label: `Сейчас, ${formatDateShort(ctx.calcDate)}`,
              value: formatMoney(fc.B),
              level: permille(fc.B, max),
            },
            {
              label: `${me} · темп ${formatInt(fc.N)} дн.`,
              value: formatMoney(fc.end),
              level: permille(Math.max(0, fc.end), max),
            },
            {
              label: `${me} · темп 7 дн.`,
              value: formatMoney(fc.end7),
              level: permille(Math.max(0, fc.end7), max),
            },
          ],
        });
      }
      if (has("table"))
        sections.push({
          type: "table",
          title: "Из чего сложено",
          columns: ["Статья", "Сумма"],
          align: ["left", "right"],
          rows: [
            ["На счетах сейчас", formatMoney(fc.B)],
            ["Уже отправлено, ещё не исполнено", formatMoney(fc.pending)],
            [`Уйдёт до ${me} по темпу`, formatMoney(fc.spend)],
            [`Останется на ${me}`, formatMoney(fc.end)],
            [`По темпу последних 7 дней`, formatMoney(fc.end7)],
          ],
          total: null,
        });
      gaps.push({
        title: "Поступления до конца месяца",
        text: "Будущих поступлений в данных банка нет — прогноз их не учитывает.",
        what: "будущих поступлений",
      });
    }
  } else {
    title =
      kind === "counterparty" && cp
        ? `Сверка с ${cp.name} за ${periodWord}`
        : nlu.purpose_query && !cp
          ? `Платежи: «${nlu.purpose_query}»`
          : kind === "weekly"
            ? `Платежи по неделям за ${periodWord}`
            : kind === "accountant"
              ? `Справка для бухгалтера за ${periodWord}`
              : `Расходы за ${periodWord}`;
    if (has("headline"))
      sections.push({
        type: "headline",
        title: kind === "counterparty" ? "Заплачено" : "Итого расходов",
        value: formatMoney(total),
        note: `${nPay(docs.length)} · ${periodText}`,
      });
    if (filters.length && (has("filters") || filtered))
      sections.push({ type: "filters", items: filters });
    if (docs.length && has("by_payee")) {
      const by = new Map<string, { name: string; sum: number; n: number }>();
      for (const d of docs) {
        const x = by.get(d.payeeUnp) ?? { name: d.payeeName, sum: 0, n: 0 };
        x.sum += d.amountKopecks;
        x.n++;
        by.set(d.payeeUnp, x);
      }
      const rows = [...by.values()].sort(
        (a, b) => b.sum - a.sum || a.name.localeCompare(b.name),
      );
      sections.push({
        type: "bars",
        key: "by_payee",
        title: "По получателям",
        rows: rows.map((r) => ({
          name: r.name,
          value: formatMoney(r.sum),
          note: nPay(r.n),
          share: permille(r.sum, total),
        })),
      });
    }
    if (docs.length && has("by_week")) {
      const weeks: Array<{ from: string; to: string; sum: number; n: number }> =
        [];
      for (let d = from; d <= to;) {
        const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
        const end = addDays(d, 6 - dow) < to ? addDays(d, 6 - dow) : to;
        const inW = docs.filter((x) => x.date >= d && x.date <= end);
        weeks.push({
          from: d,
          to: end,
          sum: inW.reduce((a, x) => a + x.amountKopecks, 0),
          n: inW.length,
        });
        d = addDays(end, 1);
      }
      sections.push({
        type: "bars",
        key: "by_week",
        title: "По неделям",
        rows: weeks.map((w) => ({
          name: `${formatDateShort(w.from)}–${formatDateShort(w.to)}`,
          value: formatMoney(w.sum),
          note: nPay(w.n),
          share: permille(w.sum, total),
        })),
      });
    }
    if (docs.length && has("table")) {
      if (kind === "counterparty") {
        sections.push({
          type: "table",
          title: "Платежи",
          columns: ["Дата", "№", "Назначение", "Счёт", "Сумма"],
          align: ["left", "left", "left", "left", "right"],
          rows: docs.map((d) => [
            formatDateShort(d.date),
            d.number ?? "—",
            d.purpose,
            formatCpAccountTail(d.payeeAccount),
            formatMoney(d.amountKopecks, { currency: false }),
          ]),
          total: ["Итого", "", "", "", formatMoney(total, { currency: false })],
        });
      } else {
        sections.push({
          type: "table",
          title: "Платежи",
          columns: ["Дата", "Получатель", "Назначение", "Сумма"],
          align: ["left", "left", "left", "right"],
          rows: docs.map((d) => [
            formatDateShort(d.date),
            d.payeeName,
            d.purpose,
            formatMoney(d.amountKopecks, { currency: false }),
          ]),
          total: ["Итого", "", "", formatMoney(total, { currency: false })],
        });
      }
    }
    // сверка: куда ушли деньги — счёт получателя против справочника
    if (kind === "counterparty" && cp && docs.length) {
      dir ??= await loadDirectory(ctx);
      const d0 = dir;
      const lines = docs.flatMap((d) => {
        const owner = d0.dir.find(
          (c) =>
            normalizeIban(c.account) === normalizeIban(d.payeeAccount) &&
            c.unp !== d.payeeUnp,
        );
        return owner
          ? [
              `Платёж № ${d.number ?? "—"} от ${formatDate(d.date)} ушёл на счёт ${formatCpAccountTail(d.payeeAccount)} — в справочнике он записан за ${owner.name}.`,
            ]
          : [];
      });
      sections.push({
        type: "note",
        title: "Счета получателя",
        lines: lines.length
          ? lines
          : [
              "Все платежи ушли на счета, которые в справочнике записаны за этим получателем.",
            ],
      });
    }
    if (kind === "accountant") gaps.push(GAP_INCOME, GAP_TAXES);
  }
  for (const g of gaps)
    sections.push({ type: "gap", title: g.title, text: g.text });
  sections.push({
    type: "note",
    title: "Как собрано",
    lines: [
      `Источник — платёжные поручения в банке, только чтение. Данные на ${asOf}.`,
      `Просмотрено документов за ${periodText}: ${formatInt(nRead)}.`,
      "Суммы посчитаны кодом по данным банка; документ не заменяет выписку и документы банка.",
    ],
  });

  const content: DocContent = {
    kind,
    title,
    client,
    period: periodText,
    asOf,
    sections,
  };
  const built = await ctx.step(
    STEP_DOC,
    async () => {
      const hash = documentHash(content);
      return { hash, fingerprint: formatFingerprint(hash) };
    },
    (r) => ({ summary: `отпечаток ${r.fingerprint}` }),
  );
  const pages = paginate(content).length;
  const entry = ctx.log("document.built", {
    kind,
    title,
    period: periodText,
    hash: built.hash,
    fingerprint: built.fingerprint,
    pages,
    nRead,
    total,
    plan: { source: planSource, blocks },
    content,
  });

  // 4. Ответ в чат
  const lines: TextLine[] = [];
  const templateIds: string[] = [];
  const hasMoney = kind !== "income" && kind !== "taxes";
  if (hasMoney && kind !== "forecast" && !docs.length) {
    const ft = filters.length ? ` (${filters.join("; ")})` : "";
    lines.push(
      tl(TXT["TXT-DOC-EMPTY"], {
        period_text: periodText,
        filters_text: ft,
        n_total: ref(nReadF),
      }),
    );
    templateIds.push("TXT-DOC-EMPTY");
  } else {
    lines.push(tl(TXT["TXT-DOC-READY"], { as_of: ref(asOfF) }, "fact"));
    templateIds.push("TXT-DOC-READY");
  }
  for (const g of gaps) {
    lines.push(tl(TXT["TXT-DOC-GAP"], { what: g.what }, "gap"));
    templateIds.push("TXT-DOC-GAP");
  }
  void totalF;

  const chips: Chip[] = [];
  if (kind !== "forecast") {
    const prev = addDays(from, -1);
    chips.push(
      chip(CHIP.otherPeriod, {
        intent: "DOC_BUILD",
        docKind: kind,
        nlu: {
          ...nlu,
          period: {
            kind: "month",
            n: Number(prev.slice(5, 7)),
            from: null,
            to: null,
          },
        },
      }),
    );
  }
  if (kind !== "accountant")
    chips.push(
      chip(CHIP.accountantPack, {
        intent: "DOC_BUILD",
        docKind: "accountant",
        nlu: { ...nlu, counterparty: null, purpose_query: null },
      }),
    );
  chips.push(whyChip());

  return {
    blocks: [
      textBlock(templateIds[0], lines),
      {
        type: "document",
        content,
        hash: built.hash,
        fingerprint: built.fingerprint,
        journalSeq: entry.seq,
        nRead,
        pages,
      },
    ],
    chips,
    templateIds,
    explain: {
      kind: "document",
      slots: { fingerprint: built.fingerprint },
      assumptions:
        planSource === "model"
          ? [
              "состав разделов выбрала модель из закрытого списка; числа посчитал код",
            ]
          : ["состав разделов выбран по словам запроса; числа посчитал код"],
      gaps: gaps.map((g) => `в данных банка нет ${g.what}`),
      notDone:
        "Документ собран из данных банка (только чтение); платежей не создавал, в банк ничего не отправлял.",
    },
  };
}
