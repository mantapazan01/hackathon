/**
 * Банк · Главная с помощником (итоговый макет Shell).
 * Тёмная бирюзовая шапка: «ИП … ⌄» (смена клиента), настройки, уведомления; «Всего на счетах», «Хватит до … · N дней»
 * (прогноз той же формулы, shell/home → outlook), карточки счетов, быстрые действия.
 * Ниже — бирюзовая строка помощника («Помощник заметил N замечаний»), белая карточка «Операции · На подпись: N»,
 * тёмное меню. Содержимое прокручивается вместе с шапкой.
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { formatAccountTail, formatDayMonth, formatMoney, plural, type ShellDocRow, type ShellHome } from '@app/shared';
import { afterChatOpen, blockOf, lastBriefTurn, openChat, useAskFin, useFreshChat } from '../../src/dk/assistant';
import { Appear, C, Gl, Ico, Skel, Tap, Tx, shortName, useFrame } from '../../src/dk/kit';
import { Avatar, L, Lc, LightScreen, TEAL, Tag, TealBar, TealFill } from '../../src/dk/light';
import { PullScroll, PullSeam } from '../../src/dk/pull';
import { TotalTicker } from '../../src/dk/ticker';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

const I = {
  gear: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M12 3v2.5', 'M12 18.5V21', 'M3 12h2.5', 'M18.5 12H21', 'M5.6 5.6l1.8 1.8', 'M16.6 16.6l1.8 1.8', 'M5.6 18.4l1.8-1.8', 'M16.6 7.4l1.8-1.8'],
  bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
  pay: ['M4 12h13', 'M12 6l6 6-6 6', 'M20 5v14'],
  req: ['M7.5 3.5h9A2.5 2.5 0 0 1 19 6v12a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5z', 'M9 9h6', 'M9 13h6', 'M9 17h3'],
  stmt: ['M4 19h16', 'M6 15l4-4 3.5 3L19 7'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
};

// высота тёмной шапки: строка клиента, приветствие, сумма, «Хватит до», счета, действия
const HERO_H = 460;

/** «Добрый вечер, Дмитрий» — по времени на телефоне; имя — из ФИО ИП (второе слово после «ИП»). */
function greeting(clientName: string): string {
  const h = new Date().getHours();
  const part = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : h < 23 ? 'Добрый вечер' : 'Доброй ночи';
  const words = clientName.replace(/^ИП\s+/, '').split(/\s+/);
  const first = /^ИП\s/.test(clientName) && words.length >= 2 ? words[1] : '';
  return first ? `${part}, ${first}` : part;
}

/** Сводки, замечания которых уже открыты: точка на знаке гаснет до новой сводки. */
const remarksSeen = new Set<string>();
/** Сессии, для которых сводка уже запрошена в этом запуске приложения. */
const briefAsked = new Set<string>();

