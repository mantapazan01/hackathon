/**
 * Чат вырастает из виджета (Reanimated, всё в UI-потоке — не дёргается, пока лента грузится):
 * — плашка «Спросите или поручите» растягивается рамкой на весь экран, банк под ней отступает вглубь и темнеет;
 * — надпись плашки гаснет сразу, чат проявляется внутри рамки, стоя на своём месте (рамка его «открывает»);
 * — шарик Фина отдельной пружиной перелетает с плашки к приветствию, вырастает и мягко «садится» с лёгким
 *   перелётом;
 * — при закрытии (× или смахивание вниз) всё в обратном порядке, и под рамкой оказывается настоящий виджет.
 *
 * Рамка и чат внутри неё двигаются только свойствами раскладки (left/top/width/height) в одном кадре — так
 * содержимое не дрожит относительно рамки. Шарик и банк — только трансформациями.
 */
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import RA, { Easing, Extrapolation, interpolate, makeMutable, useAnimatedStyle, withDelay, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Tx, C } from './kit';
import { Fin } from './fin';
import { TealFill } from './light';
import type { LaunchOrigin, Rect } from './launch';

const WEB = Platform.OS === 'web';
// рамка — неторопливо (≈1,1 с), без отскока, с долгой мягкой посадкой; шарик — чуть позже рамки и с лёгким перелётом
const FRAME_IN = { duration: 1100, easing: Easing.bezier(0.3, 0.1, 0.1, 1) };
const ORB_IN = { duration: 760, dampingRatio: 0.78 };
const ORB_DELAY = 90;
const OUT = { duration: 540, easing: Easing.bezier(0.4, 0, 0.2, 1) };
const SETTLE = { duration: 380, dampingRatio: 0.9 };
// скругление экрана в конце: на телефоне — как углы дисплея, в вебе — прямой край рамки телефона
const R_END = WEB ? 0 : 44;

/**
 * Чат открыт один, поэтому состояние раскрытия общее: по нему банк под чатом отступает вглубь (useDepth).
 * P — раскрытие рамки 0…1, Q — полёт шарика 0…1, Y — насколько чат смахнули вниз (пт).
 */
const P = makeMutable(0);
const Q = makeMutable(0);
const Y = makeMutable(0);

/** Новый чат начинает с нуля; ушедший — возвращает банк на место. */
export function resetMorph() {
  P.value = 0;
  Q.value = 0;
  Y.value = 0;
}

export function useMorph() {
  const open = (done: () => void) => {
    P.value = withTiming(1, FRAME_IN);
    Q.value = withDelay(
      ORB_DELAY,
      withSpring(1, ORB_IN, (f) => {
        if (f) scheduleOnRN(done);
      }),
    );
  };
  // собирается обратно в плашку откуда угодно — в том числе с середины смахивания
  const close = (done: () => void) => {
    Y.value = withTiming(0, OUT);
    Q.value = withTiming(0, OUT);
    P.value = withTiming(0, OUT, (f) => {
      if (f) scheduleOnRN(done);
    });
  };
  const reset = resetMorph;
  const jump = (v: number) => {
    P.value = v;
    Q.value = v;
  };
  const drag = (dy: number) => {
    Y.value = Math.max(0, dy);
  };
  const settle = () => {
    Y.value = withSpring(0, SETTLE);
  };
  return { open, close, reset, jump, drag, settle };
}

/** Банк под чатом: пока чат раскрывается из виджета, раздел чуть уменьшается и скругляется — уходит вглубь. */
export function useDepth() {
  return useAnimatedStyle(() => {
    const d = Math.max(0, P.value) * interpolate(Y.value, [0, 600], [1, 0], Extrapolation.CLAMP);
    return { transform: [{ scale: 1 - 0.06 * d }], borderRadius: 40 * Math.min(1, d * 3) };
  });
}

/**
 * box — экран чата в координатах окна (null — ещё не замерен: чат скрыт), fin — место Фина над приветствием
 * (null — приветствия нет, лента уже идёт: шарик растворяется), flying — летит ли шарик (пока летит, Фин
 * над приветствием скрыт, его рисует этот слой).
 */
