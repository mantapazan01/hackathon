/**
 * Фин перетекает между разделами банка: на главной он живёт в плашке «Спросите или поручите», в «Документах»
 * и «Инфо» — в круглой кнопке в правом нижнем углу. При переходе по меню шарик не исчезает и не появляется
 * заново, а перепрыгивает: приседает, отталкивается (волна), летит дугой, вытягиваясь по ходу движения, с хвостом
 * из капель и довольными глазами ^^, плюхается на место — сплющивается, отпружинивает, по месту посадки идёт волна.
 *
 * Как устроено: у каждого места Фина есть ключ (useDock). Раздел, который уходит, запоминает, где был его
 * шарик; раздел, который пришёл, прячет свой шарик, замеряет место и просит слой полёта (FinFlight, рисуется
 * один раз в app/bank/_layout) перенести шарик. Сел — настоящий шарик проявляется, слой полёта гаснет.
 * Без пары (пришли не с другого места Фина) — шарик просто на месте.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import * as Haptics from 'expo-haptics';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import RA, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Fin, type FinMood } from './fin';
import { useReducedMotion } from './motion';
import type { Rect } from './launch';

const NATIVE = Platform.OS !== 'web';
const PAIR_MS = 1200; // уход и приход дальше друг от друга — это уже не один переход
// присед перед прыжком, неторопливый полёт дугой и пружинная посадка
const PRE_MS = 120;
const TRAVEL = { duration: 680, easing: Easing.bezier(0.45, 0.05, 0.25, 1) };
const LAND = { duration: 360, dampingRatio: 0.42 };

type Measurable = { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void };
type Flight = { from: Rect; to: Rect; land: () => void };

let leaving: { key: string; at: number; rect: Promise<Rect | null>; hide: () => void } | null = null;
let fly: ((f: Flight) => void) | null = null;

const measureOnce = (m: Measurable | null) =>
  new Promise<Rect | null>((resolve) => {
    if (!m) return resolve(null);
    m.measureInWindow((x, y, w, h) => resolve(w > 0 && h > 0 ? { x, y, w, h } : null));
  });

/** Раздел мог только что смонтироваться (вкладки ленивые): ждём раскладку несколько кадров. */
async function measureSoon(ref: RefObject<Measurable | null>): Promise<Rect | null> {
  for (let i = 0; i < 12; i++) {
    const r = await measureOnce(ref.current);
    if (r) return r;
    await new Promise((res) => requestAnimationFrame(() => res(null)));
  }
  return null;
}

/**
 * Место Фина в разделе. Возвращает прозрачность для обёртки шарика: 0, пока к нему летит шарик с прошлого места.
 */
export function useDock(key: string | null, ref: RefObject<ComponentRef<typeof View> | null>) {
  const vis = useRef(new Animated.Value(1)).current;
  const reduce = useReducedMotion();
  useFocusEffect(
    useCallback(() => {
      if (!key) return;
      const show = () => Animated.timing(vis, { toValue: 1, duration: 220, useNativeDriver: NATIVE }).start();
      const prev = leaving;
      if (prev && prev.key !== key && Date.now() - prev.at < PAIR_MS && fly && !reduce) {
        vis.setValue(0);
        void Promise.all([prev.rect, measureSoon(ref as RefObject<Measurable | null>)]).then(([from, to]) => {
          if (!from || !to || !fly) return show();
          prev.hide();
          fly({ from, to, land: show });
        });
      } else vis.setValue(1);
      leaving = null;
      return () => {
        // уходим: запомнить, где был шарик (экран ещё на месте — замер честный)
        leaving = { key, at: Date.now(), rect: measureOnce(ref.current as Measurable | null), hide: () => vis.setValue(0) };
      };
    }, [key, ref, vis, reduce]),
  );
  return vis;
}

