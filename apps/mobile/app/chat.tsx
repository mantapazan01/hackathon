/**
 * Помощник · Чат (S-07, tz/04): лист поверх текущего экрана, закрывается «×» и смахиванием вниз за шапку (O-4).
 * Сверху вниз: шапка «Помощник» + режим («Модель» / «Упрощённый режим»); плашка «Нет связи со стендом»;
 * закреплённая плашка открытого черновика с обратным отсчётом; лента; поле ввода.
 * Лента — ходы: вопрос справа и под ним «Что я понял» (tz/03, 7.9); шаги хода — живые, после ответа
 * сворачиваются в «N шагов»; ответ помощника — слева со знаком помощника: текст (числа-факты подчёркнуты пунктиром
 * и открывают паспорт решения), блоки в карточках (список, проверки по группам, пояснение), действия отдельными
 * строками-карточками с текущим состоянием (черновик → подписан, путь платежа → статус банка); подсказки
 * следующего шага — только под последним ответом, «Почему?» последней. Тексты помощника — как прислал шлюз (TXT-*).
 */
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Animated, Easing, Keyboard, PanResponder, Platform, ScrollView, View } from 'react-native';
import { TXT, formatAccountTail, formatCountdown, formatMoney, paginate, plural, segmentsToText, type Block, type BlockOf, type CheckItem, type Chip, type ConfirmationCard, type TextLine } from '@app/shared';
import { briefTurn, chatOpened, clientChip, fresh, isAutoBrief, isWhy } from '../src/dk/assistant';
import { Expand, MoreToggle, SlideDown, useReducedMotion } from '../src/dk/motion';
import { clearLaunch, noteOverlayClosed, peekLaunch, type LaunchOrigin, type Rect } from '../src/dk/launch';
import { Morph, resetMorph, useMorph } from '../src/dk/morph';
import { Bubble, C, Chips, Composer, Flow, Gl, Ico, P, Pill, Rise, Screen, Tap, Tx, useFrame } from '../src/dk/kit';
import { api } from '../src/net/gateway';
import { allBlocks, allChips, type Turn } from '../src/state/chat';
import { useSession } from '../src/state/session';
import { ICONS } from '../src/theme/icons';
import { Fin, type FinMood } from '../src/dk/fin';
import type { ChatState } from '../src/state/chat';
import { toast } from '../src/ui/toast';
import { DocPage } from '../src/dk/docpage';
import { sharePdf } from '../src/dk/docpdf';

const NATIVE = Platform.OS !== 'web';

/**
 * Высота открытой клавиатуры. Поле ввода поднимается над ней сдвигом (Composer), а лента под полем
 * не укорачивается — поэтому снизу ленты добавляем столько же места, и последние строки (подсказки,
 * ответ) остаются над полем, а не под ним.
 */
function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const ios = Platform.OS === 'ios';
    const a = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setH(e.endCoordinates.height));
    const b = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setH(0));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  return h;
}

