/**
 * Сияние тёмной бирюзовой шапки: поверх градиента медленно плывут мягкие пятна света, а сам тон шапки плавно
 * переливается — бирюзовый → изумрудный → морской синий → снова бирюзовый (цикл ≈ 12 с). Всё — прозрачность и
 * сдвиги на нативном драйвере, поэтому не нагружает JS. При «Уменьшить движение» — неподвижная картинка.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useId, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useReducedMotion } from './motion';
import { useActive } from './active';

const NATIVE = Platform.OS !== 'web';

/** Бесконечный «вдох-выдох» 0 → 1 → 0 со своим периодом и сдвигом фазы. */
function useLoop(ms: number, delay: number, still: boolean) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const ease = Easing.inOut(Easing.sin);
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: ms / 2, easing: ease, useNativeDriver: NATIVE }), Animated.timing(v, { toValue: 0, duration: ms / 2, easing: ease, useNativeDriver: NATIVE })]));
    const t = setTimeout(() => a.start(), delay);
    return () => {
      clearTimeout(t);
      a.stop();
    };
  }, [v, ms, delay, still]);
  return v;
}

/** Круглое пятно света: радиальный градиент от цвета к прозрачному. */
function Orb({ size, color, peak }: { size: number; color: string; peak: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={`o${id}`} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={peak} />
          <Stop offset="0.45" stopColor={color} stopOpacity={peak * 0.45} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#o${id})`} />
    </Svg>
  );
}

export function Aurora() {
  // не виден экран — сияние стоит (оно самое дорогое: несколько больших полупрозрачных слоёв)
  const active = useActive();
  const still = useReducedMotion() || !active;
  // перелив тона шапки: два цветных слоя по очереди проявляются поверх базового градиента
  const tintA = useLoop(12000, 0, still); // изумрудный
  const tintB = useLoop(12000, 6000, still); // морской синий (в противофазе)
  // плывущие пятна света
  const o1 = useLoop(8000, 0, still);
  const o2 = useLoop(10000, 2000, still);
  const o3 = useLoop(6500, 3500, still);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: tintA.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }) }]}>
        <LinearGradient colors={['#14876F', '#0A4A3E', 'rgba(5,21,23,0)']} locations={[0, 0.55, 1]} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: tintB.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }) }]}>
        <LinearGradient colors={['#106A8F', '#0A3B52', 'rgba(5,21,23,0)']} locations={[0, 0.55, 1]} start={{ x: 0.85, y: 0 }} end={{ x: 0.15, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      {/* мятное сияние: плывёт по верху справа налево */}
      <Animated.View
        style={{
          position: 'absolute',
          right: -120,
          top: -140,
          opacity: o1.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }),
          transform: [{ translateX: o1.interpolate({ inputRange: [0, 1], outputRange: [0, -200] }) }, { translateY: o1.interpolate({ inputRange: [0, 1], outputRange: [0, 80] }) }, { scale: o1.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) }],
        }}
      >
        <Orb size={400} color="#3FE0C0" peak={0.6} />
      </Animated.View>
      {/* бирюзово-голубое: снизу слева */}
      <Animated.View
        style={{
          position: 'absolute',
          left: -150,
          bottom: -170,
          opacity: o2.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
          transform: [{ translateX: o2.interpolate({ inputRange: [0, 1], outputRange: [0, 170] }) }, { translateY: o2.interpolate({ inputRange: [0, 1], outputRange: [0, -70] }) }, { scale: o2.interpolate({ inputRange: [0, 1], outputRange: [1.1, 0.9] }) }],
        }}
      >
        <Orb size={440} color="#45B8E6" peak={0.5} />
      </Animated.View>
      {/* светлая искра в середине: то вспыхивает, то гаснет */}
      <Animated.View
        style={{
          position: 'absolute',
          left: '30%',
          top: '28%',
          opacity: o3.interpolate({ inputRange: [0, 1], outputRange: [0.1, 1] }),
          transform: [{ translateX: o3.interpolate({ inputRange: [0, 1], outputRange: [-50, 60] }) }, { scale: o3.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.25] }) }],
        }}
      >
        <Orb size={260} color="#86F3D8" peak={0.42} />
      </Animated.View>
    </View>
  );
}
