/**
 * Подтверждение подписи: экран затемняется, кольцо и мятный круг «вспыхивают» пружиной, следом — галочка,
 * от круга расходятся две волны; ниже поднимаются сумма и получатель. Вибрация «успех» (на телефоне).
 * Затем знак и текст мягко гаснут (тёмный фон остаётся) и вызывается onDone — экран подписи уезжает вместе с фоном,
 * без «мелькания» самого экрана подписи под заставкой.
 * На телефоне всё на нативном драйвере (только прозрачность и масштаб), в вебе — JS-драйвер.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { formatMoneyParts } from '@app/shared';
import { C, Tx } from './kit';

const NATIVE = Platform.OS !== 'web';

const SIZE = 132;
const R = 54;
const CHECK = 'M44 68 L59 82 L89 51';
const SOFT = Easing.bezier(0.22, 1, 0.36, 1); // мягкий выход
const SILK = Easing.bezier(0.65, 0, 0.35, 1); // мягко в обе стороны

/**
 * Всё движение — только прозрачность и масштаб на нативном драйвере: ни одного кадра через React,
 * поэтому на iPhone не дёргается, даже когда в это время прилетают события шлюза. Пружины без перелёта «щелчком» (ζ≈0,7), затемнение и уход — по плавной кривой; весь показ ≈ 2 с.
 */
export function SignSuccess({ kopecks, payee, caption, onDone }: { kopecks: number; payee: string; caption: string; onDone: () => void }) {
  const veil = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;
  const fill = useRef(new Animated.Value(0)).current;
  const check = useRef(new Animated.Value(0)).current;
  const wave1 = useRef(new Animated.Value(0)).current;
  const wave2 = useRef(new Animated.Value(0)).current;
  const text = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(1)).current;
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let alive = true;
    const run = (reduced: boolean) => {
      if (!alive) return;
      if (reduced) {
        // «уменьшить движение»: без масштаба и волн — просто появление и закрытие
        [ring, fill, check, text].forEach((v) => v.setValue(1));
        Animated.sequence([
          Animated.timing(veil, { toValue: 1, duration: 240, easing: SOFT, useNativeDriver: NATIVE }),
          Animated.delay(1100),
          Animated.timing(out, { toValue: 0, duration: 260, easing: SILK, useNativeDriver: NATIVE }),
        ]).start(() => alive && done.current());
        return;
      }
      const spring = (v: Animated.Value, delay: number, k = 1) =>
        Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, damping: 19 * k, stiffness: 165, mass: 1, useNativeDriver: NATIVE })]);
      Animated.sequence([
        Animated.timing(veil, { toValue: 1, duration: 320, easing: SILK, useNativeDriver: NATIVE }),
        Animated.parallel([
          spring(ring, 0, 1.2),
          spring(fill, 120),
          spring(check, 270, 0.95),
          Animated.timing(wave1, { toValue: 1, duration: 1100, delay: 160, easing: SOFT, useNativeDriver: NATIVE }),
          Animated.timing(wave2, { toValue: 1, duration: 1200, delay: 360, easing: SOFT, useNativeDriver: NATIVE }),
          Animated.timing(text, { toValue: 1, duration: 560, delay: 220, easing: SOFT, useNativeDriver: NATIVE }),
        ]),
        Animated.delay(460),
        Animated.timing(out, { toValue: 0, duration: 360, easing: SILK, useNativeDriver: NATIVE }),
      ]).start(() => alive && done.current());
      // вибрация — в момент, когда круг «вспыхивает»
      if (Platform.OS !== 'web') setTimeout(() => alive && void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined), 420);
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then(run)
      .catch(() => run(false));
    return () => {
      alive = false;
    };
  }, [veil, ring, fill, check, wave1, wave2, text, out]);

  const p = formatMoneyParts(kopecks);
  const wave = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.45, 0] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 2.1] }) }],
  });
  const pop = (v: Animated.Value, from: number) => ({
    opacity: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) }],
  });

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.wrap, { opacity: veil }]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`Подписано. ${p.sign}${p.whole}${p.frac} BYN, ${payee}`}
    >
      <Animated.View style={[styles.center, { opacity: out, transform: [{ scale: out.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
        <View style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View style={[styles.wave, wave(wave1)]} />
          <Animated.View style={[styles.wave, wave(wave2)]} />
          <Animated.View style={[StyleSheet.absoluteFill, pop(ring, 0.7)]}>
            <Svg width={SIZE} height={SIZE} viewBox="0 0 132 132">
              <Circle cx={66} cy={66} r={R} stroke={C.mint} strokeWidth={3} fill="none" />
            </Svg>
          </Animated.View>
          <Animated.View style={[styles.fill, pop(fill, 0.5)]} />
          <Animated.View style={[StyleSheet.absoluteFill, pop(check, 0.4)]}>
            <Svg width={SIZE} height={SIZE} viewBox="0 0 132 132">
              <Path d={CHECK} stroke="#06231C" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            </Svg>
          </Animated.View>
        </View>
        <Animated.View
          style={{
            alignItems: 'center',
            marginTop: 30,
            opacity: text,
            transform: [{ translateY: text.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
          }}
        >
          <Tx size={15} c={C.mint} w={500}>
            Подписано
          </Tx>
          <Tx size={40} w={500} ls={-0.04} style={{ marginTop: 8 }}>
            {p.sign}
            {p.whole}
            <Tx size={40} w={500} ls={-0.04} c={C.ter}>
              {p.frac}
            </Tx>
            <Tx size={18} c={C.sec}> BYN</Tx>
          </Tx>
          <Tx size={16} c={C.sec} lines={1} style={{ marginTop: 6, maxWidth: 300 }}>
            {payee}
          </Tx>
          <Tx size={13} c={C.ter} style={{ marginTop: 14 }}>
            {caption}
          </Tx>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: 'rgba(4,12,10,.985)', zIndex: 50, elevation: 50 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 40 },
  wave: { position: 'absolute', width: 108, height: 108, borderRadius: 54, borderWidth: 2, borderColor: C.mint },
  fill: {
    position: 'absolute',
    width: 108,
    height: 108,
    borderRadius: 54,
    backgroundColor: C.mint,
    shadowColor: C.mint,
    shadowOpacity: 0.55,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
});