/** Тикает раз в секунду, пока нужен обратный отсчёт. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

// флаг, который держится дольше ms: «Нет связи» не мигает, пока поток подключается при открытии
function useLate(flag: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!flag) return setLate(false);
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return late;
}

type Suggest = { label: string; payload: Record<string, unknown> | null };
const suggestCache = new Map<string, Suggest[]>();

const shortPayee = (name: string) => name.replace(/^(ООО|ОАО|ЗАО|ЧУП|УП|ИП)\s+/, '').replace(/[«»"]/g, '');

export default function ChatScreen() {
  const { session, chat, send, connected, thread, setThread } = useSession();
  const scroll = useRef<{ scrollToEnd(o?: { animated?: boolean }): void } | null>(null);
  // подсказки помним между открытиями чата: при повторном открытии они на месте сразу, без запоздалого появления
  const [suggest, setSuggest] = useState<Suggest[]>(() => (session ? (suggestCache.get(session.sessionId) ?? []) : []));
  const drag = useRef(new Animated.Value(0)).current;
  const { dy, bottom } = useFrame();
  const kbH = useKeyboardHeight();
  // на столько же Composer поднимается над клавиатурой (src/dk/kit.tsx, useKeyboardLift)
  const kbPad = Math.max(0, kbH - (bottom - 8));
  // открыли из шарика Фина на виджете — чат раскрывается из него кругом (src/dk/launch.ts), иначе мягко въезжает снизу
  const { from: openedFrom } = useLocalSearchParams<{ from?: string }>();
  const [origin] = useState(() => (openedFrom === 'fin' ? peekLaunch() : null));
  useEffect(() => clearLaunch(), []);
  const reduce = useReducedMotion();
  const enter = useRef(new Animated.Value(origin ? 1 : 0)).current;
  useEffect(() => {
    if (!origin) Animated.spring(enter, { toValue: 1, damping: 22, stiffness: 170, mass: 1, useNativeDriver: NATIVE }).start();
  }, [enter, origin]);
  // из виджета: чат вырастает из плашки, Фин перелетает к приветствию (src/dk/morph.tsx)
  const root = useRef<ComponentRef<typeof View>>(null);
  const finRef = useRef<ComponentRef<typeof View>>(null);
  const [box, setBox] = useState<Rect | null>(null);
  const [fin, setFin] = useState<Rect | null>(null);
  const [finTimeout, setFinTimeout] = useState(false);
  const [flying, setFlying] = useState(!!origin);
  const morph = useMorph();
  // раскрытие общее на приложение: каждый чат начинает с нуля и, уходя, возвращает банк на место
  useState(() => morph.reset());
  useEffect(() => () => resetMorph(), []);
  const started = useRef(false);
  // шарик сел (или чат открыт без полёта) — отложенный запрос можно отправлять
  useEffect(() => {
    if (!flying) chatOpened();
  }, [flying]);
  useEffect(() => {
    if (!origin) return;
    const t = setTimeout(() => setFinTimeout(true), 120); // приветствие не замерилось — шарик просто растает
    return () => clearTimeout(t);
  }, [origin]);
  // приветствие (куда садится шарик) есть только в пустой ленте; есть ли оно — знаем с первого кадра
  const expectFin = useRef<boolean | null>(null);
  useEffect(() => {
    if (!origin || !box || (!fin && expectFin.current !== false && !finTimeout) || started.current) return;
    started.current = true;
    if (reduce) {
      morph.jump(1);
      setFlying(false);
      return;
    }
    if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    morph.open(() => setFlying(false));
  }, [origin, box, fin, finTimeout, reduce, morph]);

  useEffect(() => {
    if (session)
      api
        .suggestions(session.sessionId)
        .then((s) => {
          suggestCache.set(session.sessionId, s);
          setSuggest(s);
        })
        .catch(() => undefined);
  }, [session]);
  // к последнему сообщению: при открытии (после раскладки ленты) и при каждом новом ходе
  useEffect(() => {
    const t1 = setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 60);
    const t2 = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [chat.turns.length]);

  const close = () => {
    noteOverlayClosed(); // раздел под чатом не проигрывает появление заново
    if (router.canGoBack()) router.back();
    else router.replace('/bank');
  };
  // «×»: чат, открытый из виджета, собирается обратно в него
  const closing = useRef(false);
  const closeToOrigin = () => {
    if (!origin || reduce || !box) return close();
    if (closing.current) return;
    closing.current = true;
    setFlying(true);
    if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
    morph.close(close);
  };
  const closeRef = useRef(closeToOrigin);
  closeRef.current = closeToOrigin;
  // смахивание вниз: открытый из виджета чат тянется за пальцем и, отпущенный, собирается обратно в виджет
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => (origin ? morph.drag(g.dy * 0.85) : drag.setValue(Math.max(0, g.dy))),
      onPanResponderRelease: (_e, g) => {
        const away = g.dy > 120 || g.vy > 0.9;
        if (origin) return away ? closeRef.current() : morph.settle();
        if (away) Animated.timing(drag, { toValue: 900, duration: 220, useNativeDriver: NATIVE }).start(close);
        else Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 240, useNativeDriver: NATIVE }).start();
      },
      onPanResponderTerminate: () => (origin ? morph.settle() : Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 240, useNativeDriver: NATIVE }).start()),
    }),
  ).current;

  const brief = briefTurn(chat);
  const allTurns = useMemo(() => chat.turns.filter((t) => t !== brief && !isAutoBrief(t) && (t.userText || t.messages.length || t.status === 'running')), [chat.turns, brief]);
  // тема: лента начинается с вопроса темы; пока ход не пришёл ('pending' или id ещё не в ленте) — ничего старого
  const after = thread?.startsWith('after:') ? thread.slice(6) : null;
  const from = !thread
    ? 0
    : after !== null
      ? allTurns.findIndex((t) => t.turnId === after) + 1
      : (() => {
          const i = thread === 'pending' ? -1 : allTurns.findIndex((t) => t.turnId === thread);
          return i >= 0 ? i : allTurns.length;
        })();
  const turns = allTurns.slice(from);
  const hidden = from;
  const waiting = !!thread && after === null && !turns.length;
  // открыли из виджета с отложенным запросом (замечания): Фин садится наверху и остаётся там,
  // а ответ появляется под ним — без подмены приветствия ходом
  const keepFin = useRef(thread === 'pending' && !!origin).current;
  const last = turns[turns.length - 1];
  if (expectFin.current === null) expectFin.current = waiting || !turns.length;
  const model = chat.health?.llm === 'ok';
  const known = !!chat.health; // пока стенд не прислал состояние — режим не показываем
  const offline = useLate(!connected, 2500);
  const openCard = Object.values(chat.cards)
    .filter((c) => c.state === 'open' && Date.parse(c.expiresAt) > Date.now())
    .sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt))[0];
  // экран целиком не тикает раз в секунду (иначе вся лента перерисовывалась каждую секунду, пока открыт черновик —
  // отсюда подтормаживания): отсчёт тикает сам в своих маленьких частях, а экран обновляется, когда срок черновика вышел
  const [, expired] = useState(0);
  const nextExpiry = Math.min(...Object.values(chat.cards).filter((c) => c.state === 'open').map((c) => Date.parse(c.expiresAt)).filter((t) => t > Date.now()), Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const t = setTimeout(() => expired((n) => n + 1), Math.min(2147483000, nextExpiry - Date.now() + 50));
    return () => clearTimeout(t);
  }, [nextExpiry]);
  const onChipNow = (c: Chip, t: Turn) => (isWhy(c) ? router.push({ pathname: '/passport/[turnId]', params: { turnId: t.turnId } }) : clientChip(c, t) ? undefined : void send(c.label, { source: 'chip', payload: c.payload }));
  // стабильная ссылка для ходов: ход перерисовывается, только когда меняется он сам
  const chipRef = useRef(onChipNow);
  chipRef.current = onChipNow;
  const onChip = useCallback((c: Chip, t: Turn) => chipRef.current(c, t), []);
  if (!session) return null;
  const [modelTitle, modelText] = TXT['TXT-MODEL-DOWN'].split(': ');
  const suggestions = suggest.filter((s) => s.payload).map((s) => ({ label: s.label, onPress: () => void send(s.label, { source: 'chip', payload: s.payload! }) }));

  // место Фина над приветствием — туда прилетает шарик с виджета
  const onFin = origin ? () => !fin && finRef.current?.measureInWindow((x, y, w, h) => w > 0 && setFin({ x, y, w, h })) : undefined;
  const body = origin ? null : { opacity: enter, transform: [{ translateY: Animated.add(drag, enter.interpolate({ inputRange: [0, 1], outputRange: [48, 0] })) }] };

  return (
    // отдельный экран чата на весь экран (O-4): раскрывается из шарика Фина (или выезжает снизу), закрывается «×» или смахиванием вниз
    <View ref={root} style={{ flex: 1 }} onLayout={() => origin && !box && root.current?.measureInWindow((x, y, w, h) => setBox({ x, y, w, h }))}>
      <Shell origin={origin} box={box} fin={fin} flying={flying}>
      <Animated.View style={[{ flex: 1 }, body]}>
        <Screen>
          <View style={{ flex: 1, paddingTop: 44 + dy, paddingHorizontal: 20, paddingBottom: bottom }}>
          {/* шапка листа: за неё лист тянется вниз */}
          <View {...pan.panHandlers} style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {/* сам Фин — над приветствием и у ответов; в шапке только подпись */}
            <Tx size={20} w={500} ls={-0.02} lines={1}>
              Фин{' '}
              <Tx size={20} c={C.sec} ls={-0.02}>
                помощник
              </Tx>
            </Tx>
            <View style={{ flex: 1 }} />
            <Tap onPress={closeToOrigin} label="Закрыть" scale={0.9}>
              <Gl r={20} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={P.close} size={18} sw={2} />
              </Gl>
            </Tap>
          </View>

          {offline ? (
            <Rise dy={6} style={{ marginTop: 12 }}>
              <Gl r={16} shadow={false} style={{ minHeight: 44, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Pulse color={C.coral} />
                <Tx size={15} w={500} style={{ flex: 1 }}>
                  Нет связи со стендом
                </Tx>
              </Gl>
            </Rise>
          ) : null}

          {/* плашка «ждёт подписи» выезжает сверху и раздвигает место под себя; подписали — уезжает обратно */}
          <SlideDown show={!!openCard} height={68}>
          {openCard ? (
            <Tap onPress={() => router.push({ pathname: '/review/[cardId]', params: { cardId: openCard.cardId } })} label={`Черновик ${openCard.payee.name}, ${formatMoney(openCard.amountKopecks)}, ждёт подписи, осталось ${formatCountdown(Date.parse(openCard.expiresAt) - Date.now())}`} scale={0.98}>
              <Gl r={18} style={{ marginTop: 12, height: 56, paddingLeft: 14, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(87,230,196,.16)', alignItems: 'center', justifyContent: 'center' }}>
                  <Ico d={ICONS.doc} size={16} c={C.mint} sw={1.9} />
                </View>
                <View style={{ flex: 1 }}>
                  <Tx size={15} w={500} lines={1}>
                    {shortPayee(openCard.payee.name)} · {formatMoney(openCard.amountKopecks, { currency: false })}
                  </Tx>
                  <Tx size={13} c={C.sec}>
                    ждёт подписи
                  </Tx>
                </View>
                <Countdown expiresAt={openCard.expiresAt} total={openCard.ttlMs} />
                <Ico d={P.next} size={16} c={C.ter} sw={2} />
              </Gl>
            </Tap>
          ) : null}
          </SlideDown>

          <ScrollView
            ref={scroll as never}
            style={{ flex: 1, marginHorizontal: -20 }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 18 + kbPad }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
          >
            {hidden ? (
              <Tap onPress={() => setThread(null)} label="Показать предыдущий разговор" scale={0.95} style={{ alignSelf: 'center', marginBottom: 18 }}>
                <Gl r={16} shadow={false} style={{ height: 32, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <Ico d={['M12 19V5', 'M6 11l6-6 6 6']} size={13} c={C.sec} sw={2} />
                  <Tx size={13} c={C.sec}>
                    Предыдущий разговор
                  </Tx>
                </Gl>
              </Tap>
            ) : null}
            {waiting || (keepFin && turns.length) ? (
              <Rise dy={origin ? 0 : 10} ms={360}>
                <Hello mood={waiting ? 'think' : 'idle'} finRef={finRef} hide={flying} onFin={onFin} />
              </Rise>
            ) : !turns.length ? (
              <Rise dy={origin ? 0 : 10} ms={420}>
                <Hello mood={known && !model ? 'calm' : 'idle'} finRef={finRef} hide={flying} onFin={onFin} />
                {known && !model ? (
                  <View>
                    <Tx size={26} w={500} ls={-0.03} lh={1.15}>
                      {modelTitle}
                    </Tx>
                    <Tx size={16} lh={1.36} c={C.sec} style={{ marginTop: 8 }}>
                      {modelText.charAt(0).toUpperCase() + modelText.slice(1).replace(/\.$/, '')}
                    </Tx>
                  </View>
                ) : (
                  // просто диалог: без сводки с остатком и замечаний
                  <Tx size={17} lh={1.4} c={C.sec}>
                    {TXT['TXT-HELP']}
                  </Tx>
                )}
                <ChipsWrap items={suggestions} />
              </Rise>
            ) : null}
            {turns.map((t) => (
              <TurnView key={t.turnId} turn={t} last={t === last} onChip={onChip} />
            ))}
          </ScrollView>
          <Composer big={false} onSend={(t, source) => void send(t, { source })} busy={last?.status === 'running'} onAttach={() => toast()} />
          </View>
        </Screen>
      </Animated.View>
      </Shell>
    </View>
  );
}

/** Открыли из виджета — чат внутри рамки, которая вырастает из него (src/dk/morph.tsx); иначе как есть. */
function Shell({ origin, box, fin, flying, children }: { origin: LaunchOrigin | null; box: Rect | null; fin: Rect | null; flying: boolean; children: ReactNode }) {
  if (!origin) return <>{children}</>;
  return (
    <Morph origin={origin} box={box} fin={fin} flying={flying}>
      {children}
    </Morph>
  );
}

// ---------------------------------------------------------------------------
// мелкие части

/** Пульсирующая точка (нет связи, помощник думает). */
function Pulse({ color = C.mint, size = 8 }: { color?: string; size?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }), Animated.timing(v, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE })]));
    a.start();
    return () => a.stop();
  }, [v]);
  return <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.15] }) }] }} />;
}

