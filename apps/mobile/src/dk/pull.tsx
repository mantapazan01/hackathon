/**
 * Потянуть вниз — обновить, с Фином.
 *
 * Тянешь ленту вниз — тёмная шапка тянется следом (сверху у содержимого бирюзовое продолжение), из-под неё
 * скатывается Фин: сначала «дремлет» (— —), на пороге открывает глаза (▮ ▮) и даёт лёгкий отклик вибрацией.
 * Отпустил за порогом — лента встаёт на полку, Фин оглядывается (▮ ▯), вокруг бежит пунктир; данные пришли —
 * Фин доволен (^ ^), лента мягко возвращается.
 *
 * Телефон: отступ берётся из родного «пружинящего» прокручивания iOS (contentOffset < 0), всё на нативном драйвере.
 * Веб: пружины нет — то же самое жестом (мышь или палец), когда лента в самом верху.
 */
import * as Haptics from 'expo-haptics';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Animated, Easing, PanResponder, Platform, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { Fin, type FinMood } from './fin';
import { useFrame } from './kit';

const NATIVE = Platform.OS !== 'web';
const TH = 76; // порог: дальше — обновляем
const HOLD = 112; // высота «полки», пока обновляется
const FIN = 56;
const GLOW = FIN + 64;
const GLOW_L = FIN + 110;
type GlowStop = [string, string, number];
const GLOW_STOPS_DARK: GlowStop[] = [
  ['0', '#7FF2D6', 0.55],
  ['0.45', '#57E6C4', 0.22],
  ['1', '#57E6C4', 0],
];
const GLOW_STOPS_LIGHT: GlowStop[] = [
  ['0', '#FFFFFF', 1],
  ['0.42', '#FFFFFF', 0.92],
  ['0.62', '#E6FBF5', 0.6],
  ['0.8', '#B9F1E1', 0.25],
  ['1', '#B9F1E1', 0],
];
const MIN_MS = 900; // обновление не короче — иначе анимация мелькает

/** Насколько лента оттянута (для шва в фоне шапки). */
const PullCtx = createContext<Animated.AnimatedAddition | null>(null);

/**
 * Шов между продолжением и шапкой. Ставится внутрь фона тёмной шапки (над заливкой, под текстом): верх шапки
 * светлее из-за свечения, и сплошное продолжение давало полосу. Пока лента оттянута, верх шапки плавно уходит
 * в цвет продолжения; в покое невидим — шапка как в макете.
 */
export function PullSeam({ tint, height = 170 }: { tint: string; height?: number }) {
  const P = useContext(PullCtx);
  if (!P) return null;
  const op = P.interpolate({ inputRange: [0, 24], outputRange: [0, 1], extrapolate: 'clamp' });
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, height, opacity: op }}>
      <LinearGradient colors={[tint, hexA(tint, 0.55), hexA(tint, 0)]} locations={[0, 0.45, 1]} style={{ flex: 1 }} />
    </Animated.View>
  );
}

type Phase = 'rest' | 'pull' | 'armed' | 'load' | 'done';
const MOOD: Record<Phase, FinMood> = { rest: 'calm', pull: 'calm', armed: 'idle', load: 'think', done: 'happy' };

/** Резиновое сопротивление для веба: чем дальше тянешь, тем туже. */
const rubber = (d: number, lim = 220) => (1 - 1 / ((d * 0.55) / lim + 1)) * lim;

