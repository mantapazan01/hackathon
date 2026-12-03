/**
 * Банк · Документы (макет 02, S-03), в стиле главной: тёмная бирюзовая шапка — строка клиента и фильтр,
 * «Документы», «Исполнено в ноябре» крупной суммой, «N платежей · M получателей», чипы фильтров с числами.
 * Ниже — карточка помощника с отложенным черновиком («Черновик для … ждёт подписи» → «Открыть»), затем
 * документы по датам: точка статуса и статус, метка «от помощника», получатель, сумма. Черновики помощника
 * открываются заново (карточка проверки), документы банка — экран документа. Пусто — «Здесь пока ничего нет».
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatDayMonth, formatMoney, formatMoneyParts, formatMonthPrep, plural, type ShellDocRow } from '@app/shared';
import { Appear, Ico, P, Skel, Tap, Tx } from '../../src/dk/kit';
import { PullScroll } from '../../src/dk/pull';
import { AssistantFab, DarkButton, L, Lc, LightScreen, TEAL } from '../../src/dk/light';
import { BankHero, HeroChip, HeroRound } from '../../src/dk/bankHero';
import { Fin } from '../../src/dk/fin';
import { openChat } from '../../src/dk/assistant';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

type Kind = 'pending' | 'accepted' | 'executed' | 'rejected' | 'other';
const FILTERS: Array<[string, string, string]> = [
  ['all', 'Все', 'Документов пока нет'],
  ['pending', 'На подпись', 'Документов на подпись нет'],
  ['accepted', 'Принятые', 'Принятых документов нет'],
  ['executed', 'Исполненные', 'Исполненных документов не было'],
  ['rejected', 'Отклонённые', 'Отклонённых документов не было'],
];
const SEARCH_ICON = ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'];
const DOC_ICON = ['M7.5 3.5h9A2.5 2.5 0 0 1 19 6v12a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5z', 'M9 9h6', 'M9 13h6', 'M9 17h3'];

/** Статус строки: вид (для фильтра и цвета точки) и подпись. */
function statusOf(r: ShellDocRow): { kind: Kind; text: string; dot: string } {
  const s = r.statusName.toLowerCase();
  if (r.local) return { kind: 'pending', text: 'Черновик', dot: '#F2B33D' };
  if (/подпис|чернов/.test(s)) return { kind: 'pending', text: 'На подпись', dot: '#F2B33D' };
  if (/исполн/.test(s)) return { kind: 'executed', text: 'Исполнен', dot: '#17A57C' };
  if (/принят/.test(s)) return { kind: 'accepted', text: 'Принят банком', dot: '#2FB8D0' };
  if (/отклон|отказ|ошиб/.test(s)) return { kind: 'rejected', text: r.statusName, dot: '#E2553D' };
  return { kind: 'other', text: r.statusName, dot: L.ter };
}

