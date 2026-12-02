/**
 * Банк · Документы (итоговый макет Docs) и Состояние · Пусто (DocsEmpty), светлая тема.
 * «ИП … ⌄» и фильтр; «Документы», «N платежей в ноябре · сумма»; фильтры (тёмный — выбранный);
 * белая карточка со строками: буква, получатель, дата и метка статуса, сумма. Черновики помощника — «на подпись»,
 * открываются заново (карточка проверки). Пусто — значок, «Здесь пока ничего нет», «Показать все».
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { formatMoney, formatMonthPrep, plural, type ShellDocRow } from '@app/shared';
import { OpRow } from './index';
import { Ico, Skel, Stagger, Tap, Tx, shortName, useFrame } from '../../src/dk/kit';
import { PullScroll } from '../../src/dk/pull';
import { AssistantFab, DarkButton, L, Lc, LightRound, LightScreen } from '../../src/dk/light';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

const FILTERS: Array<[string, string, string]> = [
  ['all', 'Все', 'Документов пока нет'],
  ['pending', 'На подпись', 'Документов на подпись нет'],
  ['accepted', 'Принятые', 'Принятых документов нет'],
  ['executed', 'Исполненные', 'Исполненных документов не было'],
  ['rejected', 'Отклонённые', 'Отклонённых документов не было'],
];
const FILTER_ICON = ['M4 7h16', 'M7 12h10', 'M10 17h4'];
const DOC_ICON = ['M7.5 3.5h9A2.5 2.5 0 0 1 19 6v12a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5z', 'M9 9h6', 'M9 13h6', 'M9 17h3'];

export default function Docs() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const { session, logout } = useSession();
  const { dy } = useFrame();
  const [filter, setFilter] = useState(params.filter ?? 'all');
  const [rows, setRows] = useState<ShellDocRow[] | null>(null);
  const [all, setAll] = useState<ShellDocRow[] | null>(null);
  useEffect(() => {
    if (params.filter) setFilter(params.filter);
  }, [params.filter]);
  // оба списка: выбранный фильтр и «все» (для строки «N платежей в ноябре»); при потягивании — без мигания скелетом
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
  // каждый вход в раздел — заново мягкий каскад; данные при повторном входе обновляются тихо (без скелета)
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
  // «N платежей в ноябре · сумма» — платежи банка в месяце расчётной даты
  const month = useMemo(() => {
    if (!session || !all) return null;
    const m = session.calcDate.slice(0, 7);
    const inMonth = all.filter((r) => !r.local && r.date.slice(0, 7) === m);
    return { n: inMonth.length, sum: inMonth.reduce((a, r) => a + r.amountKopecks, 0) };
  }, [all, session]);
  if (!session) return <LightScreen />;
  const empty = rows && !rows.length;
  const f = FILTERS.find((x) => x[0] === filter) ?? FILTERS[0];

  return (
    <LightScreen>
      <View style={{ position: 'absolute', left: 20, right: 20, top: 56 + dy, height: 44, flexDirection: 'row', alignItems: 'center', gap: 10, zIndex: 5 }}>
        {/* та же строка клиента, что на главной (аватар 38 + имя), в той же точке: при переходе между разделами имя не прыгает */}
        <Tap onPress={() => void logout().then(() => router.replace('/client-select'))} label="Сменить клиента" scale={1} style={{ flex: 1 }}>
          <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(11,74,79,.08)', alignItems: 'center', justifyContent: 'center' }}>
              <Tx size={15} w={600} c={L.text}>
                {(shortName(session.clientName, true).replace(/^ИП\s+/, '')[0] ?? 'И').toUpperCase()}
              </Tx>
            </View>
            <Tx size={15} w={600} ls={0.03} c={L.text} lines={1}>
              {shortName(session.clientName, true).toUpperCase()}
            </Tx>
            <Ico d={['M6 9l6 6 6-6']} size={16} c={L.sec} sw={2} />
          </View>
        </Tap>
        <LightRound icon={FILTER_ICON} label="Фильтр" onPress={() => toast()} />
      </View>
      <PullScroll onRefresh={() => load(true)} tint={null} gap={[100, 110]} contentContainerStyle={{ paddingTop: 110 + dy, paddingBottom: 150 }}>
        <Stagger step={90}>
          <View style={{ paddingHorizontal: 20 }}>
            <Tx size={34} w={600} ls={-0.035} lh={1.05} c={L.text}>
              Документы
            </Tx>
            <Tx size={15} c={L.sec} style={{ marginTop: 6 }}>
              {month ? `${month.n} ${plural(month.n, 'платёж', 'платежа', 'платежей')} в ${formatMonthPrep(session.calcDate)} · ${formatMoney(month.sum)}` : ' '}
            </Tx>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 16, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
            {FILTERS.map(([k, l]) => {
              const on = k === filter;
              return (
                <Tap key={k} onPress={() => setFilter(k)} label={l} scale={0.95}>
                  {on ? (
                    <View style={{ height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: L.dark, justifyContent: 'center' }}>
                      <Tx size={14} w={500} c="#fff">
                        {l}
                      </Tx>
                    </View>
                  ) : (
                    <Lc r={19} style={{ height: 38, paddingHorizontal: 16, justifyContent: 'center' }}>
                      <Tx size={14} w={500} c={L.text}>
                        {l}
                      </Tx>
                    </Lc>
                  )}
                </Tap>
              );
            })}
          </ScrollView>
          {empty ? (
            <View style={{ alignItems: 'center', paddingHorizontal: 20, marginTop: 110 }}>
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
          ) : (
            <Lc style={{ marginHorizontal: 20, marginTop: 12, paddingHorizontal: 16, paddingBottom: 4 }}>
              {/* строки поднимаются одна за другой; пришли после скелета — тоже плавно */}
              <Stagger base={rows ? 120 : 0} step={55}>
                {rows
                  ? rows.map((r, i) => <OpRow key={`r${r.id ?? r.draftId ?? i}`} r={r} tag last={i === rows.length - 1} />)
                  : [0, 1, 2, 3, 4].map((i) => <Skel key={`s${i}`} w="100%" h={44} r={12} style={{ marginVertical: 10, backgroundColor: 'rgba(22,24,26,.06)' }} />)}
              </Stagger>
            </Lc>
          )}
        </Stagger>
      </PullScroll>
      <AssistantFab />
    </LightScreen>
  );
}
