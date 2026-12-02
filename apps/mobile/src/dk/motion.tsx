/**
 * Плавные элементы интерфейса: раскрытие длинных блоков, выезд плашки сверху, отметка замечания с прорисовкой галочки.
 * Все кривые мягкие (без резкого старта и остановки); «уменьшить движение» — без анимации, сразу конечное состояние.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { C, Ico, P, Tap, Tx } from './kit';

const NATIVE = Platform.OS !== 'web';
export const SOFT = Easing.bezier(0.22, 1, 0.36, 1); // мягкий выход
export const SILK = Easing.bezier(0.65, 0, 0.35, 1); // мягко в обе стороны

/** Число из Animated.Value для свойств SVG (анимированные SVG-компоненты в вебе сыплют предупреждениями). */
export function useNum(v: Animated.Value, init: number): number {
  const [n, setN] = useState(init);
  useEffect(() => {
    const id = v.addListener(({ value }) => setN(value));
    return () => v.removeListener(id);
  }, [v]);
  return n;
}

/** Включено ли «уменьшить движение». */
export function useReducedMotion(): boolean {
  const [r, setR] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setR);
  }, []);
  return r;
}

/**
 * Раскрытие: высота плавно растёт от 0 до высоты содержимого, содержимое проявляется и чуть опускается на место.
 * Свёрнутое содержимое не держится в дереве — раскрыли впервые, тогда и строится.
 */
export function Expand({ open, children, ms = 560 }: { open: boolean; children: ReactNode; ms?: number }) {
  const h = useRef(new Animated.Value(0)).current;
  const a = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(open);
  const [full, setFull] = useState(0);
  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);
  useEffect(() => {
    if (!mounted || !full) return;
    Animated.parallel([
      Animated.timing(h, { toValue: open ? full : 0, duration: open ? ms : ms * 0.75, easing: open ? SOFT : SILK, useNativeDriver: false }),
      Animated.timing(a, { toValue: open ? 1 : 0, duration: open ? ms * 1.1 : ms * 0.5, delay: open ? 80 : 0, easing: open ? SOFT : SILK, useNativeDriver: false }),
    ]).start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
  }, [open, full, mounted, h, a, ms]);
  if (!mounted) return null;
  return (
    <Animated.View style={{ height: h, overflow: 'hidden' }}>
      <Animated.View
        style={{ position: 'absolute', left: 0, right: 0, top: 0, opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }] }}
        onLayout={(e) => setFull(Math.ceil(e.nativeEvent.layout.height))}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/** Кнопка «Показать ещё / Свернуть»: стрелка плавно поворачивается. */
