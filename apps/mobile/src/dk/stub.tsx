/**
 * Заглушка раздела банка (tz/20 O-6, O-7): «В прототипе раздел не реализован» + «Спросить помощника».
 * Въезжает справа поверх раздела, как переход вперёд в iOS; назад — кнопкой или свайпом вправо с любого места.
 * Нижнее меню остаётся поверх (оно в app/bank/_layout).
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, PanResponder, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ico, P, Tx, useFrame } from './kit';
import { L, Lc, LightRound, LightScreen, TealBar } from './light';
import { ICONS } from '../theme/icons';
import { useFreshChat } from './assistant';

const NATIVE = Platform.OS !== 'web';

export function StubPage({ title, onBack }: { title: string; onBack: () => void }) {
  const { width } = useWindowDimensions();
  const { dy } = useFrame();
  const fresh = useFreshChat();
  const x = useRef(new Animated.Value(width)).current;
  useEffect(() => {
    Animated.spring(x, { toValue: 0, damping: 28, stiffness: 280, mass: 0.9, useNativeDriver: NATIVE }).start();
  }, [x]);
  const live = useRef({ onBack, width });
  live.current = { onBack, width };
  const close = useRef((v = 0) => {
    const { width: w, onBack: done } = live.current;
    Animated.timing(x, { toValue: w, duration: v > 0.6 ? 180 : 240, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }).start(() => done());
  }).current;
  const settle = () => Animated.spring(x, { toValue: 0, damping: 26, stiffness: 300, useNativeDriver: NATIVE }).start();
  const pan = useRef(
    PanResponder.create({
      // нажатия кнопок не перехватываем: заглушка берёт касание только при движении вправо
      onMoveShouldSetPanResponderCapture: (_e, g) => g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => x.setValue(Math.max(0, g.dx)),
      onPanResponderRelease: (_e, g) => (g.dx > live.current.width * 0.3 || g.vx > 0.6 ? close(g.vx) : settle()),
      onPanResponderTerminate: () => settle(),
    }),
  ).current;
  const shade = x.interpolate({ inputRange: [0, width], outputRange: [0.18, 0], extrapolate: 'clamp' });

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 20 }]} pointerEvents="box-none">
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#0B1A1C', opacity: shade }]} />
      <Animated.View {...pan.panHandlers} style={[StyleSheet.absoluteFill, styles.page, { transform: [{ translateX: x }] }]}>
        <LightScreen>
          <View style={{ position: 'absolute', left: 20, top: 56 + dy, zIndex: 5 }}>
            <LightRound icon={P.back} label="Назад" onPress={() => close()} />
          </View>
          <View style={{ paddingTop: 110 + dy, paddingHorizontal: 20 }}>
            <Tx size={34} w={600} ls={-0.035} lh={1.05} c={L.text}>
              {title}
            </Tx>
            <View style={{ alignItems: 'center', marginTop: 84 }}>
              <Lc r={46} style={{ width: 92, height: 92, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={ICONS.info} size={34} c={L.ter} sw={1.6} />
              </Lc>
              <Tx size={24} w={600} ls={-0.025} lh={1.2} c={L.text} center style={{ marginTop: 20 }}>
                В прототипе раздел не реализован
              </Tx>
            </View>
            <View style={{ marginTop: 28 }}>
              <TealBar title="Спросить помощника" h={60} onPress={fresh} />
            </View>
          </View>
        </LightScreen>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 20, shadowOffset: { width: -6, height: 0 } },
});