export default function Shell() {
  const { session, logout, chat, startBrief, send, setThread } = useSession();
  // сводка при входе (tz/03 4.12): замечания по данным — строкой в виджете Фина и точкой на знаке (O-5, O-10)
  const briefT = lastBriefTurn(chat);
  const briefB = blockOf(briefT, 'brief');
  // свежая сводка — один раз за запуск приложения на сессию (старая в истории могла быть без замечаний)
  useEffect(() => {
    if (!session || briefAsked.has(session.sessionId)) return;
    const t = setTimeout(() => {
      briefAsked.add(session.sessionId);
      void startBrief();
    }, 1200);
    return () => clearTimeout(t);
  }, [session, startBrief]);
  const nRemarks = briefB ? briefB.remarks.length + (briefB.moreRemarks ?? 0) : 0;
  const [seen, setSeen] = useState(() => !!briefT && remarksSeen.has(briefT.turnId));
  const showRemarks = nRemarks > 0 && !seen;
  const askFin = useAskFin();
  const freshChat = useFreshChat();
  const { dy } = useFrame();
  const [home, setHome] = useState<ShellHome | null>(null);
  const load = useCallback(() => (session ? api.home(session.sessionId).then(setHome) : Promise.resolve()), [session]);
  // каждый вход на главную — заново мягкий каскад (сумма, счета, действия, Фин, операции); данные обновляются тихо
  // на главной ли пользователь: отсчёт остатка играет только у него на глазах
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      load().catch(() => undefined);
      return () => setFocused(false);
    }, [load]),
  );
  // банк сменил статус документа (платёж исполнен) — тихо обновить остаток; на главной сумма сразу отсчитается
  const docSig = Object.entries(chat.docs)
    .map(([id, d]) => `${id}:${d.statusId}`)
    .join(',');
  useEffect(() => {
    if (docSig) load().catch(() => undefined);
  }, [docSig, load]);
  if (!session) return <LightScreen />;
  const ol = home?.outlook ?? null;
  const name = shortName(session.clientName, true);
  const letter = (name.replace(/^ИП\s+/, '')[0] ?? 'И').toUpperCase();
  const actions: Array<{ label: string; icon: string[]; go: () => void }> = [
    { label: 'Платёж', icon: I.pay, go: () => router.push('/pay') },
    { label: 'Реквизиты', icon: I.req, go: () => router.push({ pathname: '/notice', params: { kind: 'requisites' } }) },
    // выписка — документ Фина по платежам за месяц (PDF в чате), а не список документов
    { label: 'Выписка', icon: I.stmt, go: () => askFin('Выписка за месяц', { source: 'quick_action', payload: { intent: 'DOC_BUILD', docKind: 'expenses' } }) },
    { label: 'Ещё', icon: I.more, go: () => toast() },
  ];

  return (
    <LightScreen>
      {/* потянуть вниз — обновить остаток, прогноз и операции; из-под шапки выкатывается Фин */}
      <PullScroll onRefresh={load} tint={TEAL[0]} contentContainerStyle={{ paddingBottom: 120 }}>
        {/* тёмная шапка — часть ленты: уезжает вверх вместе с содержимым */}
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: HERO_H + dy, borderBottomLeftRadius: 34, borderBottomRightRadius: 34, shadowColor: '#06282C', shadowOpacity: 0.3, shadowRadius: 22, shadowOffset: { width: 0, height: 20 } }}>
          {/* продолжение шапки вверх — часть самой шапки: у неё нет верхнего края, и тень не рисует стык при оттягивании */}
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: -800, height: 801, backgroundColor: TEAL[0] }} />
          <TealFill radius={[0, 0, 34, 34]} live />
          <PullSeam tint={TEAL[0]} />
        </View>
        {/* строка клиента — вне каскада появления и без «сжатия» при касании: имя не съезжает ни при входе, ни при свайпе */}
        <View style={{ paddingHorizontal: 20, paddingTop: 56 + dy }}>
          <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Tap onPress={() => void logout().then(() => router.replace('/client-select'))} label="Сменить клиента" scale={1} style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,.16)', alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,.6)' }}>
                  <Tx size={15} w={600} c="#fff">
                    {letter}
                  </Tx>
                </View>
                <Tx size={15} w={600} ls={0.03} c="#fff" lines={1}>
                  {name.toUpperCase()}
                </Tx>
                <Ico d={['M6 9l6 6 6-6']} size={16} c="rgba(255,255,255,.7)" sw={2} />
              </View>
            </Tap>
            <Tap onPress={() => router.push({ pathname: '/notice', params: { kind: 'settings' } })} label="Настройки" scale={0.92}>
              <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={I.gear} size={20} c="#fff" sw={1.7} />
              </Gl>
            </Tap>
            <Tap onPress={() => router.push({ pathname: '/notice', params: { kind: 'notifications' } })} label="Уведомления" scale={0.92}>
              <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={I.bell} size={20} c="#fff" sw={1.7} />
              </Gl>
            </Tap>
          </View>
        </View>
        {/* тёмная шапка стоит на месте; белое (виджет Фина, операции) наплывает плавно */}
        <View style={{ paddingHorizontal: 20 }}>
          {/* сумма и всё, что к ней относится (подпись, «Хватит до», счета) — по центру */}
          <View style={{ marginTop: 14, alignItems: 'center' }}>
            <Tx size={16} w={500} c="#86F3D8" center style={{ marginBottom: 8 }}>
              {greeting(session.clientName)}
            </Tx>
            {home ? (
              // сумма — тема «остаток»: Фин разбирает «Какой остаток на счёте?»; после платежа — отсчёт к новому остатку
              <TotalTicker sid={session.sessionId} kopecks={home.totalKopecks} focused={focused} onPress={() => askFin('Какой остаток на счёте?', { source: 'quick_action', payload: { intent: 'BALANCE' } })} />
            ) : (
              <>
                <Tx size={14} c="rgba(255,255,255,.66)" center>
                  Всего на счетах, BYN
                </Tx>
                <View style={{ marginTop: 4, height: 56, justifyContent: 'center', alignSelf: 'stretch', alignItems: 'center' }}>
                  <Skel w={240} h={46} />
                </View>
              </>
            )}
            <View style={{ marginTop: 8, height: 19 }}>
              {ol?.runwayDate ? (
                // «Хватит до…» — тема «прогноз»: та же подсказка, что в чате (намерение FORECAST)
                <Tap onPress={() => askFin('Хватит ли денег?', { source: 'quick_action', payload: { intent: 'FORECAST' } })} label="Спросить Фина: хватит ли денег" scale={0.96} hitSlop={8}>
                  <Tx size={15} w={500} c={C.mint} center>
                    Хватит до {formatDayMonth(ol.runwayDate)}
                    <Tx size={15} c="rgba(255,255,255,.6)">
                      {' '}
                      · {ol.runwayDays} {plural(ol.runwayDays ?? 0, 'день', 'дня', 'дней')}
                    </Tx>
                  </Tx>
                </Tap>
              ) : null}
            </View>
          </View>
          <View style={{ marginTop: 18, flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
            {(home?.accounts ?? [null, null]).slice(0, 2).map((a, i) =>
              a ? (
                <Tap key={a.accountNumber} onPress={() => router.push({ pathname: '/notice', params: { kind: 'requisites', account: a.accountNumber } })} label={`Счёт ${formatAccountTail(a.accountNumber)}: реквизиты`} scale={0.97} style={{ flex: 1 }}>
                  <Gl r={20} style={{ height: 62, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                    <Tx size={12} c="rgba(255,255,255,.62)" center>
                      Счёт {formatAccountTail(a.accountNumber)}
                    </Tx>
                    <Tx size={17} w={500} ls={-0.01} c="#fff" lines={1} center>
                      {a.balanceKopecks !== null ? formatMoney(a.balanceKopecks, { currency: false }) : (a.balanceError ?? '—')}
                    </Tx>
                  </Gl>
                </Tap>
              ) : (
                <Skel key={i} w="48%" h={62} r={20} />
              ),
            )}
          </View>
          <View style={{ marginTop: 18, flexDirection: 'row' }}>
            {actions.map((a) => (
              <Tap key={a.label} onPress={a.go} label={a.label} scale={0.92} style={{ flex: 1, alignItems: 'center', gap: 7 }}>
                <Gl r={28} style={{ width: 56, height: 56, alignItems: 'center', justifyContent: 'center' }}>
                  <Ico d={a.icon} size={21} c="#fff" sw={1.8} />
                </Gl>
                <Tx size={12} w={500} c="rgba(255,255,255,.86)">
                  {a.label}
                </Tx>
              </Tap>
            ))}
          </View>
          {/* виджет Фина — ниже края тёмной шапки; проявляется на месте (без сдвига): в него садится Фин из угла */}
          <Appear dy={0} from={1}>
          <View style={{ marginTop: 52 }}>
            <TealBar
              title="Спросите или поручите"
              sub={showRemarks ? `${nRemarks} ${plural(nRemarks, 'замечание', 'замечания', 'замечаний')} по вашим данным` : 'Фин на связи'}
              dot={showRemarks}
              onPress={
                showRemarks
                  ? () => {
                      if (briefT) remarksSeen.add(briefT.turnId);
                      setSeen(true);
                      // сначала чат раскрывается и шарик Фина садится в приветствие, потом — запрос замечаний:
                      // иначе ответ приходит посреди полёта, приветствие исчезает, и шарику некуда сесть
                      setThread('pending');
                      openChat();
                      afterChatOpen(() => void send('Подробнее о замечаниях', { source: 'chip', payload: { intent: 'BRIEF' } }).then((id) => setThread(id)));
                    }
                  : freshChat
              }
              halo
              launch
              dock="home"
            />
          </View>
          </Appear>
          {/* карточка операций всплывает снизу, строки — следом */}
          <Appear base={140}>
          <Lc style={{ marginTop: 12, paddingHorizontal: 16, paddingBottom: 6 }}>
            <View style={{ height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Tx size={17} w={600} ls={-0.01} c={L.text}>
                Операции
              </Tx>
              <Tap onPress={() => router.navigate({ pathname: '/bank/docs', params: { filter: 'pending' } })} label="На подпись" scale={0.95} hitSlop={10}>
                <Tx size={14} c={L.sec}>
                  На подпись: {home?.toSign ?? 0}
                </Tx>
              </Tap>
            </View>
            {/* операции поднимаются по одной; пришли после скелета — тоже плавно */}
            <Appear base={home ? 220 : 0} step={60} dy={12}>
              {(home?.recent ?? []).map((r, i, arr) => (
                <OpRow key={`r${r.id ?? r.draftId ?? i}`} r={r} last={i === arr.length - 1} avatar={false} />
              ))}
              {!home ? [0, 1, 2].map((i) => <Skel key={`s${i}`} w="100%" h={44} r={12} style={{ marginBottom: 14, backgroundColor: 'rgba(22,24,26,.06)' }} />) : null}
            </Appear>
          </Lc>
          </Appear>
        </View>
      </PullScroll>
    </LightScreen>
  );
}

/**
 * Строка операции 64 на светлой карточке: буква-аватар, получатель, дата (и метка статуса), сумма.
 * На главной — без аватара (avatar={false}): только имя, дата и сумма.
 */
export function OpRow({ r, last, tag, avatar = true }: { r: ShellDocRow; last?: boolean; tag?: boolean; avatar?: boolean }) {
  const { session } = useSession();
  const open = () => {
    if (r.id) router.push({ pathname: '/doc/[id]', params: { id: String(r.id) } });
    else if (r.draftId && session) void api.reopen(session.sessionId, r.draftId).then(() => openChat());
  };
  const st = r.local ? 'на подпись' : r.statusName.toLowerCase().replace('принят банком', 'принят').replace('готов к подписанию', 'на подпись');
  const kind = r.local || /подпис|чернов/.test(st) ? 'warn' : /принят/.test(st) ? 'accent' : /отклон/.test(st) ? 'bad' : 'muted';
  return (
    <Tap onPress={open} label={r.payeeName} scale={0.98}>
      <View style={{ height: 64, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: L.line }}>
        {avatar ? <Avatar name={r.payeeName} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Tx size={16} w={500} c={L.text} lines={1}>
            {r.payeeName}
          </Tx>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
            <Tx size={13} c={L.sec}>
              {formatDayMonth(r.date)}
            </Tx>
            {tag ? <Tag text={st} kind={kind} /> : null}
          </View>
        </View>
        <Tx size={16} w={600} c={L.text}>
          {formatMoney(-r.amountKopecks, { currency: false })}
        </Tx>
      </View>
    </Tap>
  );
}