export function Morph({ origin, box, fin, flying, children }: { origin: LaunchOrigin; box: Rect | null; fin: Rect | null; flying: boolean; children: ReactNode }) {
  const W = box?.w ?? 0;
  const H = box?.h ?? 0;
  const r0 = box ? { x: origin.rect.x - box.x, y: origin.rect.y - box.y, w: origin.rect.w, h: origin.rect.h } : { x: 0, y: 0, w: 0, h: 0 };
  const R0 = origin.radius;
  const ready = !!box;
  const o0 = box ? { x: origin.orb.x - box.x, y: origin.orb.y - box.y, s: origin.orb.w } : { x: 0, y: 0, s: 1 };
  const f1 = box && fin ? { x: fin.x - box.x, y: fin.y - box.y, s: fin.w } : null;

  // банк под чатом темнеет; смахивают вниз — светлеет
  const dim = useAnimatedStyle(() => ({ opacity: ready ? interpolate(P.value, [0, 1], [0, 0.5], Extrapolation.CLAMP) * interpolate(Y.value, [0, H || 1], [1, 0.1], Extrapolation.CLAMP) : 0 }));
  // рамка: от плашки до всего экрана
  const frame = useAnimatedStyle(() => {
    if (!ready) return { left: 0, top: 0, width: W || 1, height: H || 1, borderRadius: 0, opacity: 0, transform: [{ translateY: 0 }] };
    const t = Math.min(1, Math.max(0, P.value));
    const pulled = interpolate(Y.value, [0, 80], [0, 1], Extrapolation.CLAMP);
    return {
      left: r0.x * (1 - t),
      top: r0.y * (1 - t),
      width: r0.w + (W - r0.w) * t,
      height: r0.h + (H - r0.h) * t,
      borderRadius: Math.max(interpolate(t, [0, 1], [R0, R_END]), 32 * pulled),
      transform: [{ translateY: Y.value }],
      opacity: 1,
    };
  });
  // чат внутри рамки стоит на своём месте экрана: рамка сдвинута — чат сдвинут обратно (в том же кадре раскладки)
  const inner = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, P.value));
    return { left: -r0.x * (1 - t), top: -r0.y * (1 - t) };
  });
  // чат проявляется, пока рамка дорастает; без сдвига — Фин над приветствием стоит ровно там, куда летит шарик
  const content = useAnimatedStyle(() => ({ opacity: interpolate(P.value, [0.35, 0.95], [0, 1], Extrapolation.CLAMP) }));
  // фон рамки нужен, пока чат прозрачный; раскрылись — гаснет (при смахивании под чатом виден банк)
  const backdrop = useAnimatedStyle(() => ({ opacity: interpolate(P.value, [0, 0.85, 1], [1, 1, 0], Extrapolation.CLAMP) }));
  const skin = useAnimatedStyle(() => ({ opacity: interpolate(P.value, [0, 0.3], [1, 0], Extrapolation.CLAMP) }));
  // шарик Фина: с плашки к приветствию дугой, вырастая до его размера; приветствия нет — тает, поднимаясь
  const orb = useAnimatedStyle(() => {
    const q = Q.value;
    if (!f1) {
      const k = interpolate(q, [0, 0.6], [0, 1], Extrapolation.CLAMP);
      return { opacity: 1 - k, transform: [{ translateX: o0.x }, { translateY: o0.y - 40 * k + Y.value }, { scale: 1 - 0.3 * k }] };
    }
    const ax = o0.x + o0.s / 2;
    const ay = o0.y + o0.s / 2;
    const cx = ax + (f1.x + f1.s / 2 - ax) * q;
    const cy = ay + (f1.y + f1.s / 2 - ay) * q - Math.sin(Math.PI * Math.min(1, q)) * 60;
    const k = 1 + (f1.s / o0.s - 1) * q;
    return { opacity: 1, transform: [{ translateX: cx - o0.s / 2 }, { translateY: cy - o0.s / 2 + Y.value }, { scale: k }] };
  });

  return (
    <View style={StyleSheet.absoluteFill}>
      <RA.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#010607' }, dim]} />
      <RA.View style={[{ position: 'absolute', overflow: 'hidden' }, frame]}>
        <RA.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdrop]}>
          <LinearGradient colors={['#0E4C52', '#082B2F', '#03090A']} locations={[0, 0.4, 1]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={StyleSheet.absoluteFill} />
        </RA.View>
        <RA.View style={[{ position: 'absolute', width: W || '100%', height: H || '100%' }, inner]}>
          <RA.View style={[StyleSheet.absoluteFill, content]}>{children}</RA.View>
        </RA.View>
        {/* в первый миг рамка — это сам виджет: та же заливка и надпись; шарик рисует слой ниже */}
        {origin.kind === 'bar' && ready ? (
          <RA.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: r0.w, height: r0.h, borderRadius: R0, overflow: 'hidden', justifyContent: 'center', paddingLeft: 22, paddingRight: r0.h + 6 }, skin]}>
            <TealFill radius={R0} cx={0.88} cy={0.5} />
            <Tx size={17} w={500} c="#fff" lines={1}>
              {origin.title ?? ''}
            </Tx>
            {origin.sub ? (
              <Tx size={13} c={C.mint} lines={1}>
                {origin.sub}
              </Tx>
            ) : null}
          </RA.View>
        ) : null}
      </RA.View>
      {flying && ready ? (
        <RA.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: o0.s, height: o0.s }, orb]}>
          <Fin size={o0.s} />
        </RA.View>
      ) : null}
    </View>
  );
}