export default function Docs() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const { session } = useSession();
  const [filter, setFilter] = useState(params.filter ?? 'all');
  const [rows, setRows] = useState<ShellDocRow[] | null>(null);
  const [all, setAll] = useState<ShellDocRow[] | null>(null);
  useEffect(() => {
    if (params.filter) setFilter(params.filter);
  }, [params.filter]);
  // оба списка: выбранный фильтр и «все» (сумма в шапке, числа на чипах, черновик); при потягивании — без мигания скелетом
  const load = useCallback(
    (quiet = false) => {
      if (!session) return Promise.resolve();
      if (!quiet) setRows(null);
      return Promise.all([
        api
          .documents(session.sessionId, filter)
          .then(setRows)
          .catch(() => setRows((r) => r ?? [])),
        api
          .documents(session.sessionId, 'all')
          .then(setAll)
          .catch(() => undefined),
      ]);
    },
    [session, filter],
  );
  const loaded = useRef(false);
  useEffect(() => {
    loaded.current = false;
  }, [filter]);
  useFocusEffect(
    useCallback(() => {
      void load(loaded.current);
      loaded.current = true;
    }, [load]),
  );

  // шапка: исполненные платежи в месяце расчётной даты (если их нет — все платежи банка за месяц)
  const month = useMemo(() => {
    if (!session || !all) return null;
    const m = session.calcDate.slice(0, 7);
    const bank = all.filter((r) => !r.local && r.date.slice(0, 7) === m);
    const done = bank.filter((r) => statusOf(r).kind === 'executed');
    const pick = done.length ? done : bank;
    return { executed: done.length > 0, n: pick.length, payees: new Set(pick.map((r) => r.payeeName)).size, sum: pick.reduce((a, r) => a + r.amountKopecks, 0) };
  }, [all, session]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of all ?? []) c[statusOf(r).kind] = (c[statusOf(r).kind] ?? 0) + 1;
    return c;
  }, [all]);
  const drafts = useMemo(() => (all ?? []).filter((r) => r.local && r.draftId), [all]);
  // документы по датам: новые сверху
  const groups = useMemo(() => {
    const g: Array<{ date: string; rows: ShellDocRow[] }> = [];
    for (const r of rows ?? []) {
      const last = g[g.length - 1];
      if (last && last.date === r.date.slice(0, 10)) last.rows.push(r);
      else g.push({ date: r.date.slice(0, 10), rows: [r] });
    }
    return g;
  }, [rows]);
  if (!session) return <LightScreen />;
  const empty = rows && !rows.length;
  const f = FILTERS.find((x) => x[0] === filter) ?? FILTERS[0];
  const sum = month ? formatMoneyParts(month.sum) : null;
  const openDraft = (r: ShellDocRow) => r.draftId && void api.reopen(session.sessionId, r.draftId).then(() => openChat());

  return (
    <LightScreen>
      <PullScroll onRefresh={() => load(true)} tint={TEAL[0]} contentContainerStyle={{ paddingBottom: 150 }}>
        <BankHero title="Документы" right={<HeroRound icon={SEARCH_ICON} label="Поиск" onPress={() => toast()} />}>
          <View style={{ paddingHorizontal: 20 }}>
            <View style={{ marginTop: 22, alignItems: 'center' }}>
              <Tx size={14} c="rgba(255,255,255,.66)" center>
                {month && !month.executed ? 'Платежи' : 'Исполнено'} в {formatMonthPrep(session.calcDate)}
              </Tx>
              <View style={{ height: 52, justifyContent: 'center', alignItems: 'center' }}>
                {sum ? (
                  <Tx size={44} w={600} ls={-0.035} lh={1.08} c="#fff" lines={1} center>
                    {sum.whole}
                    <Tx size={44} w={600} ls={-0.035} lh={1.08} c="rgba(255,255,255,.42)">
                      {sum.frac}
                    </Tx>
                    <Tx size={17} w={500} c="rgba(255,255,255,.62)">
                      {'  '}BYN
                    </Tx>
                  </Tx>
                ) : (
                  <Skel w={220} h={40} />
                )}
              </View>
              <Tx size={14} c="rgba(255,255,255,.62)" center style={{ marginTop: 2, minHeight: 18 }}>
                {month ? `${month.n} ${plural(month.n, 'платёж', 'платежа', 'платежей')} · ${month.payees} ${plural(month.payees, 'получатель', 'получателя', 'получателей')}` : ''}
              </Tx>
            </View>
          </View>
          {/* фильтры — все видны сразу, по центру в две строки, не уезжают за край экрана */}
          <View style={{ marginTop: 20, paddingHorizontal: 20, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            {FILTERS.map(([k, l]) => (
              <HeroChip key={k} label={l} n={k === 'pending' ? counts.pending : undefined} on={k === filter} onPress={() => setFilter(k)} />
            ))}
          </View>
        </BankHero>

        <Appear style={{ paddingHorizontal: 20, marginTop: 18 }}>
          {/* помощник: отложенный черновик ждёт подписи */}
          {drafts.length && filter !== 'executed' && filter !== 'rejected' && filter !== 'accepted' ? (
            <Tap onPress={() => openDraft(drafts[0])} label={`Черновик для ${drafts[0].payeeName} ждёт подписи — открыть`} scale={0.98} style={{ marginBottom: 14 }}>
              <Lc r={24} style={{ paddingVertical: 14, paddingLeft: 14, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Fin size={40} mood="think" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Tx size={15} w={600} c={L.text} lines={1}>
                    {drafts.length > 1 ? `Ждут подписи: ${drafts.length}` : 'Черновик ждёт подписи'}
                  </Tx>
                  <Tx size={13} c={L.sec} style={{ marginTop: 2 }} lines={1}>
                    {drafts[0].payeeName} · {formatMoney(drafts[0].amountKopecks)}
                  </Tx>
                </View>
                <View style={{ height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: L.dark, justifyContent: 'center' }}>
                  <Tx size={14} w={500} c="#fff">
                    Открыть
                  </Tx>
                </View>
              </Lc>
            </Tap>
          ) : null}

          {empty ? (
            <View style={{ alignItems: 'center', marginTop: 70 }}>
              <Lc r={46} style={{ width: 92, height: 92, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={DOC_ICON} size={34} c={L.ter} sw={1.6} />
              </Lc>
              <Tx size={24} w={600} ls={-0.025} c={L.text} center style={{ marginTop: 20 }}>
                Здесь пока ничего нет
              </Tx>
              <Tx size={15} c={L.sec} center style={{ marginTop: 6 }}>
                {f[2]}
              </Tx>
              <View style={{ marginTop: 22 }}>
                <DarkButton title="Показать все" onPress={() => setFilter('all')} />
              </View>
            </View>
          ) : rows ? (
            groups.map((g) => (
              <View key={g.date} style={{ marginBottom: 14 }}>
                <Tx size={13} w={600} ls={0.04} c={L.cap} style={{ marginLeft: 6, marginBottom: 8 }}>
                  {formatDayMonth(g.date).toUpperCase()}
                </Tx>
                <Lc r={22} style={{ paddingHorizontal: 16 }}>
                  {g.rows.map((r, i) => (
                    <DocRow key={`r${r.id ?? r.draftId ?? i}`} r={r} last={i === g.rows.length - 1} onDraft={openDraft} />
                  ))}
                </Lc>
              </View>
            ))
          ) : (
            <Lc r={22} style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
              {[0, 1, 2, 3].map((i) => (
                <Skel key={i} w="100%" h={46} r={12} style={{ marginVertical: 10, backgroundColor: 'rgba(22,24,26,.06)' }} />
              ))}
            </Lc>
          )}
        </Appear>
      </PullScroll>
      <AssistantFab />
    </LightScreen>
  );
}

/** Строка документа: точка статуса и статус (+ «от помощника»), получатель; справа сумма. */
function DocRow({ r, last, onDraft }: { r: ShellDocRow; last: boolean; onDraft: (r: ShellDocRow) => void }) {
  const st = statusOf(r);
  const open = () => (r.id ? router.push({ pathname: '/doc/[id]', params: { id: String(r.id) } }) : onDraft(r));
  const money = formatMoneyParts(-r.amountKopecks);
  return (
    <Tap onPress={open} label={`${r.payeeName}, ${formatMoney(r.amountKopecks)}, ${st.text}`} scale={0.98}>
      <View style={{ minHeight: 72, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: L.line }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: st.dot, shadowColor: st.dot, shadowOpacity: 0.7, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } }} />
            <Tx size={12} w={500} c={L.sec} lines={1} style={{ flexShrink: 1 }}>
              {st.text}
            </Tx>
            {r.createdByAgent ? (
              <View style={{ height: 18, paddingHorizontal: 7, borderRadius: 9, backgroundColor: 'rgba(14,76,82,.08)', justifyContent: 'center' }}>
                <Tx size={11} w={500} c="#0E6B60">
                  от помощника
                </Tx>
              </View>
            ) : null}
          </View>
          <Tx size={16} w={500} c={L.text} lines={1} style={{ marginTop: 4 }}>
            {r.payeeName}
          </Tx>
        </View>
        <Tx size={17} w={600} ls={-0.01} c={L.text}>
          {money.sign}
          {money.whole}
          <Tx size={17} w={600} c={L.ter}>
            {money.frac}
          </Tx>
        </Tx>
        <Ico d={P.next} size={14} c={L.cap} sw={2} />
      </View>
    </Tap>
  );
}