/** Слой полёта: один на банк, поверх разделов и меню. */
export function FinFlight() {
  const root = useRef<ComponentRef<typeof View>>(null);
  const [f, setF] = useState<(Flight & { ox: number; oy: number }) | null>(null);
  const [mood, setMood] = useState<FinMood>('happy');
  const t = useSharedValue(0); // путь 0…1
  const pre = useSharedValue(0); // присед перед прыжком
  const land = useSharedValue(0); // приземление: сплющился и отпружинил
  const ring = useSharedValue(0); // волна на месте посадки
  const lift = useSharedValue(0); // волна на месте взлёта
  useEffect(() => {
    fly = (next) => {
      // свои координаты окна: в вебе банк сидит в рамке телефона
      root.current?.measureInWindow((ox, oy) => {
        t.value = 0;
        pre.value = 0;
        land.value = 0;
        ring.value = 0;
        lift.value = 0;
        setMood('happy');
        setF({ ...next, ox, oy });
      });
    };
    return () => {
      fly = null;
    };
  }, [t, pre, land, ring, lift]);
  useEffect(() => {
    if (!f) return;
    const done = () => {
      f.land();
      setTimeout(() => setF((cur) => (cur === f ? null : cur)), 260);
    };
    const touchdown = () => {
      setMood('idle');
      if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
    };
    if (NATIVE) void Haptics.selectionAsync().catch(() => undefined);
    // 1) присел — 2) оттолкнулся (волна на старте) и полетел дугой — 3) плюхнулся, сплющился, отпружинил, волна
    pre.value = withSequence(withTiming(1, { duration: PRE_MS, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 220, easing: Easing.out(Easing.back(2)) }));
    lift.value = withDelay(PRE_MS - 20, withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
    t.value = withDelay(
      PRE_MS - 30,
      withTiming(1, TRAVEL, (ok) => {
        if (!ok) return;
        scheduleOnRN(touchdown);
        ring.value = withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) });
        land.value = withSequence(
          withTiming(1, { duration: 90, easing: Easing.out(Easing.quad) }),
          withSpring(0, LAND, (ok2) => {
            if (ok2) scheduleOnRN(done);
          }),
        );
      }),
    );
  }, [f, t, pre, land, ring, lift]);

  const a = f ? { x: f.from.x - f.ox + f.from.w / 2, y: f.from.y - f.oy + f.from.h / 2, s: f.from.w } : { x: 0, y: 0, s: 1 };
  const b = f ? { x: f.to.x - f.ox + f.to.w / 2, y: f.to.y - f.oy + f.to.h / 2, s: f.to.w } : { x: 0, y: 0, s: 1 };
  // дуга: шарик взмывает над прямой и падает на место
  const c = { x: (a.x + b.x) / 2 + (b.x - a.x) * 0.1, y: Math.min(a.y, b.y) - 110 };

  // точка пути, направление и размер в момент u (0…1)
  const at = (u: number) => {
    'worklet';
    const v = Math.min(1, Math.max(0, u));
    const x = (1 - v) * (1 - v) * a.x + 2 * (1 - v) * v * c.x + v * v * b.x;
    const y = (1 - v) * (1 - v) * a.y + 2 * (1 - v) * v * c.y + v * v * b.y;
    const dx = 2 * (1 - v) * (c.x - a.x) + 2 * v * (b.x - c.x);
    const dy = 2 * (1 - v) * (c.y - a.y) + 2 * v * (b.y - c.y);
    return { x, y, ang: Math.atan2(dy, dx), k: 1 + (b.s / a.s - 1) * v };
  };

  const orb = useAnimatedStyle(() => {
    const u = t.value;
    const p = at(u);
    // в полёте капля вытягивается вдоль направления движения; присед и посадка — сплющивание по вертикали
    const s = Math.sin(Math.PI * u) * 0.22;
    const squash = pre.value * 0.16 + land.value * 0.2;
    return {
      transform: [
        { translateX: p.x - a.s / 2 },
        { translateY: p.y - a.s / 2 + (pre.value * 0.08 + land.value * 0.1) * a.s * p.k },
        { scale: p.k },
        { rotate: `${p.ang}rad` },
        { scaleX: 1 + s },
        { scaleY: 1 - s * 0.55 },
        { rotate: `${-p.ang}rad` },
        { scaleX: 1 + squash * 0.9 },
        { scaleY: 1 - squash },
      ],
    };
  });
  // хвост из капель: те же точки пути, чуть позади, меньше и прозрачнее
  const drop = (i: number) =>
    useAnimatedStyle(() => {
      const u = t.value - 0.055 * (i + 1);
      const p = at(u);
      const live = u > 0 && t.value < 1 ? Math.sin(Math.PI * Math.min(1, Math.max(0, u))) : 0;
      const d = a.s * p.k * (0.42 - i * 0.09);
      return { opacity: live * (0.55 - i * 0.13), width: d, height: d, borderRadius: d / 2, transform: [{ translateX: p.x - d / 2 }, { translateY: p.y - d / 2 }] };
    });
  const drops = [drop(0), drop(1), drop(2), drop(3)];
  const wave = (v: typeof ring, x: number, y: number, size: number, grow: number) =>
    useAnimatedStyle(() => ({
      opacity: v.value > 0 && v.value < 1 ? 0.6 * (1 - v.value) : 0,
      transform: [{ translateX: x - size / 2 }, { translateY: y - size / 2 }, { scale: 0.7 + grow * v.value }],
    }));
  const ringIn = wave(ring, b.x, b.y, b.s, 1.1);
  const ringOut = wave(lift, a.x, a.y, a.s, 0.9);

  return (
    <View ref={root} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {f ? (
        <>
          <RA.View style={[styles.ring, { width: a.s, height: a.s, borderRadius: a.s / 2 }, ringOut]} />
          <RA.View style={[styles.ring, { width: b.s, height: b.s, borderRadius: b.s / 2 }, ringIn]} />
          {drops.map((st, i) => (
            <RA.View key={i} style={[styles.drop, st]} />
          ))}
          <RA.View style={[{ position: 'absolute', left: 0, top: 0, width: a.s, height: a.s }, orb]}>
            <Fin size={a.s} mood={mood} still />
          </RA.View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', left: 0, top: 0, borderWidth: 2, borderColor: 'rgba(87,230,196,.9)', backgroundColor: 'rgba(87,230,196,.08)' },
  drop: { position: 'absolute', left: 0, top: 0, backgroundColor: '#3FCDB2', shadowColor: '#57E6C4', shadowOpacity: 0.6, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
});