export function MoreToggle({ open, more, onPress, style }: { open: boolean; more: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const r = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(r, { toValue: open ? 1 : 0, duration: 420, easing: SOFT, useNativeDriver: NATIVE }).start();
  }, [open, r]);
  return (
    <Tap onPress={onPress} label={open ? 'Свернуть' : more} scale={0.97} style={[{ alignSelf: 'flex-start' }, style]}>
      <View style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Tx size={14} w={500} c={C.mint}>
          {open ? 'Свернуть' : more}
        </Tx>
        <Animated.View style={{ transform: [{ rotate: r.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}>
          <Ico d={P.down} size={14} c={C.mint} sw={2.2} />
        </Animated.View>
      </View>
    </Tap>
  );
}

/**
 * Плашка, которая выезжает сверху: место под неё раскрывается по высоте (лента не прыгает), сама она опускается
 * и проявляется. Когда show выключили — уезжает вверх и схлопывается; последнее содержимое держится до конца ухода.
 */
export function SlideDown({ show, height, children }: { show: boolean; height: number; children: ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  const [kept, setKept] = useState<ReactNode>(show ? children : null);
  useEffect(() => {
    if (show) setKept(children);
  }, [show, children]);
  useEffect(() => {
    Animated.spring(v, { toValue: show ? 1 : 0, damping: show ? 22 : 26, stiffness: show ? 120 : 180, mass: 1, useNativeDriver: false }).start(({ finished }) => {
      if (finished && !show) setKept(null);
    });
  }, [show, v]);
  if (!kept) return null;
  return (
    <Animated.View style={{ height: v.interpolate({ inputRange: [0, 1], outputRange: [0, height], extrapolate: 'clamp' }), overflow: 'visible' }}>
      <Animated.View
        style={{
          opacity: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }),
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-26, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
        }}
      >
        {kept}
      </Animated.View>
    </Animated.View>
  );
}

const CHECK = 'M6.5 12.4l3.6 3.6L17.6 8.4';
const CHECK_LEN = 17;

/**
 * Отметка замечания «Прочитал»: касание мягко «вдавливает» строку; кружок наполняется мятным с лёгким
 * пружинным выдохом, галочка прорисовывается штрихом, подложка строки тает. Снять отметку — всё обратно.
 */
export function AckRow({ on, text, onPress, disabled }: { on: boolean; text: string; onPress: () => void; disabled?: boolean }) {
  const v = useRef(new Animated.Value(on ? 1 : 0)).current; // заливка кружка, подложка
  const d = useRef(new Animated.Value(on ? 1 : 0)).current; // прорисовка галочки
  const first = useRef(true);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduce) {
      v.setValue(on ? 1 : 0);
      d.setValue(on ? 1 : 0);
      return;
    }
    if (on) {
      if (NATIVE) void Haptics.selectionAsync();
      Animated.parallel([
        Animated.spring(v, { toValue: 1, damping: 14, stiffness: 160, mass: 0.9, useNativeDriver: false }),
        Animated.timing(d, { toValue: 1, duration: 420, delay: 140, easing: SOFT, useNativeDriver: false }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(d, { toValue: 0, duration: 220, easing: SILK, useNativeDriver: false }),
        Animated.timing(v, { toValue: 0, duration: 380, delay: 60, easing: SILK, useNativeDriver: false }),
      ]).start();
    }
  }, [on, v, d, reduce]);
  const dash = useNum(d, on ? 1 : 0);
  const cv = v.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' });
  return (
    <Tap onPress={onPress} disabled={disabled} label={on ? 'Отмечено' : 'Прочитал'} scale={0.97} style={{ marginTop: 8 }}>
      <View style={{ minHeight: 48, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {/* подложка строки тает, когда замечание отмечено */}
        <Animated.View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 18, backgroundColor: C.fill, borderWidth: 1, borderColor: 'rgba(255,255,255,.1)', opacity: cv.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}
        />
        <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View
            style={{ position: 'absolute', width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: 'rgba(255,255,255,.5)', opacity: cv.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' }) }}
          />
          {/* мягкое свечение вокруг кружка в момент отметки */}
          <Animated.View
            style={{
              position: 'absolute',
              width: 24,
              height: 24,
              borderRadius: 12,
              borderWidth: 2,
              borderColor: C.mint,
              opacity: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0.5, 0], extrapolate: 'clamp' }),
              transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.9], extrapolate: 'clamp' }) }],
            }}
          />
          <Animated.View
            style={{
              position: 'absolute',
              width: 24,
              height: 24,
              borderRadius: 12,
              backgroundColor: C.mint,
              opacity: v.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
              transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) }],
            }}
          />
          {/* поверх заливки: в вебе статичный элемент рисуется под абсолютными соседями */}
          <Svg width={24} height={24} viewBox="0 0 24 24" style={{ position: 'absolute' }}>
            <Path d={CHECK} stroke={C.ink} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray={`${CHECK_LEN} ${CHECK_LEN}`} strokeDashoffset={CHECK_LEN * (1 - dash)} />
          </Svg>
        </View>
        <Animated.View style={{ flex: 1, opacity: cv.interpolate({ inputRange: [0, 1], outputRange: [1, 0.62] }) }}>
          <Tx size={15} lh={1.3} c={C.text}>
            {text}
          </Tx>
        </Animated.View>
      </View>
    </Tap>
  );
}
