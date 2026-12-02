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
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, PanResponder, Platform, ScrollView, View } from 'react-native';
import { TXT, formatAccountTail, formatCountdown, formatMoney, paginate, plural, segmentsToText, type Block, type BlockOf, type CheckItem, type Chip, type ConfirmationCard, type TextLine } from '@app/shared';
import { blockOf, briefTurn, clientChip, isWhy } from '../src/dk/assistant';
import { Bubble, C, Chips, Composer, Dim, Gl, Ico, P, Pill, Rise, Sheet, Skel, Tap, Tx } from '../src/dk/kit';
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

const shortPayee = (name: string) => name.replace(/^(ООО|ОАО|ЗАО|ЧУП|УП|ИП)\s+/, '').replace(/[«»"]/g, '');

export default function ChatScreen() {
  const { session, chat, send, connected, thread, setThread } = useSession();
  const scroll = useRef<{ scrollToEnd(o?: { animated?: boolean }): void } | null>(null);
  const [suggest, setSuggest] = useState<Array<{ label: string; payload: Record<string, unknown> | null }>>([]);
  const drag = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (session) api.suggestions(session.sessionId).then(setSuggest).catch(() => undefined);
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

  const close = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 120 || g.vy > 0.9) Animated.timing(drag, { toValue: 900, duration: 220, useNativeDriver: NATIVE }).start(close);
        else Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 240, useNativeDriver: NATIVE }).start();
      },
    }),
  ).current;

  const brief = briefTurn(chat);
  const allTurns = useMemo(() => chat.turns.filter((t) => t !== brief && (t.userText || t.messages.length || t.status === 'running')), [chat.turns, brief]);
  // тема: лента начинается с вопроса темы; пока ход не пришёл ('pending' или id ещё не в ленте) — ничего старого
  const from = !thread ? 0 : (() => {
    const i = thread === 'pending' ? -1 : allTurns.findIndex((t) => t.turnId === thread);
    return i >= 0 ? i : allTurns.length;
  })();
  const turns = allTurns.slice(from);
  const hidden = from;
  const waiting = !!thread && !turns.length;
  const last = turns[turns.length - 1];
  const model = chat.health?.llm === 'ok';
  const known = !!chat.health; // пока стенд не прислал состояние — режим не показываем
  const offline = useLate(!connected, 2500);
  const openCard = Object.values(chat.cards)
    .filter((c) => c.state === 'open' && Date.parse(c.expiresAt) > Date.now())
    .sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt))[0];
  const headMood: FinMood = offline || (known && !model) ? 'calm' : last ? turnMood(last, chat) : 'idle';
  const now = useNow(!!openCard || Object.values(chat.cards).some((c) => c.state === 'open'));
  const onChip = (c: Chip, t: Turn) => (isWhy(c) ? router.push({ pathname: '/passport/[turnId]', params: { turnId: t.turnId } }) : clientChip(c, t) ? undefined : void send(c.label, { source: 'chip', payload: c.payload }));
  if (!session) return null;
  const [modelTitle, modelText] = TXT['TXT-MODEL-DOWN'].split(': ');
  const suggestions = suggest.filter((s) => s.payload).map((s) => ({ label: s.label, onPress: () => void send(s.label, { source: 'chip', payload: s.payload! }) }));

  return (
    <View style={{ flex: 1 }}>
      <Dim onPress={close} drag={drag} />
      <Animated.View style={{ flex: 1, transform: [{ translateY: drag }] }}>
        <Sheet top={92}>
          {/* шапка листа: за неё лист тянется вниз */}
          <View {...pan.panHandlers} style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <PopIn>
              <Fin size={36} mood={headMood} />
            </PopIn>
            <Tx size={22} w={500} ls={-0.025}>
              Фин
            </Tx>
            {known ? (
              <Pill dot={model ? C.mint : C.ter} h={30}>
                {model ? 'Модель' : 'Упрощённый режим'}
              </Pill>
            ) : null}
            <View style={{ flex: 1 }} />
            <Tap onPress={close} label="Закрыть" scale={0.9}>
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

          {openCard ? (
            <Tap onPress={() => router.push({ pathname: '/review/[cardId]', params: { cardId: openCard.cardId } })} label={`Черновик ${openCard.payee.name}, ${formatMoney(openCard.amountKopecks)}, ждёт подписи, осталось ${formatCountdown(Date.parse(openCard.expiresAt) - now)}`} scale={0.98}>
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
                <Countdown ms={Date.parse(openCard.expiresAt) - now} total={openCard.ttlMs} />
                <Ico d={P.next} size={16} c={C.ter} sw={2} />
              </Gl>
            </Tap>
          ) : null}

          <ScrollView
            ref={scroll as never}
            style={{ flex: 1, marginHorizontal: -20 }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 18 }}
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
            {waiting ? (
              <Rise dy={10} ms={360}>
                <Hello mood="think" />
              </Rise>
            ) : !turns.length ? (
              <Rise dy={10} ms={420}>
                <Hello mood={known && !model ? 'calm' : 'idle'} />
                {known && !model ? (
                  <View>
                    <Tx size={26} w={500} ls={-0.03} lh={1.15}>
                      {modelTitle}
                    </Tx>
                    <Tx size={16} lh={1.36} c={C.sec} style={{ marginTop: 8 }}>
                      {modelText.charAt(0).toUpperCase() + modelText.slice(1).replace(/\.$/, '')}
                    </Tx>
                  </View>
                ) : brief ? (
                  <BriefView turn={brief} />
                ) : (
                  <View style={{ gap: 10 }}>
                    <Skel w="70%" h={26} r={10} />
                    <Skel w="92%" h={16} r={8} />
                    <Skel w="84%" h={16} r={8} />
                  </View>
                )}
                <ChipsWrap items={suggestions} />
              </Rise>
            ) : null}
            {turns.map((t) => (
              <TurnView key={t.turnId} turn={t} last={t === last} now={now} onChip={(c) => onChip(c, t)} />
            ))}
          </ScrollView>
          <Composer big={false} onSend={(t) => void send(t)} busy={last?.status === 'running'} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => toast()} />
        </Sheet>
      </Animated.View>
    </View>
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
function Countdown({ ms, total }: { ms: number; total: number }) {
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

/** Фин в шапке впрыгивает, когда лист выплыл: из точки с поворотом, лёгкий перелёт пружиной. */
function PopIn({ children }: { children: ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, delay: 260, damping: 9, stiffness: 180, mass: 0.7, useNativeDriver: NATIVE }).start();
  }, [v]);
  return (
    <Animated.View
      style={{
        opacity: v.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }, { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['-35deg', '0deg'] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

/** Большой Фин над пустым чатом: покачивается; на касание радуется. */
function Hello({ mood }: { mood: FinMood }) {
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
        <Fin size={76} mood={joy ? 'happy' : mood} float glow />
      </Tap>
    </View>
  );
}

/** Подсказки в несколько строк (пустой чат). */
function ChipsWrap({ items }: { items: Array<{ label: string; onPress: () => void }> }) {
  if (!items.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
      {items.map((c) => (
        <Tap key={c.label} onPress={c.onPress} label={c.label} scale={0.95}>
          <Gl r={19} shadow={false} style={{ height: 38, paddingHorizontal: 15, justifyContent: 'center' }}>
            <Tx size={14} w={500}>
              {c.label}
            </Tx>
          </Gl>
        </Tap>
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
function Line({ line, turnId, size = 16, w = 400, c = C.text, style }: { line: TextLine; turnId: string; size?: number; w?: 400 | 500 | 600; c?: string; style?: object }) {
  const label = line.label ? LABEL[line.label] : null;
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

function BriefView({ turn }: { turn: Turn }) {
  const b = blockOf(turn, 'brief');
  if (!b) return null;
  return (
    <View>
      <Tx size={26} w={500} ls={-0.03} lh={1.15}>
        {b.greeting}
      </Tx>
      {b.lines.map((l, i) => (
        <Line key={i} line={l} turnId={turn.turnId} c={C.sec} style={{ marginTop: i ? 6 : 10 }} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ход

function TurnView({ turn, last, now, onChip }: { turn: Turn; last: boolean; now: number; onChip: (c: Chip) => void }) {
  const { chat } = useSession();
  const blocks = allBlocks(turn);
  const chips = last && turn.status !== 'running' ? allChips(turn) : [];
  const running = turn.status === 'running';
  return (
    <Rise dy={14} ms={420} style={{ marginBottom: 28 }}>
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
          {running && !blocks.length ? null : <Answer turn={turn} blocks={blocks} now={now} />}
        </View>
      </View>
      {chips.length ? <Chips style={{ marginTop: 14, marginLeft: 38 }} items={chips.map((c) => ({ label: c.label, onPress: () => onChip(c) }))} /> : null}
    </Rise>
  );
}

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
    <View style={{ marginBottom: 6 }}>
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
      {open ? list : null}
    </View>
  );
}

/** Ответ помощника: текст, блоки в карточках, действия. Повтор текста, который уже есть в проверках, не показываем. */
function Answer({ turn, blocks, now }: { turn: Turn; blocks: Block[]; now: number }) {
  const { chat } = useSession();
  const check = blocks.find((b): b is BlockOf<'checklist'> => b.type === 'checklist');
  const checkTexts = new Set((check?.items ?? []).filter((i) => i.status !== 'ok').flatMap((i) => [i.text, `${i.title}: ${i.text}`]));
  const lines = blocks
    .filter((b): b is BlockOf<'text'> => b.type === 'text')
    .flatMap((b) => b.lines)
    .filter((l) => !checkTexts.has(segmentsToText(l.segments)));
  const forecast = blocks.find((b): b is BlockOf<'forecast'> => b.type === 'forecast');
  const free = blocks.find((b): b is BlockOf<'free_today'> => b.type === 'free_today');
  const recon = blocks.find((b): b is BlockOf<'reconcile'> => b.type === 'reconcile');
  const docB = blocks.find((b): b is BlockOf<'document'> => b.type === 'document');
  const status = blocks.find((b): b is BlockOf<'status_tracker'> => b.type === 'status_tracker');
  const list = blocks.find((b) => b.type === 'top_list' || b.type === 'operations_list' || b.type === 'balance' || b.type === 'operation' || b.type === 'counterparty');
  const explain = blocks.find((b): b is BlockOf<'explain'> => b.type === 'explain');
  const card = turn.cardId ? chat.cards[turn.cardId] : null;
  const doc = status?.docId ? chat.docs[status.docId] : null;
  return (
    <View>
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
      {lines.map((l, i) => (
        <Line key={i} line={l} turnId={turn.turnId} size={i === 0 && !forecast ? 17 : 16} c={i === 0 && !forecast ? C.text : C.sec} style={{ marginTop: i || forecast ? 6 : 0 }} />
      ))}
      {list ? <ListBlock block={list} /> : null}
      {check ? <Checks items={check.items} /> : null}
      {explain ? (
        <Card style={{ paddingVertical: 4 }}>
          {explain.sections.map((s, i) => (
            <View key={s.title} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <Tx size={13} c={C.ter}>
                {s.title}
              </Tx>
              {s.lines.map((l, j) => (
                <Line key={j} line={l} turnId={turn.turnId} size={15} style={{ marginTop: 3 }} />
              ))}
            </View>
          ))}
        </Card>
      ) : null}
      {card ? <DraftAction card={card} now={now} /> : null}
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
function DraftAction({ card, now }: { card: ConfirmationCard; now: number }) {
  const left = Date.parse(card.expiresAt) - now;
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
      right={open ? <Countdown ms={left} total={card.ttlMs} /> : undefined}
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

/** Проверки «Второго контролёра» (tz/04, S-07): две группы; группа без замечаний — одной строкой «Всё в порядке · N пунктов». */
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
        const clean = list.every((i) => i.status === 'ok');
        return (
          <View key={g} style={{ paddingVertical: 10, borderTopWidth: gi ? 1 : 0, borderTopColor: C.line }}>
            <Tx size={13} c={C.ter}>
              {title}
            </Tx>
            {clean ? (
              <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ico d={P.check} size={14} c={C.mint} sw={2.4} />
                <Tx size={15}>
                  Всё в порядке · {list.length} {plural(list.length, 'пункт', 'пункта', 'пунктов')}
                </Tx>
              </View>
            ) : (
              list.map((i) => {
                const [icon, color] = STATUS_ICON[i.status];
                return (
                  <View key={i.ruleId} style={{ marginTop: 8, flexDirection: 'row', gap: 8 }}>
                    <View style={{ paddingTop: 2 }}>
                      <Ico d={icon} size={15} c={color} sw={2} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Tx size={15} w={i.status === 'ok' ? 400 : 500} c={i.status === 'ok' ? C.sec : C.text}>
                        {i.title}
                      </Tx>
                      {i.status !== 'ok' ? (
                        <>
                          <Tx size={14} lh={1.36} c={C.sec} style={{ marginTop: 2 }}>
                            {i.text}
                          </Tx>
                          {i.sourceText ? (
                            <Tx size={12} c={C.ter} style={{ marginTop: 3 }}>
                              {i.sourceText}
                            </Tx>
                          ) : null}
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        );
      })}
    </Card>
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
      {rows.map((r, i) => (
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
      {more ? (
        <Tx size={13} c={C.sec} style={{ paddingVertical: 11 }}>
          и ещё {more} {plural(more, 'платёж', 'платежа', 'платежей')}
        </Tx>
      ) : null}
    </Card>
  );
}
