/**
 * График остатка (главный, прогноз), нить статусов (путь платежа, отклонён), полоса этапов (карточка документа)
 * и свайп подписи — по макетам Home / Outlook / Route / Rejected / Doc / Sign.
 */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import RA, { Easing as REasing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Circle, Defs, Line, LinearGradient as SvgLinear, Path, Stop, Text as SvgText } from 'react-native-svg';
import { daysBetween } from '@app/shared';
import { Blur, Breathe, C, Edge, Ico, Knob, Tap, Tx } from './kit';
import { useActive } from './active';

const NATIVE = Platform.OS !== 'web';

// ---------------------------------------------------------------------------
// график: ступени прошлых трат (белая линия с зелёным свечением и заливкой), пунктир прогноза, точка «сегодня»

export interface ChartData {
  windowFrom: string;
  calcDate: string;
  startBalance: number;
  steps: Array<{ date: string; amount: number }>;
  balanceNow: number;
}

/**
 * Масштаб как в макетах: ноль — на базовой линии (H − 14), начальный остаток — у верха (24),
 * время — от начала окна до конечной даты (xEnd: 366 — прогноз на конец месяца, 380,8 — «хватит до»).
 */
export function StepChart({ data, endDate, endValue, endLabel, height = 248, xEnd = 380.8, width = 390 }: { data: ChartData; endDate: string; endValue: number; endLabel: string; height?: number; xEnd?: number; width?: number }) {
  const base = height - 14;
  const top = height > 200 ? 27 : 24;
  const max = Math.max(data.startBalance, data.balanceNow, endValue, 1);
  const y = (v: number) => base - (Math.max(0, v) / max) * (base - top);
  const span = Math.max(1, daysBetween(data.windowFrom, endDate));
  const x = (d: string) => -4 + (daysBetween(data.windowFrom, d) / span) * (xEnd + 4);
  // ступени: остаток до каждого списания, затем после
  let bal = data.startBalance;
  const pts: Array<[number, number]> = [[-4, y(bal)]];
  const steps = [...data.steps].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of steps) {
    const sx = Math.max(-4, x(s.date));
    pts.push([sx, y(bal)]);
    bal -= s.amount;
    pts.push([sx, y(bal)]);
  }
  const tx = x(data.calcDate);
  const ty = y(data.balanceNow);
  pts.push([tx, y(bal)], [tx, ty]);
  const r1 = (v: number) => Math.round(v * 10) / 10; // координаты пути, не текст
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${r1(px)} ${r1(py)}`).join(' ');
  const ey = y(endValue);
  const area = `${line} L${xEnd} ${r1(ey)} L${xEnd} ${base} L-4 ${base} Z`;
  const labelY = ey - ty < 40 ? ey - 18 : (ty + ey) / 2 - 3;
  return (
    <View style={{ width, height }}>
      <DrawIn width={width} height={height}>
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <Defs>
          <SvgLinear id="dkArea" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={C.green} stopOpacity={0.36} />
            <Stop offset="1" stopColor={C.green} stopOpacity={0} />
          </SvgLinear>
        </Defs>
        <Path d={area} fill="url(#dkArea)" />
        <Line x1={0} y1={base} x2={width} y2={base} stroke="rgba(255,255,255,.12)" />
        <Line x1={tx} y1={34} x2={tx} y2={base} stroke="rgba(255,255,255,.2)" />
        {/* свечение линии (в макете — размытие 5 pt): две широкие полупрозрачные обводки */}
        <Path d={line} fill="none" stroke={C.green} strokeWidth={9} strokeOpacity={0.14} strokeLinejoin="round" />
        <Path d={line} fill="none" stroke={C.green} strokeWidth={4.5} strokeOpacity={0.32} strokeLinejoin="round" />
        <Path d={line} fill="none" stroke={C.text} strokeWidth={2} strokeLinejoin="round" />
        <Line x1={tx} y1={ty} x2={xEnd} y2={ey} stroke={C.mint} strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" />
        <Circle cx={tx} cy={ty} r={5} fill={C.text} />
        <Circle cx={xEnd} cy={ey} r={4.5} fill={C.bg} stroke={C.text} strokeWidth={2} />
        <SvgText x={372} y={labelY} textAnchor="end" fontFamily="GolosText-Medium" fontSize={15} fill={C.text}>
          {endLabel}
        </SvgText>
      </Svg>
      </DrawIn>
      {/* дышащее кольцо вокруг «сегодня» */}
      <Breathe style={{ position: 'absolute', left: tx - 11, top: ty - 11, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(87,230,196,.24)' }}>
        <View />
      </Breathe>
      <View style={{ position: 'absolute', left: tx - 38.5, top: 2 }}>
        <TodayPill />
      </View>
    </View>
  );
}

/** Прорисовка графика слева направо: окно раскрывается за 900 мс (как stroke-dashoffset в макетах). */
function DrawIn({ width, height, children }: { width: number; height: number; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 900, delay: 250, easing: Easing.bezier(0.6, 0, 0.2, 1), useNativeDriver: false }).start();
  }, [v]);
  return (
    <Animated.View style={{ width: v.interpolate({ inputRange: [0, 1], outputRange: [0, width] }), height, overflow: 'hidden' }}>
      <View style={{ width, height }}>{children}</View>
    </Animated.View>
  );
}

function TodayPill() {
  return (
    <View style={{ height: 28, paddingHorizontal: 11, borderRadius: 14, justifyContent: 'center', overflow: 'hidden' }}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 14, overflow: 'hidden' }]}>
        <Blur px={28} r={14} />
        <LinearGradient colors={['rgba(255,255,255,.085)', 'rgba(255,255,255,.028)']} style={StyleSheet.absoluteFill} />
      </View>
      <Edge r={14} />
      <Tx size={13} w={500}>
        сегодня
      </Tx>
    </View>
  );
}

// ---------------------------------------------------------------------------
// нить статусов (Route, Rejected): точки 12 с кольцом, светящаяся связка, пунктир до ожидаемого, время справа

export interface RailStage {
  title: string;
  time: string | null;
  state: 'done' | 'current' | 'future' | 'rejected';
  note?: string | null;
}

const ROW = 52;
const DOT_Y = ROW / 2;

/**
 * Нить статусов. При открытии по пройденным этапам сверху вниз наливается свет: впереди — искра с ореолом,
 * на каждом этапе точка подпрыгивает и от неё расходится кольцо; последний пройденный этап вспыхивает.
 * Касание нити проигрывает путь заново. Всё на нативном драйвере.
 */
export function Rail({ stages }: { stages: RailStage[] }) {
  const reduce = useRailReduce();
  // до какого этапа идёт свет: последний пройденный (или отклонённый)
  const lastLit = stages.reduce((m, s, i) => (s.state === 'done' || s.state === 'current' || s.state === 'rejected' ? i : m), 0);
  const p = useRef(new Animated.Value(reduce ? lastLit : 0)).current;
  const [run, setRun] = useState(0);
  const [arrived, setArrived] = useState(0);
  useEffect(() => {
    if (reduce) {
      p.setValue(lastLit);
      return;
    }
    p.setValue(0);
    const segs = Math.max(1, lastLit);
    const a = Animated.sequence([Animated.delay(run ? 80 : 420), Animated.timing(p, { toValue: lastLit, duration: 520 * segs, easing: Easing.bezier(0.45, 0.05, 0.25, 1), useNativeDriver: NATIVE })]);
    a.start(({ finished }) => {
      if (finished) setArrived((n) => n + 1);
      if (finished && NATIVE) void Haptics.impactAsync(stages[lastLit]?.state === 'rejected' ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    });
    return () => a.stop();
  }, [p, lastLit, run, reduce, stages]);
  const span = Math.max(1, lastLit) * ROW;
  const endRejected = stages[lastLit]?.state === 'rejected';
  return (
    <Tap onPress={() => setRun((n) => n + 1)} label="Проиграть путь платежа" scale={1}>
      <View>
        {stages.map((s, i) => {
          const next = stages[i + 1];
          const last = i === stages.length - 1;
          const rej = s.state === 'rejected';
          const wait = s.state === 'future';
          const dottedToNext = next && next.state === 'future';
          const lit = i <= lastLit && !wait;
          return (
            <View key={`${s.title}${i}`} style={{ height: ROW, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              {!last ? (
                dottedToNext ? (
                  <View style={{ position: 'absolute', left: 11, top: 32, bottom: -16, width: 2, alignItems: 'center', justifyContent: 'space-between' }}>
                    {[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (
                      <View key={k} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: C.mint }} />
                    ))}
                  </View>
                ) : (
                  // приглушённая основа — свет наливается поверх
                  <View style={{ position: 'absolute', left: 11, top: 30, bottom: -18, width: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,.16)' }} />
                )
              ) : null}
              <View style={{ width: 24, alignItems: 'center' }}>
                {wait ? (
                  <Breathe ms={1800}>
                    <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.text, backgroundColor: C.bg }} />
                  </Breathe>
                ) : (
                  <RailDot i={i} p={p} rej={rej} lit={lit} final={i === lastLit ? arrived : 0} />
                )}
              </View>
              <Animated.View style={{ flex: 1, opacity: lit ? p.interpolate({ inputRange: [i - 0.6, i], outputRange: [0.45, 1], extrapolate: 'clamp' }) : 1 }}>
                <Tx size={17} w={500} ls={-0.01} c={rej ? C.coral : wait ? C.sec : C.text} lines={1}>
                  {s.title}
                </Tx>
              </Animated.View>
              <Tx size={14} c={C.sec}>
                {s.time ?? (wait ? 'ждём банк' : '')}
              </Tx>
            </View>
          );
        })}
        {lastLit > 0 ? (
          <>
            {/* свет по пройденной части нити: наливается сверху вниз */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 11,
                top: DOT_Y,
                width: 2,
                height: span,
                borderRadius: 1,
                backgroundColor: C.text,
                shadowColor: C.green,
                shadowOpacity: 1,
                shadowRadius: 6,
                shadowOffset: { width: 0, height: 0 },
                transformOrigin: 'top center',
                transform: [{ scaleY: p.interpolate({ inputRange: [0, lastLit], outputRange: [0, 1], extrapolate: 'clamp' }) }],
              }}
            />
            {/* искра — бежит впереди света */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 12 - 14,
                top: DOT_Y - 14,
                width: 28,
                height: 28,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: p.interpolate({ inputRange: [0, 0.15, lastLit - 0.1, lastLit], outputRange: [0, 1, 1, 0], extrapolate: 'clamp' }),
                transform: [{ translateY: p.interpolate({ inputRange: [0, lastLit], outputRange: [0, span], extrapolate: 'clamp' }) }],
              }}
            >
              <View style={{ position: 'absolute', width: 28, height: 28, borderRadius: 14, backgroundColor: endRejected ? 'rgba(255,142,128,.28)' : 'rgba(87,230,196,.32)' }} />
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#E9FFF8' }} />
            </Animated.View>
          </>
        ) : null}
      </View>
    </Tap>
  );
}

/** Точка этапа: загорается, когда до неё дошёл свет — подпрыгивает и пускает кольцо; финальная вспыхивает ярче. */
function RailDot({ i, p, rej, lit, final }: { i: number; p: Animated.Value; rej: boolean; lit: boolean; final: number }) {
  const on = (from: number, to: number) => (lit ? p.interpolate({ inputRange: [i - 0.12, i], outputRange: [from, to], extrapolate: 'clamp' }) : to);
  const color = rej ? C.coral : C.text;
  const halo = rej ? 'rgba(255,142,128,.2)' : 'rgba(87,230,196,.2)';
  return (
    <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: halo, opacity: on(0, 1) }} />
      {lit ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: 22,
            height: 22,
            borderRadius: 11,
            borderWidth: 1.5,
            borderColor: rej ? C.coral : C.mint,
            opacity: p.interpolate({ inputRange: [i - 0.05, i, i + 0.7], outputRange: [0, 0.9, 0], extrapolate: 'clamp' }),
            transform: [{ scale: p.interpolate({ inputRange: [i - 0.05, i + 0.7], outputRange: [0.8, 2.4], extrapolate: 'clamp' }) }],
          }}
        />
      ) : null}
      <Animated.View
        style={{
          width: 12,
          height: 12,
          borderRadius: 6,
          backgroundColor: color,
          opacity: lit ? p.interpolate({ inputRange: [i - 0.12, i], outputRange: [0.35, 1], extrapolate: 'clamp' }) : 1,
          transform: [{ scale: lit ? p.interpolate({ inputRange: [i - 0.12, i, i + 0.3], outputRange: [0.8, 1.5, 1], extrapolate: 'clamp' }) : 1 }],
        }}
      />
      {final ? <RailFinal key={final} rej={rej} /> : null}
    </View>
  );
}

/** Финальный этап: когда свет дошёл — две волны расходятся от точки (новый key — новые волны). */
function RailFinal({ rej }: { rej: boolean }) {
  const w1 = useRef(new Animated.Value(0)).current;
  const w2 = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.stagger(180, [
      Animated.timing(w1, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE }),
      Animated.timing(w2, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE }),
    ]);
    a.start();
    return () => a.stop();
  }, [w1, w2]);
  const wave = (v: Animated.Value) => (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: rej ? C.coral : C.mint,
        opacity: v.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 0.95, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 3.2] }) }],
      }}
    />
  );
  return (
    <>
      {wave(w1)}
      {wave(w2)}
    </>
  );
}

function useRailReduce(): boolean {
  const [r, setR] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setR);
  }, []);
  return r;
}

/** Полоса этапов в карточке документа (Doc): четыре точки на линии, подписи под ними, пройденная часть светится. */
export function Progress4({ labels, done }: { labels: string[]; done: number }) {
  return (
    <View>
      <View style={{ height: 22, justifyContent: 'center', marginHorizontal: 22 }}>
        <View style={{ position: 'absolute', left: 0, right: 0, height: 2, flexDirection: 'row' }}>
          {labels.slice(1).map((_, i) => (
            <View key={i} style={{ flex: 1, height: 2, alignItems: 'center', flexDirection: 'row' }}>
              {i < done - 1 ? (
                <View style={{ flex: 1, height: 2, backgroundColor: C.text, shadowColor: C.green, shadowOpacity: 1, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } }} />
              ) : (
                <View style={{ flex: 1, height: 2, flexDirection: 'row', justifyContent: 'space-between' }}>
                  {Array.from({ length: 14 }, (_, k) => (
                    <View key={k} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: C.ter }} />
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {labels.map((l, i) => (
            <View key={l} style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
              {i < done ? (
                <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(87,230,196,.2)' }}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: C.text }} />
                </View>
              ) : (
                <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.ter, backgroundColor: C.bg }} />
              )}
            </View>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 8 }}>
        {labels.map((l, i) => (
          <Tx key={l} size={14} c={i < done ? C.text : C.sec} center style={{ flex: 1 }} lines={1}>
            {l}
          </Tx>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// свайп подписи (Sign): утопленная дорожка 68, белая ручка 60; до отметки замечаний — замок, ручка приглушена

const KNOB = 60;
export type SwipePhase = 'locked' | 'ready' | 'confirm' | 'sending' | 'done' | 'declined';

export function SwipeSign({ phase, lockedLabel, onComplete, onLockedPress }: { phase: SwipePhase; lockedLabel: string; onComplete: () => void; onLockedPress: () => void }) {
  const [w, setW] = useState(0);
  const max = Math.max(1, w - KNOB - 8);
  // положение ручки живёт в UI-потоке (Reanimated): палец ведёт её без участия JS — ничего не дёргается,
  // даже если в этот момент грузится лента или приходят события от шлюза
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  const armed = useSharedValue(false);
  const done = useSharedValue(false);
  const lastTx = useSharedValue(0);
  const lastVx = useSharedValue(0);
  const phaseSV = useSharedValue<SwipePhase>(phase);
  const maxSV = useSharedValue(max);
  useEffect(() => {
    phaseSV.value = phase;
  }, [phase, phaseSV]);
  useEffect(() => {
    maxSV.value = max;
  }, [max, maxSV]);
  const live = useRef({ onComplete, onLockedPress });
  live.current = { onComplete, onLockedPress };
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
  }, []);
  const full = phase === 'sending' || phase === 'done' || phase === 'confirm';
  // смена состояния (замок → «проведите» → «подтвердите» → «отправляю» → «принят»): старая надпись и знак
  // гаснут, новые в то же время проявляются (перекрёстно), без кадра пустоты
  const swap = useRef(new Animated.Value(1)).current;
  const [faces, setFaces] = useState<{ cur: SwipePhase; prev: SwipePhase | null }>({ cur: phase, prev: null });
  if (faces.cur !== phase) setFaces({ cur: phase, prev: faces.cur });
  useLayoutEffect(() => {
    if (!faces.prev) return;
    swap.setValue(0);
    const a = Animated.timing(swap, { toValue: 1, duration: 380, easing: SOFT_OUT, useNativeDriver: NATIVE });
    a.start(({ finished }) => finished && setFaces((f) => (f.prev ? { cur: f.cur, prev: null } : f)));
    return () => a.stop();
  }, [faces, swap]);
  // замок снят: ручка светлеет и один раз «подмигивает» вправо — подсказка, что можно вести
  const unlock = useRef(new Animated.Value(phase === 'locked' ? 0 : 1)).current;
  const wasLocked = useRef(phase === 'locked');
  useEffect(() => {
    const locked = phase === 'locked';
    Animated.timing(unlock, { toValue: locked ? 0 : 1, duration: 320, easing: SOFT_OUT, useNativeDriver: NATIVE }).start();
    if (wasLocked.current && phase === 'ready' && !reduce) x.value = withDelay(420, withSequence(withTiming(22, { duration: 260 }), withSpring(0, { damping: 18, stiffness: 170 })));
    wasLocked.current = locked;
  }, [phase, unlock, x, reduce]);
  // подписано / отправляется — ручка в конце; вернулись к «проведите» — на место
  useEffect(() => {
    if (full) x.value = withTiming(max, { duration: 420, easing: REasing.out(REasing.cubic) });
    else if (phase !== 'ready' || !done.value) x.value = withSpring(0, { damping: 24, stiffness: 140 });
    if (phase === 'ready') done.value = false;
  }, [full, max, phase, x, done]);

  const tick = () => NATIVE && void Haptics.selectionAsync().catch(() => undefined);
  const click = () => NATIVE && void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  const commit = () => {
    if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  };
  const complete = () => live.current.onComplete();
  const lockedPress = () => live.current.onLockedPress();

  /** Палец отпущен (или жест прерван системой): решение одно и то же — за порогом подписываем, не откатываем. */
  const settle = (tx: number, vx: number) => {
    'worklet';
    if (phaseSV.value === 'locked') {
      if (Math.abs(tx) < 8) scheduleOnRN(lockedPress);
      return;
    }
    if (phaseSV.value !== 'ready' || done.value) return;
    const m = maxSV.value;
    const raw = from.value + tx;
    if (raw >= m * PASS || (vx > 450 && raw > m * 0.3)) {
      done.value = true;
      scheduleOnRN(commit);
      const rest = Math.max(0, m - Math.min(raw, m));
      const ms = Math.round(Math.min(240, Math.max(110, (rest / Math.max(800, vx)) * 1000)));
      x.value = withTiming(m, { duration: ms, easing: REasing.out(REasing.cubic) }, (fin) => {
        if (fin) scheduleOnRN(complete);
      });
    } else x.value = withSpring(0, { damping: 24, stiffness: 190, overshootClamping: true, velocity: Math.min(0, vx) });
  };

  const pan = usePanGesture({
    // ведётся с первых миллиметров по горизонтали; уход пальца вверх-вниз жест не обрывает
    activeOffsetX: [-4, 4],
    hitSlop: { top: 18, bottom: 18, left: 10, right: 10 },
    shouldCancelWhenOutside: false,
    onBegin: () => {
      'worklet';
      armed.value = false;
      lastTx.value = 0;
      lastVx.value = 0;
      if (phaseSV.value !== 'ready' || done.value) return;
      cancelAnimation(x);
      from.value = Math.max(0, x.value);
      scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      'worklet';
      lastTx.value = e.translationX;
      lastVx.value = e.velocityX;
      if (phaseSV.value !== 'ready' || done.value) return;
      const m = maxSV.value;
      const raw = from.value + e.translationX;
      // у краёв — мягкое сопротивление, а не жёсткий упор
      x.value = Math.max(-8, raw < 0 ? -rubberBand(-raw, 24) : raw > m ? m + rubberBand(raw - m, 18) : raw);
      const over = raw >= m * PASS;
      if (over !== armed.value) {
        armed.value = over;
        if (over) scheduleOnRN(click);
      }
    },
    onFinalize: () => {
      'worklet';
      settle(lastTx.value, lastVx.value);
    },
  });

  // заливка идёт за ручкой; надпись гаснет по мере движения
  const fillStyle = useAnimatedStyle(() => ({
    width: Math.max(0, x.value) + KNOB + 8,
    opacity: phaseSV.value === 'ready' || phaseSV.value === 'sending' || phaseSV.value === 'done' || phaseSV.value === 'confirm' ? Math.min(1, Math.max(0, x.value / 24)) : 0,
  }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: phaseSV.value === 'ready' ? Math.min(1, Math.max(0, 1 - x.value / 150)) : 1 }));
  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const fadeOut = swap.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const label = (ph: SwipePhase) =>
    ph === 'locked' ? lockedLabel : ph === 'ready' ? 'Проведите, чтобы подписать' : ph === 'confirm' ? 'Подтвердите подпись' : ph === 'sending' ? 'Отправляю в банк…' : ph === 'done' ? 'Принят банком' : 'В банке ничего не создано';
  const isDark = (ph: SwipePhase) => ph === 'sending' || ph === 'done' || ph === 'confirm';
  const right = (ph: SwipePhase) => ph === 'done' || ph === 'confirm';
  const icon = (ph: SwipePhase) => (ph === 'sending' ? <Spinner /> : <Ico d={ph === 'done' ? CHECK : ph === 'locked' ? LOCK : SEAL} size={24} c={C.ink} sw={2.1} />);
  const shownFaces = faces.prev && faces.prev !== phase ? [faces.prev, phase] : [phase];
  return (
    <GestureDetector gesture={pan}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={phase === 'ready' ? 'Проведите вправо, чтобы подписать и отправить платёж' : label(phase)}
        accessibilityActions={[{ name: 'activate', label: phase === 'ready' ? 'Подписать' : 'Что нужно отметить' }]}
        onAccessibilityAction={() => (phase === 'ready' ? onComplete() : phase === 'locked' ? onLockedPress() : undefined)}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        style={{ height: 68, borderRadius: 34, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,.07)' }}
      >
        {/* утопленная дорожка: тёмный верх, светлее к низу */}
        <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,.6)', 'rgba(255,255,255,.05)']} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 6, backgroundColor: 'rgba(0,0,0,.35)' }} />
        <RA.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 34, overflow: 'hidden' }, fillStyle]}>
          <LinearGradient colors={['rgba(16,120,104,.5)', '#2FD3B0']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
          <View style={{ position: 'absolute', top: 0, left: 20, right: 20, height: 1, backgroundColor: 'rgba(255,255,255,.3)' }} />
        </RA.View>
        {shownFaces.map((ph) => (
          <RA.View key={ph} pointerEvents="none" style={[StyleSheet.absoluteFill, ph === 'ready' ? labelStyle : null]}>
            <Animated.View
              style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingLeft: right(ph) ? 0 : 56, paddingRight: right(ph) ? 56 : 0, opacity: ph === phase ? swap : fadeOut }]}
            >
              <Tx size={16} w={500} c={isDark(ph) ? C.ink : ph === 'locked' ? C.ter : ph === 'declined' ? C.sec : C.text} lines={1}>
                {label(ph)}
              </Tx>
            </Animated.View>
          </RA.View>
        ))}
        {phase !== 'declined' ? (
          <RA.View pointerEvents="none" style={[{ position: 'absolute', left: 4, top: 3 }, knobStyle]}>
            <Animated.View style={{ opacity: unlock.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }}>
              <Knob size={KNOB}>
                <View style={{ width: 26, height: 26 }}>
                  {shownFaces.map((ph) => {
                    const cur = ph === phase;
                    return (
                      <Animated.View
                        key={ph}
                        style={[
                          StyleSheet.absoluteFill,
                          { alignItems: 'center', justifyContent: 'center', opacity: cur ? swap : fadeOut, transform: [{ scale: swap.interpolate({ inputRange: [0, 1], outputRange: cur ? [0.7, 1] : [1, 0.7] }) }] },
                        ]}
                      >
                        {icon(ph)}
                      </Animated.View>
                    );
                  })}
                </View>
              </Knob>
            </Animated.View>
          </RA.View>
        ) : null}
        {!reduce && phase === 'ready' ? <Shimmer /> : null}
      </View>
    </GestureDetector>
  );
}

/** Доля дорожки, после которой отпущенная ручка подписывает. */
const PASS = 0.7;
const SOFT_OUT = Easing.bezier(0.22, 1, 0.36, 1);
/** Резиновое сопротивление: чем дальше за край, тем туже (не больше lim). */
const rubberBand = (d: number, lim: number) => {
  'worklet';
  return (1 - 1 / ((d * 0.5) / lim + 1)) * lim;
};
const CHECK = ['M5 12.5l4.5 4.5L19 7.5'];
/** Печать: круг с галочкой — «подпись готова». */
const SEAL = ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M8.5 12.2l2.4 2.4 4.6-4.8'];
const LOCK = ['M7 11h10a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 17 20H7a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 7 11z', 'M8.5 11V8.5a3.5 3.5 0 0 1 7 0V11'];

function Spinner() {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: NATIVE }));
    a.start();
    return () => a.stop();
  }, [v]);
  return (
    <Animated.View style={{ transform: [{ rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Circle cx={12} cy={12} r={8} stroke="rgba(4,18,12,.2)" strokeWidth={2.4} fill="none" />
        <Path d="M12 4a8 8 0 0 1 8 8" stroke={C.ink} strokeWidth={2.4} strokeLinecap="round" fill="none" />
      </Svg>
    </Animated.View>
  );
}

/** Лёгкий перелив по дорожке, когда можно подписывать. */
function Shimmer() {
  const v = useRef(new Animated.Value(0)).current;
  const active = useActive();
  useEffect(() => {
    if (!active) return;
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }), Animated.delay(600)]));
    a.start();
    return () => a.stop();
  }, [v, active]);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 34, overflow: 'hidden' }]}>
      <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, width: 90, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-90, 420] }) }] }}>
        <LinearGradient colors={['rgba(255,255,255,0)', 'rgba(255,255,255,.08)', 'rgba(255,255,255,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </View>
  );
}