export function PullScroll({
  onRefresh,
  children,
  tint = '#0E4C52',
  gap,
  keyboardShouldPersistTaps,
  contentContainerStyle,
}: {
  onRefresh: () => Promise<unknown>;
  children: ReactNode;
  /** Цвет продолжения тёмной шапки над содержимым; null — светлый экран, сверху просто фон экрана. */
  tint?: string | null;
  /**
   * Где открывается щель для Фина в покое (координаты макета, без dy): [низ неподвижного над лентой, верх ленты].
   * По умолчанию — от подписи «Прототип · …» до первой строки тёмной шапки (56). Светлые разделы с кнопками
   * поверх ленты: [100, 110] — под кнопками, над заголовком.
   */
  gap?: [number, number];
  keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const { dy } = useFrame();
  const [phase, setPhase] = useState<Phase>('rest');
  const ph = useRef<Phase>('rest');
  const go = (p: Phase) => {
    ph.current = p;
    setPhase(p);
  };

  const scrollY = useRef(new Animated.Value(0)).current; // родной отступ (iOS: < 0 при оттягивании)
  const drag = useRef(new Animated.Value(0)).current; // веб: оттягивание жестом
  const hold = useRef(new Animated.Value(0)).current; // полка на время обновления
  const spin = useRef(new Animated.Value(0)).current;
  const top = useRef(0); // веб: текущая прокрутка
  const pulled = useRef(0); // веб: текущее оттягивание

  const elastic = NATIVE ? scrollY.interpolate({ inputRange: [-400, 0], outputRange: [400, 0], extrapolate: 'clamp' }) : drag;
  const P = Animated.add(elastic, hold); // насколько лента сейчас ниже своего места

  // оттягивание пересекло порог — Фин открывает глаза
  const track = (d: number) => {
    const p = ph.current;
    if (p === 'load' || p === 'done') return;
    const next: Phase = d >= TH ? 'armed' : d > 2 ? 'pull' : 'rest';
    if (next === p) return;
    if (next === 'armed' && NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    go(next);
  };

  const start = () => {
    go('load');
    if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Animated.spring(hold, { toValue: HOLD, damping: 18, stiffness: 190, mass: 0.9, useNativeDriver: true }).start();
    if (!NATIVE) Animated.spring(drag, { toValue: 0, damping: 18, stiffness: 190, mass: 0.9, useNativeDriver: true }).start();
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    const t0 = Date.now();
    void onRefresh()
      .catch(() => undefined)
      .then(() => new Promise((r) => setTimeout(r, Math.max(0, MIN_MS - (Date.now() - t0)))))
      .then(() => {
        loop.stop();
        go('done');
        if (NATIVE) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setTimeout(() => {
          Animated.spring(hold, { toValue: 0, damping: 20, stiffness: 170, mass: 1, useNativeDriver: true }).start(() => go('rest'));
        }, 650);
      });
  };

  // один обработчик на всё время жизни: смена фазы не переподключает нативную анимацию прокрутки
  const trackRef = useRef(track);
  trackRef.current = track;
  const onScroll = useRef(
    Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
      useNativeDriver: true,
      listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const y = e.nativeEvent.contentOffset.y;
        top.current = y;
        if (NATIVE) trackRef.current(-y);
      },
    }),
  ).current;
  const onEndDrag = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (NATIVE && -e.nativeEvent.contentOffset.y >= TH && ph.current !== 'load' && ph.current !== 'done') start();
  };

  // веб: жест вниз, когда лента в самом верху
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) => !NATIVE && top.current <= 0 && g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx) * 1.3 && ph.current !== 'load' && ph.current !== 'done',
      onPanResponderMove: (_e, g) => {
        const d = rubber(Math.max(0, g.dy));
        pulled.current = d;
        drag.setValue(d);
        track(d);
      },
      onPanResponderRelease: () => {
        if (pulled.current >= TH) start();
        else {
          go('rest');
          Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 220, useNativeDriver: true }).start();
        }
        pulled.current = 0;
      },
      onPanResponderTerminate: () => {
        pulled.current = 0;
        go('rest');
        Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 220, useNativeDriver: true }).start();
      },
    }),
  ).current;

  // Фин посередине щели между подписью «Прототип · …» (низ ≈ 32) и сдвинутой шапкой (верх строки ≈ 56 + P):
  // центр = 44 + P/2; скатывается с поворотом, растёт до порога
  const finY = P.interpolate({ inputRange: [0, 600], outputRange: [0, 300], extrapolate: 'clamp' });
  const finScale = P.interpolate({ inputRange: [0, TH, TH + 80, 400], outputRange: [0.45, 1, 1.1, 1.14], extrapolate: 'clamp' });
  const finOp = P.interpolate({ inputRange: [10, 40], outputRange: [0, 1], extrapolate: 'clamp' });
  const roll = P.interpolate({ inputRange: [0, TH], outputRange: ['-150deg', '0deg'], extrapolate: 'clamp' });
  const glow = P.interpolate({ inputRange: [TH * 0.6, TH, 300], outputRange: [0, 0.9, 1], extrapolate: 'clamp' });
  const ring = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const R = FIN / 2 + 7;
  // низ подписи «Прототип · …» (kit Caption: веб 30, телефон 44 + dy; строка ≈ 14) и верх первой строки шапки (56 + dy + P):
  // центр Фина — посередине щели: (низ подписи + 56 + dy) / 2 + P / 2
  const capBottom = NATIVE ? 58 + dy : 44;
  const light = !tint;
  const finCenter = gap ? (gap[0] + gap[1]) / 2 + dy : (capBottom + 56 + dy) / 2;

  return (
    <View style={{ flex: 1 }} {...(NATIVE ? null : pan.panHandlers)}>
      <Animated.ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollEndDrag={onEndDrag}
        alwaysBounceVertical
      >
        <Animated.View style={{ transform: [{ translateY: NATIVE ? hold : P }] }}>
          {/* продолжение тёмной шапки вверх — видно, пока лента оттянута */}
          {tint ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: -800, height: 800, backgroundColor: tint }} /> : null}
          <PullCtx.Provider value={P}>{children}</PullCtx.Provider>
        </Animated.View>
      </Animated.ScrollView>

      <Animated.View
        pointerEvents="none"
        style={{ position: 'absolute', left: 0, right: 0, top: finCenter - FIN / 2, alignItems: 'center', opacity: finOp, transform: [{ translateY: finY }] }}
      >
        <Animated.View style={{ width: FIN, height: FIN, alignItems: 'center', justifyContent: 'center', transform: [{ scale: finScale }] }}>
          {/* свечение за Фином (мягкое, без края), разгорается к порогу: на тёмной шапке — мятное,
              на светлом экране — сияющее белое с мятной каймой, чтобы бирюзовый шар не терялся */}
          <Animated.View style={{ position: 'absolute', width: light ? GLOW_L : GLOW, height: light ? GLOW_L : GLOW, opacity: glow }}>
            <Svg width={light ? GLOW_L : GLOW} height={light ? GLOW_L : GLOW}>
              <Defs>
                <RadialGradient id="pullGlow" cx="50%" cy="50%" r="50%">
                  {(light ? GLOW_STOPS_LIGHT : GLOW_STOPS_DARK).map(([o, c, a]) => (
                    <Stop key={o} offset={o} stopColor={c} stopOpacity={a} />
                  ))}
                </RadialGradient>
              </Defs>
              <Circle cx={(light ? GLOW_L : GLOW) / 2} cy={(light ? GLOW_L : GLOW) / 2} r={(light ? GLOW_L : GLOW) / 2} fill="url(#pullGlow)" />
            </Svg>
          </Animated.View>
          {/* пунктир бежит по кругу, пока обновляется */}
          {phase === 'load' ? (
            <Animated.View style={{ position: 'absolute', width: R * 2 + 4, height: R * 2 + 4, transform: [{ rotate: ring }] }}>
              <Svg width={R * 2 + 4} height={R * 2 + 4}>
                <Circle cx={R + 2} cy={R + 2} r={R} stroke="#57E6C4" strokeOpacity={0.85} strokeWidth={2.2} strokeLinecap="round" strokeDasharray={`${R * 1.4} ${R * 4.9}`} fill="none" />
              </Svg>
            </Animated.View>
          ) : null}
          <Animated.View style={[light ? styles.liftLight : styles.lift, { borderRadius: FIN / 2, transform: [{ rotate: roll }] }]}>
            <Fin size={FIN} mood={MOOD[phase]} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // тёмная тень под шаром — Фин «висит» над шапкой
  lift: { shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } },
  // на светлом — мягкая бирюзовая тень, не грязное пятно
  liftLight: { shadowColor: '#0B4A4F', shadowOpacity: 0.32, shadowRadius: 16, shadowOffset: { width: 0, height: 10 } },
});

/** #RRGGBB + прозрачность → rgba(): градиенту нужен тот же цвет с прозрачностью, иначе к краю он сереет. */
function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