/** Обратный отсчёт карточки: «4:12» и полоса остатка времени (дублирует текст — tz/04, доступность). */
function Countdown({ expiresAt, total }: { expiresAt: string; total: number }) {
  const ms = Date.parse(expiresAt) - useNow(true);
  const low = ms < 60000;
  const part = Math.max(0, Math.min(1, ms / (total || 300000)));
  return (
    <View style={{ alignItems: 'flex-end', gap: 5 }}>
      <Tx size={15} w={500} c={low ? C.coral : C.text} style={{ fontVariant: ['tabular-nums'] }}>
        {formatCountdown(ms)}
      </Tx>
      <View style={{ width: 40, height: 3, borderRadius: 2, backgroundColor: C.fill, overflow: 'hidden' }}>
        <View style={{ width: `${part * 100}%`, height: 3, borderRadius: 2, backgroundColor: low ? C.coral : C.mint }} />
      </View>
    </View>
  );
}

/**
 * Настроение Фина по ходу: разбирает и проверяет — «думает»; платёж подписан или исполнен банком — «доволен».
 */
function turnMood(turn: Turn, chat: ChatState): FinMood {
  if (turn.status === 'running') return 'think';
  const card = turn.cardId ? chat.cards[turn.cardId] : null;
  if (card && (card.state === 'signed' || card.state === 'submitting')) return 'happy';
  const status = allBlocks(turn).find((b): b is BlockOf<'status_tracker'> => b.type === 'status_tracker');
  const doc = status?.docId ? chat.docs[status.docId] : null;
  if (doc && /исполн|принят/i.test(doc.statusName)) return 'happy';
  return 'idle';
}

/**
 * Большой Фин над пустым чатом: покачивается; на касание радуется. Открыли из виджета — пока шарик летит
 * сюда (hide), этот Фин скрыт и не качается, чтобы шарик сел точно на его место.
 */
function Hello({ mood, finRef, hide = false, onFin }: { mood: FinMood; finRef?: RefObject<ComponentRef<typeof View> | null>; hide?: boolean; onFin?: () => void }) {
  const [joy, setJoy] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  return (
    <View style={{ alignItems: 'flex-start', marginBottom: 22 }}>
      <Tap
        onPress={() => {
          setJoy(true);
          clearTimeout(t.current);
          t.current = setTimeout(() => setJoy(false), 1400);
        }}
        label="Фин"
        scale={0.88}
      >
        <View ref={finRef} onLayout={onFin} style={{ opacity: hide ? 0 : 1 }}>
          {/* платформа под Фином растекается, когда он сел на место, а не вспыхивает вместе с ним */}
          <Fin size={76} mood={joy ? 'happy' : mood} float={!hide} glow={!hide} />
        </View>
      </Tap>
    </View>
  );
}

/** Подсказки в несколько строк (пустой чат). */
/**
 * Подсказки в несколько строк (пустой чат): проявляются по одной мягким подъёмом — после текста приветствия,
 * а если пришли позже — с того момента, без рывка. Место под них занято заранее, текст выше не сдвигается.
 */
function ChipsWrap({ items }: { items: Array<{ label: string; onPress: () => void }> }) {
  const t0 = useRef(Date.now()).current;
  // приветствие появляется ~0,5 с; подсказки — после него, в каком бы порядке ни пришли
  const base = Math.max(0, 520 - (Date.now() - t0));
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 20, minHeight: 84 }}>
      {items.map((c, i) => (
        <Rise key={c.label} delay={base + i * 110} dy={10} ms={820} soft>
          <Tap onPress={c.onPress} label={c.label} scale={0.95}>
            <Gl r={19} shadow={false} style={{ minHeight: 38, paddingHorizontal: 15, paddingVertical: 9, justifyContent: 'center' }}>
              <Tx size={14} w={500}>
                {c.label}
              </Tx>
            </Gl>
          </Tap>
        </Rise>
      ))}
    </View>
  );
}

/** Карточка-подложка блока ответа. */
function Card({ children, style }: { children: ReactNode; style?: object }) {
  return (
    <Gl r={18} shadow={false} style={[{ marginTop: 12, paddingHorizontal: 14 }, style]}>
      {children}
    </Gl>
  );
}

const LABEL: Record<string, [string, string]> = {
  fact: ['Факт', C.mint],
  assumption: ['Допущение', C.amber],
  gap: ['Пробел', C.coral],
  reference: ['Справочно', C.ter],
};

/** Строка текста помощника: числа-факты подчёркнуты пунктиром и открывают паспорт решения на этом факте. */
function Line({ line, turnId, size = 16, w = 400, c = C.text, style, upto }: { line: TextLine; turnId: string; size?: number; w?: 400 | 500 | 600; c?: string; style?: object; upto?: number }) {
  const label = line.label ? LABEL[line.label] : null;
  if (upto !== undefined && upto < segmentsToText(line.segments).length + EDGE) return <TypingLine line={line} size={size} w={w} c={c} style={style} upto={upto} label={label} />;
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, style]}>
      {label ? (
        <View style={{ marginTop: size * 0.18, height: 18, paddingHorizontal: 7, borderRadius: 9, backgroundColor: C.fill, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: label[1] }} />
          <Tx size={11} w={500} c={C.sec}>
            {label[0]}
          </Tx>
        </View>
      ) : null}
      <Tx size={size} w={w} lh={1.38} c={c} style={{ flex: 1 }}>
        {line.segments.map((s, i) =>
          'factId' in s ? (
            <Tx
              key={i}
              size={size}
              w={w}
              lh={1.38}
              c={c}
              style={{ textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: C.ter }}
              onPress={() => router.push({ pathname: '/passport/[turnId]', params: { turnId, fact: s.factId } })}
              label={`${s.display}, открыть расчёт`}
            >
              {s.display}
            </Tx>
          ) : (
            <Tx key={i} size={size} w={w} lh={1.38} c={c}>
              {s.text}
            </Tx>
          ),
        )}
      </Tx>
    </View>
  );
}


// ---------------------------------------------------------------------------
// печать ответа и сворачивание длинного

/** Строки текста ответа; то, что уже есть в проверках, не повторяем. */
function answerLines(blocks: Block[]): TextLine[] {
  const check = blocks.find((b): b is BlockOf<'checklist'> => b.type === 'checklist');
  const checkTexts = new Set((check?.items ?? []).filter((i) => i.status !== 'ok').flatMap((i) => [i.text, `${i.title}: ${i.text}`]));
  return blocks
    .filter((b): b is BlockOf<'text'> => b.type === 'text')
    .flatMap((b) => b.lines)
    .filter((l) => !checkTexts.has(segmentsToText(l.segments)));
}

/** Сколько строк длинного ответа видно сразу; остальное — «Читать дальше». */
const FOLD_LINES = 3;
/** Ширина «мягкого края» печати, знаков: последние знаки проявляются постепенно. */
const EDGE = 7;
/** Ответы, которые уже напечатаны (повторно — сразу целиком). */
const typed = new Set<string>();

/**
 * Длительность печати ответа: решается один раз, когда пришёл текст. Печатается только свежий ответ
 * (вопрос задан только что) и только при первом показе; при «уменьшить движение» — без печати.
 */
function useTypeMs(turn: Turn, chars: number): number {
  const reduce = useReducedMotion();
  const ms = useRef<number | null>(null);
  if (ms.current === null && chars > 0) {
    const go = !reduce && fresh(turn) && !typed.has(turn.turnId);
    typed.add(turn.turnId);
    ms.current = go ? Math.round(Math.min(2600, Math.max(700, chars * 17))) : 0;
  }
  return ms.current ?? 0;
}

/** Печать строк: один общий счётчик знаков на все строки, плавное ускорение и замедление. */
function Typed({ lines, ms, render }: { lines: TextLine[]; ms: number; render: (l: TextLine, i: number, upto?: number) => ReactElement }) {
  const lens = lines.map((l) => segmentsToText(l.segments).length);
  const total = lens.reduce((a, b) => a + b, 0) + EDGE;
  const [k, setK] = useState(0);
  const totalRef = useRef(total);
  totalRef.current = total;
  useEffect(() => {
    let raf = 0;
    const t0 = Date.now() + 140; // короткая пауза: Фин «вдохнул» и начал
    const tick = () => {
      const p = Math.min(1, Math.max(0, (Date.now() - t0) / ms));
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // мягко в обе стороны
      setK(Math.floor(e * totalRef.current)); // целые знаки: кадр без новой буквы не перерисовывает строки
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ms]);
  let off = 0;
  return (
    <View>
      {lines.map((l, i) => {
        const upto = k - off;
        off += lens[i];
        return render(l, i, upto >= lens[i] + EDGE ? undefined : upto);
      })}
    </View>
  );
}

/** Цвет с прозрачностью: #RRGGBB или rgba(…, a) → rgba(…, a·k). */
function fade(c: string, k: number): string {
  if (c.startsWith('#')) {
    const n = parseInt(c.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${k})`;
  }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return c;
  const [r, g, b, a = '1'] = m[1].split(',').map((x) => x.trim());
  return `rgba(${r},${g},${b},${Number(a) * k})`;
}

/**
 * Строка в момент печати: напечатанное — обычным цветом, следующие EDGE знаков проявляются (мягкий край),
 * остальное уже занимает место, но прозрачно — строка не перестраивается и ничего не прыгает.
 */
function TypingLine({ line, size, w, c, style, upto, label }: { line: TextLine; size: number; w: 400 | 500 | 600; c: string; style?: object; upto: number; label: [string, string] | null }) {
  const text = segmentsToText(line.segments);
  const shown = Math.max(0, Math.floor(upto));
  const spans: ReactElement[] = [<Tx key="a" size={size} w={w} lh={1.38} c={c}>{text.slice(0, shown)}</Tx>];
  for (let j = 0; j < EDGE && shown + j < text.length; j++) {
    const a = Math.max(0, Math.min(1, (upto - shown - j + EDGE) / (EDGE + 1)));
    spans.push(<Tx key={`e${j}`} size={size} w={w} lh={1.38} c={fade(c, a * a)}>{text[shown + j]}</Tx>);
  }
  if (shown + EDGE < text.length) spans.push(<Tx key="z" size={size} w={w} lh={1.38} c="transparent">{text.slice(shown + EDGE)}</Tx>);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, style]}>
      {label ? (
        <View style={{ marginTop: size * 0.18, height: 18, paddingHorizontal: 7, borderRadius: 9, backgroundColor: C.fill, flexDirection: 'row', alignItems: 'center', gap: 5, opacity: upto > 0 ? 1 : 0 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: label[1] }} />
          <Tx size={11} w={500} c={C.sec}>
            {label[0]}
          </Tx>
        </View>
      ) : null}
      <Tx size={size} w={w} lh={1.38} c={c} style={{ flex: 1 }} label={text}>
        {spans}
      </Tx>
    </View>
  );
}

/**
 * Длинное — в свёрнутом виде: первые keep элементов видны, остальные раскрываются плавно по высоте
 * («Ещё N» / «Свернуть»). Если прятать пришлось бы один элемент — показываем всё.
 */
function Fold({ items, keep = 0, more }: { items: ReactElement[]; keep?: number; more: string }) {
  const [open, setOpen] = useState(false);
  if (items.length <= keep + 1) return <>{items}</>;
  return (
    <>
      {items.slice(0, keep)}
      <Expand open={open}>{items.slice(keep)}</Expand>
      <MoreToggle open={open} more={more} onPress={() => setOpen((o) => !o)} style={{ marginTop: keep ? 2 : 6 }} />
    </>
  );
}

// ---------------------------------------------------------------------------
// ход

const TurnView = memo(function TurnView({ turn, last, onChip: onChipT }: { turn: Turn; last: boolean; onChip: (c: Chip, t: Turn) => void }) {
  const onChip = (c: Chip) => onChipT(c, turn);
  const { chat } = useSession();
  const blocks = allBlocks(turn);
  const chips = last && turn.status !== 'running' ? allChips(turn) : [];
  const running = turn.status === 'running';
  // текст ответа «печатается» с мягким краем — только у свежего ответа и один раз
  const lines = answerLines(blocks);
  const head = lines.length > FOLD_LINES + 1 ? lines.slice(0, FOLD_LINES) : lines;
  const typeMs = useTypeMs(turn, head.reduce((a, l) => a + segmentsToText(l.segments).length, 0));
  return (
    <Rise dy={18} ms={720} soft style={{ marginBottom: 28 }}>
      {turn.userText ? (
        <View style={{ alignItems: 'flex-end' }}>
          <Bubble text={turn.userText} />
          {turn.parsed ? <Understood text={turn.parsed.summary} /> : null}
        </View>
      ) : null}
      <View style={{ marginTop: turn.userText ? 16 : 0, flexDirection: 'row', gap: 10 }}>
        <Fin size={28} mood={last ? turnMood(turn, chat) : 'idle'} still={!last} />
        <View style={{ flex: 1, minWidth: 0, paddingTop: 3 }}>
          <Steps turn={turn} />
          {running && !blocks.length ? null : <Answer turn={turn} blocks={blocks} lines={lines} head={head} typeMs={typeMs} />}
        </View>
      </View>
      {chips.length ? (
        // подсказки проявляются после ответа, а не вместе с ним
        <Rise delay={typeMs ? typeMs + 900 : 900} dy={10} ms={800} soft>
          <Chips style={{ marginTop: 14, marginLeft: 38 }} items={chips.map((c) => ({ label: c.label, onPress: () => onChip(c) }))} />
        </Rise>
      ) : null}
    </Rise>
  );
});

/** «Что я понял» под вопросом (tz/03, 7.9): намерение и параметры, кто разобрал и за сколько. */
function Understood({ text }: { text: string }) {
  return (
    <View style={{ marginTop: 6, maxWidth: 296, flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityLabel={`Что я понял: ${text}`}>
      <Ico d={ICONS.check} size={12} c={C.ter} sw={2.2} />
      <Tx size={12} c={C.ter} lines={2} style={{ flexShrink: 1 }}>
        {text}
      </Tx>
    </View>
  );
}

/** Шаги хода: пока идёт — живые строки; после ответа — свёрнуты в «N шагов», касание раскрывает. */
function Steps({ turn }: { turn: Turn }) {
  const [open, setOpen] = useState(false);
  const running = turn.status === 'running';
  const steps = turn.steps.length ? turn.steps : running ? [{ stepId: 'x', title: 'Думаю…', status: 'running' as const }] : [];
  if (!steps.length) return null;
  const list = (
    <View style={{ gap: 7, marginTop: running ? 0 : 8, marginBottom: running ? 0 : 4 }}>
      {steps.map((s) => (
        <View key={s.stepId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 14, alignItems: 'center' }}>{s.status === 'running' ? <Pulse size={6} /> : <Ico d={P.check} size={13} c={C.mint} sw={2.4} />}</View>
          <Tx size={14} c={C.sec} lines={1} style={{ flex: 1 }}>
            {s.title}
          </Tx>
        </View>
      ))}
    </View>
  );
  if (running) return list;
  return (
    // живые шаги сворачиваются в «N шагов» мягко, без скачка
    <Rise dy={4} ms={420} style={{ marginBottom: 6 }}>
      <Tap onPress={() => setOpen((o) => !o)} label={open ? 'Свернуть шаги' : `${steps.length} ${plural(steps.length, 'шаг', 'шага', 'шагов')}`} scale={0.97} style={{ alignSelf: 'flex-start' }}>
        <View style={{ height: 26, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Tx size={13} c={C.ter}>
            {steps.length} {plural(steps.length, 'шаг', 'шага', 'шагов')}
          </Tx>
          <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <Ico d={P.down} size={13} c={C.ter} sw={2.2} />
          </View>
        </View>
      </Tap>
      {open ? <Rise dy={6} ms={360}>{list}</Rise> : null}
    </Rise>
  );
}

/** Ответ помощника: текст, блоки в карточках, действия. Повтор текста, который уже есть в проверках, не показываем. */
function Answer({ turn, blocks, lines, head, typeMs }: { turn: Turn; blocks: Block[]; lines: TextLine[]; head: TextLine[]; typeMs: number }) {
  const { chat } = useSession();
  const check = blocks.find((b): b is BlockOf<'checklist'> => b.type === 'checklist');
  const forecast = blocks.find((b): b is BlockOf<'forecast'> => b.type === 'forecast');
  const free = blocks.find((b): b is BlockOf<'free_today'> => b.type === 'free_today');
  const recon = blocks.find((b): b is BlockOf<'reconcile'> => b.type === 'reconcile');
  const docB = blocks.find((b): b is BlockOf<'document'> => b.type === 'document');
  const status = blocks.find((b): b is BlockOf<'status_tracker'> => b.type === 'status_tracker');
  const list = blocks.find((b) => b.type === 'top_list' || b.type === 'operations_list' || b.type === 'balance' || b.type === 'operation' || b.type === 'counterparty');
  const explain = blocks.find((b): b is BlockOf<'explain'> => b.type === 'explain');
  const briefB = blocks.find((b): b is BlockOf<'brief'> => b.type === 'brief');
  const card = turn.cardId ? chat.cards[turn.cardId] : null;
  const doc = status?.docId ? chat.docs[status.docId] : null;
  const lineView = (l: TextLine, i: number, upto?: number) => (
    <Line key={i} line={l} turnId={turn.turnId} upto={upto} size={i === 0 && !forecast ? 17 : 16} c={i === 0 && !forecast ? C.text : C.sec} style={{ marginTop: i || forecast ? 6 : 0 }} />
  );
  return (
    <View>
    {forecast || free ? (
    <Flow>
      {forecast ? (
        <Tx size={22} w={500} ls={-0.025} lh={1.2} c={forecast.ok ? C.mint : C.coral}>
          {forecast.verdict}
        </Tx>
      ) : null}
      {free ? (
        <>
          <Tx size={13} c={C.sec}>
            {free.ok ? 'Можно потратить сегодня' : 'Свободных денег сегодня нет'}
          </Tx>
          <Tx size={30} w={500} ls={-0.04} c={free.ok ? C.text : C.coral} style={{ marginTop: 2 }}>
            {free.free.display}
          </Tx>
          {free.lines.map((l, i) => (
            <Line key={i} line={l} turnId={turn.turnId} size={15} c={C.sec} style={{ marginTop: 6 }} />
          ))}
        </>
      ) : null}
    </Flow>
    ) : null}
      {/* текст: свежий ответ печатается, длинный — первые строки, остальное по «Читать дальше» */}
      {typeMs ? <Typed lines={head} ms={typeMs} render={lineView} /> : head.map((l, i) => <Rise key={i} delay={160 + i * 120} dy={12} ms={760} soft>{lineView(l, i)}</Rise>)}
      {lines.length > head.length ? (
        <Fold more="Читать дальше" items={lines.slice(head.length).map((l, i) => lineView(l, head.length + i))} />
      ) : null}
    <Flow base={typeMs ? typeMs + 220 : 160 + head.length * 120}>
      {briefB ? (
        <View>
          {briefB.lines.map((l, i) => (
            <Line key={i} line={l} turnId={turn.turnId} size={i === 0 ? 17 : 16} c={i === 0 ? C.text : C.sec} style={{ marginTop: i ? 6 : 0 }} />
          ))}
          {briefB.remarks.map((r) => (
            <Card key={r.code + r.text} style={{ paddingVertical: 12, flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <View style={{ marginTop: 2 }}>
                <Ico d={ICONS.warn} size={17} c={C.amber} sw={2} />
              </View>
              <Tx size={15} lh={1.38} style={{ flex: 1 }}>
                {r.text}
              </Tx>
            </Card>
          ))}
        </View>
      ) : null}
      {list ? <ListBlock block={list} /> : null}
      {check ? <Checks items={check.items} /> : null}
      {explain ? (
        <Card style={{ paddingVertical: 4 }}>
          <Fold
            keep={1}
            more={`Ещё ${explain.sections.length - 1} ${plural(explain.sections.length - 1, 'раздел', 'раздела', 'разделов')}`}
            items={explain.sections.map((s, i) => (
              <View key={s.title} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                <Tx size={13} c={C.ter}>
                  {s.title}
                </Tx>
                {s.lines.map((l, j) => (
                  <Line key={j} line={l} turnId={turn.turnId} size={15} style={{ marginTop: 3 }} />
                ))}
              </View>
            ))}
          />
        </Card>
      ) : null}
      {card ? <DraftAction card={card} /> : null}
      {docB ? <DocCard turnId={turn.turnId} d={docB} /> : null}
      {recon?.paid ? (
        <Action
          icon={ICONS.stmt}
          title={`Сверка · ${recon.basis}`}
          sub={recon.remaining ? `осталось доплатить ${recon.remaining.display}` : recon.warnings.length ? 'есть замечание по счёту' : `заплачено ${recon.paid.display}`}
          subColor={recon.warnings.length ? C.amber : undefined}
          onPress={() => router.push({ pathname: '/reconcile/[turnId]', params: { turnId: turn.turnId } })}
        />
      ) : null}
      {free ? <Action icon={ICONS.stmt} title="Свободно сегодня и расчёт" onPress={() => router.push({ pathname: '/free/[turnId]', params: { turnId: turn.turnId } })} /> : null}
      {forecast ? <Action icon={ICONS.stmt} title="Прогноз и расчёт" onPress={() => router.push({ pathname: '/outlook/[turnId]', params: { turnId: turn.turnId } })} /> : null}
      {status?.docId ? (
        <Action
          icon={ICONS.transfer}
          title={`Путь платежа${status.docNumber ? ` № ${status.docNumber}` : ''}`}
          sub={doc?.statusName ? doc.statusName.toLowerCase() : undefined}
          onPress={() => router.push({ pathname: '/route/[docId]', params: { docId: String(status.docId) } })}
        />
      ) : null}
    </Flow>
    </View>
  );
}

/**
 * Документ в ленте (макет «Документ в чате», Q-42): что сделано, миниатюра первой страницы, «PDF · N стр.»,
 * отпечаток, «Открыть» и «Поделиться» (PDF собирается на устройстве).
 */
function DocCard({ turnId, d }: { turnId: string; d: BlockOf<'document'> }) {
  const [busy, setBusy] = useState(false);
  const pages = paginate(d.content);
  const open = () => router.push({ pathname: '/document/[turnId]', params: { turnId } });
  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if ((await sharePdf(d)) === 'unavailable') toast('На этом устройстве меню «Поделиться» недоступно');
    } catch {
      toast('PDF не собрался — попробуйте ещё раз');
    } finally {
      setBusy(false);
    }
  };
  const done = [
    `Прочитал платежи ${/ за (\S+ \d{4})$/.exec(d.content.title)?.[1] ? `за ${/ за (\S+) \d{4}$/.exec(d.content.title)![1]}` : `за ${d.content.period}`} · ${d.nRead}`,
    d.content.kind === 'counterparty' ? 'Сверил основания и счета получателей' : 'Посчитал суммы по данным банка',
    `Собрал документ · ${pages.length} стр.`,
  ];
  return (
    <View style={{ marginTop: 10 }}>
      {done.map((t) => (
        <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 }}>
          <Ico d={P.check} size={13} c={C.mint} sw={2.4} />
          <Tx size={14} c={C.sec} lines={1} style={{ flex: 1 }}>
            {t}
          </Tx>
        </View>
      ))}
      <Gl r={22} shadow={false} style={{ marginTop: 12, padding: 12, flexDirection: 'row', gap: 12 }}>
        <Tap onPress={open} label={`Открыть документ ${d.content.title}`} scale={0.97}>
          <DocPage doc={d} sections={pages[0] ?? []} index={0} count={pages.length} scale={0.22} />
        </Tap>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Tx size={15} w={500} lines={2}>
            {d.content.title}
          </Tx>
          <Tx size={13} c={C.sec} style={{ marginTop: 2 }}>
            PDF · {pages.length} стр.
          </Tx>
          <View style={{ flexDirection: 'row', marginTop: 6 }}>
            <Pill h={26} dot={C.mint}>
              <Tx size={12} w={500} lines={1}>
                {d.fingerprint}
              </Tx>
            </Pill>
          </View>
          <View style={{ flex: 1 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <Tap onPress={open} label="Открыть" scale={0.96} style={{ flex: 1 }}>
              <View style={{ height: 38, borderRadius: 19, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Tx size={14} w={600} c={C.ink}>
                  Открыть
                </Tx>
              </View>
            </Tap>
            <Tap onPress={() => void share()} label="Поделиться PDF" scale={0.94} disabled={busy}>
              <Gl r={19} shadow={false} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={ICONS.share} size={17} sw={1.9} />
              </Gl>
            </Tap>
          </View>
        </View>
      </Gl>
    </View>
  );
}

/** Строка-действие: значок в круге, заголовок, состояние, «›». */
function Action({ icon, title, sub, subColor, right, onPress }: { icon: string[]; title: string; sub?: string; subColor?: string; right?: ReactNode; onPress: () => void }) {
  return (
    <Tap onPress={onPress} label={sub ? `${title}, ${sub}` : title} scale={0.98} style={{ marginTop: 10 }}>
      <Gl r={18} shadow={false} style={{ minHeight: 58, paddingLeft: 12, paddingRight: 12, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' }}>
          <Ico d={icon} size={17} c={C.text} sw={1.8} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Tx size={15} w={500} lines={1}>
            {title}
          </Tx>
          {sub ? (
            <Tx size={13} c={subColor ?? C.sec} lines={1} style={{ marginTop: 1 }}>
              {sub}
            </Tx>
          ) : null}
        </View>
        {right}
        <Ico d={P.next} size={16} c={C.ter} sw={2} />
      </Gl>
    </Tap>
  );
}

/** Черновик в ленте — с текущим состоянием карточки (а не вечным «черновик»). */
function DraftAction({ card }: { card: ConfirmationCard }) {
  const left = Date.parse(card.expiresAt) - useNow(card.state === 'open');
  const open = card.state === 'open' && left > 0;
  const [sub, color] =
    card.state === 'signed'
      ? ['подписан вами', C.mint]
      : card.state === 'submitting'
        ? ['отправляется в банк', C.sec]
        : card.state === 'failed'
          ? ['банк не принял', C.coral]
          : card.state === 'declined'
            ? ['не отправлен', C.ter]
            : card.state === 'superseded'
              ? ['заменён новым черновиком', C.ter]
              : open
                ? ['черновик · к подписи', C.sec]
                : ['время на подпись вышло', C.ter];
  return (
    <Action
      icon={ICONS.doc}
      title={`${shortPayee(card.payee.name)} · ${formatMoney(card.amountKopecks, { currency: false })}`}
      sub={sub}
      subColor={color}
      right={open ? <Countdown expiresAt={card.expiresAt} total={card.ttlMs} /> : undefined}
      onPress={() => router.push({ pathname: '/review/[cardId]', params: { cardId: card.cardId } })}
    />
  );
}

const STATUS_ICON: Record<CheckItem['status'], [string[], string]> = {
  ok: [P.check, C.mint],
  info: [ICONS.info, C.sec],
  warn: [ICONS.warn, C.amber],
  block: [ICONS.xc, C.coral],
};

/**
 * Проверки «Второго контролёра» (tz/04, S-07): две группы; группа без замечаний — одной строкой «Всё в порядке · N пунктов».
 * В ленте всё свёрнуто: у замечания виден только заголовок, текст и источник плавно выезжают по нажатию;
 * больше двух замечаний и пункты «в порядке» — под «Ещё N». Полный текст замечаний — на экране проверки.
 */
function Checks({ items }: { items: CheckItem[] }) {
  const groups: Array<[CheckItem['group'], string]> = [
    ['structural', 'Структурная проверка'],
    ['business', 'Бизнес-проверка'],
  ];
  return (
    <Card style={{ paddingVertical: 4 }}>
      {groups.map(([g, title], gi) => {
        const list = items.filter((i) => i.group === g);
        if (!list.length) return null;
        const issues = list.filter((i) => i.status !== 'ok');
        const ok = list.filter((i) => i.status === 'ok');
        const keep = Math.min(2, issues.length);
        const hidden = issues.length - keep;
        const more = [
          hidden ? `${hidden} ${plural(hidden, 'замечание', 'замечания', 'замечаний')}` : '',
          ok.length ? `${ok.length} ${plural(ok.length, 'пункт', 'пункта', 'пунктов')} в порядке` : '',
        ].filter(Boolean);
        return (
          <View key={g} style={{ paddingVertical: 10, borderTopWidth: gi ? 1 : 0, borderTopColor: C.line }}>
            <Tx size={13} c={C.ter}>
              {title}
            </Tx>
            {!issues.length ? (
              <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ico d={P.check} size={14} c={C.mint} sw={2.4} />
                <Tx size={15}>
                  Всё в порядке · {list.length} {plural(list.length, 'пункт', 'пункта', 'пунктов')}
                </Tx>
              </View>
            ) : (
              <Fold keep={keep} more={`Ещё ${more.join(' и ')}`} items={[...issues, ...ok].map((i) => <CheckRow key={i.ruleId} item={i} />)} />
            )}
          </View>
        );
      })}
    </Card>
  );
}

/** Строка проверки: замечание — заголовок и шеврон, по нажатию плавно раскрываются текст и источник. */
function CheckRow({ item: i }: { item: CheckItem }) {
  const [open, setOpen] = useState(false);
  const r = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(r, { toValue: open ? 1 : 0, duration: 420, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [open, r]);
  const [icon, color] = STATUS_ICON[i.status];
  const issue = i.status !== 'ok';
  const row = (
    <View style={{ minHeight: issue ? 40 : 30, paddingTop: 8, flexDirection: 'row', gap: 8 }}>
      <View style={{ paddingTop: 2 }}>
        <Ico d={icon} size={15} c={color} sw={2} />
      </View>
      <Tx size={15} w={issue ? 500 : 400} c={issue ? C.text : C.sec} style={{ flex: 1, minWidth: 0 }}>
        {i.title}
      </Tx>
      {issue ? (
        <Animated.View style={{ paddingTop: 3, transform: [{ rotate: r.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}>
          <Ico d={P.down} size={14} c={C.ter} sw={2.2} />
        </Animated.View>
      ) : null}
    </View>
  );
  if (!issue) return row;
  return (
    <View>
      <Tap onPress={() => setOpen((o) => !o)} label={`${i.title}. ${open ? 'Свернуть' : 'Подробнее'}`} scale={0.98}>
        {row}
      </Tap>
      <Expand open={open}>
        <View style={{ paddingLeft: 23, paddingBottom: 4 }}>
          <Tx size={14} lh={1.36} c={C.sec} style={{ marginTop: 2 }}>
            {i.text}
          </Tx>
          {i.sourceText ? (
            <Tx size={12} c={C.ter} style={{ marginTop: 3 }}>
              {i.sourceText}
            </Tx>
          ) : null}
        </View>
      </Expand>
    </View>
  );
}

function ListBlock({ block }: { block: Block }) {
  const rows: Array<{ k: string; v: string; sub?: string }> = [];
  if (block.type === 'top_list') for (const r of block.rows) rows.push({ k: r.payee.display, v: r.sum.display.replace(/\s?BYN$/, '') });
  if (block.type === 'operations_list') for (const r of block.rows) rows.push({ k: r.payee.display, v: r.amount.display.replace(/\s?BYN$/, ''), sub: r.date.display });
  if (block.type === 'balance') for (const a of block.accounts) rows.push({ k: `Счёт ${formatAccountTail(a.account.display)}`, v: a.balance ? a.balance.display.replace(/\s?BYN$/, '') : (a.error ?? '—') });
  if (block.type === 'operation')
    rows.push({ k: 'Получатель', v: block.payee.display }, { k: 'Сумма', v: block.amount.display }, { k: 'Дата', v: block.date.display }, { k: 'Статус', v: block.status }, { k: 'Назначение', v: block.purpose.display });
  if (block.type === 'counterparty') for (const a of block.accounts) rows.push({ k: a.valid ? 'Счёт проверен' : 'Ошибка в номере счёта', v: a.iban });
  if (!rows.length) return null;
  const more = block.type === 'operations_list' ? block.more : 0;
  const kv = block.type === 'operation' || block.type === 'counterparty';
  return (
    <Card>
      <Fold
        keep={3}
        more={`Ещё ${rows.length - 3}`}
        items={rows.map((r, i) => (
        <View
          key={i}
          style={{ minHeight: r.sub ? 56 : 48, paddingVertical: 8, flexDirection: kv && r.v.length > 22 ? 'column' : 'row', alignItems: kv && r.v.length > 22 ? 'flex-start' : 'center', justifyContent: 'space-between', gap: kv && r.v.length > 22 ? 2 : 14, borderBottomWidth: i === rows.length - 1 && !more ? 0 : 1, borderBottomColor: C.line }}
        >
          <View style={{ flexShrink: 1 }}>
            <Tx size={kv ? 14 : 16} c={kv ? C.sec : C.text} lines={1}>
              {r.k}
            </Tx>
            {r.sub ? (
              <Tx size={13} c={C.sec} style={{ marginTop: 2 }}>
                {r.sub}
              </Tx>
            ) : null}
          </View>
          <Tx size={16} w={500} ls={-0.01} lines={kv ? 2 : 1} style={kv && r.v.length > 22 ? undefined : { flexShrink: 0 }}>
            {r.v}
          </Tx>
        </View>
      ))}
      />
      {more ? (
        <Tx size={13} c={C.sec} style={{ paddingVertical: 11 }}>
          и ещё {more} {plural(more, 'платёж', 'платежа', 'платежей')}
        </Tx>
      ) : null}
    </Card>
  );
}
