/**
 * «Платёж» → выбор, как оформить: с Фином (словами — он заполнит и проверит) или самому (поля формы —
 * Фин проверит перед подписью). Лист выплывает снизу пружиной, карточки вылетают по очереди; выбранная
 * карточка коротко увеличивается, вторая гаснет, лист уезжает — и открывается чат или форма.
 * Оба пути сходятся в одном месте: черновик, 13 проверок, свайп и подтверждение устройства (O-3).
 */
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, PanResponder, Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Dim, Edge, Ico, Tap, Tx, useFrame } from '../src/dk/kit';
import { TealFill } from '../src/dk/light';
import { Fin } from '../src/dk/fin';
import { useAskFin } from '../src/dk/assistant';

const NATIVE = Platform.OS !== 'web';
const PEN = ['M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4z', 'M13.5 6.5l4 4', 'M12 20h8'];

type Pick = 'fin' | 'self' | null;

export default function PayChoice() {
  const { bottom } = useFrame();
  const askFin = useAskFin();
  const [picked, setPicked] = useState<Pick>(null);
  const v = useRef(new Animated.Value(0)).current; // лист: 0 — внизу, 1 — на месте
  const drag = useRef(new Animated.Value(0)).current;
  const cards = useRef([0, 1].map(() => new Animated.Value(0))).current;
  const sel = useRef([0, 1].map(() => new Animated.Value(0))).current; // 1 — выбрана, -1 — погасла
  const busy = useRef(false);

  useEffect(() => {
    Animated.spring(v, { toValue: 1, damping: 19, stiffness: 170, mass: 1, useNativeDriver: NATIVE }).start();
    Animated.stagger(
      90,
      cards.map((c) => Animated.spring(c, { toValue: 1, delay: 120, damping: 13, stiffness: 190, mass: 0.9, useNativeDriver: NATIVE })),
    ).start();
  }, [v, cards]);

  const leave = (then: () => void, ms = 230) => {
    Animated.timing(v, { toValue: 0, duration: ms, easing: Easing.in(Easing.cubic), useNativeDriver: NATIVE }).start(() => then());
  };
  const close = () => {
    if (busy.current) return;
    busy.current = true;
    leave(() => router.back());
  };
  const choose = (p: Exclude<Pick, null>) => {
    if (busy.current) return;
    busy.current = true;
    setPicked(p);
    const i = p === 'fin' ? 0 : 1;
    Animated.parallel([
      Animated.spring(sel[i], { toValue: 1, damping: 11, stiffness: 260, useNativeDriver: NATIVE }),
      Animated.timing(sel[1 - i], { toValue: -1, duration: 200, useNativeDriver: NATIVE }),
    ]).start();
    setTimeout(
      () =>
        leave(() => {
          if (p === 'fin') askFin('Новый платёж', { source: 'quick_action', payload: { intent: 'PAY_NEW' }, open: () => router.replace('/chat') });
          else router.replace('/pay-form');
        }, 210),
      260,
    );
  };

  // смахивание листа вниз — закрыть
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 90 || g.vy > 0.9) {
          busy.current = true;
          Animated.timing(drag, { toValue: 520, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }).start(() => router.back());
        } else Animated.spring(drag, { toValue: 0, damping: 16, stiffness: 220, useNativeDriver: NATIVE }).start();
      },
    }),
  ).current;

  const sheetY = Animated.add(v.interpolate({ inputRange: [0, 1], outputRange: [460, 0] }), drag);
  const dim = Animated.multiply(v, drag.interpolate({ inputRange: [0, 400], outputRange: [1, 0], extrapolate: 'clamp' }));

  const card = (i: number, body: ReactNode, onPress: () => void, label: string) => {
    const c = cards[i];
    const s = sel[i];
    return (
      <Animated.View
        style={{
          flex: 1,
          opacity: Animated.multiply(c.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), s.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.25, 1, 1] })),
          transform: [
            { translateY: c.interpolate({ inputRange: [0, 1], outputRange: [46, 0] }) },
            { scale: Animated.multiply(c.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }), s.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.94, 1, 1.05] })) },
          ],
        }}
      >
        <Tap onPress={onPress} label={label} scale={0.95} style={{ flex: 1 }}>
          {body}
        </Tap>
      </Animated.View>
    );
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim }]}>
        <Dim onPress={close} />
      </Animated.View>
      <Animated.View {...pan.panHandlers} style={[styles.sheet, { paddingBottom: bottom + 18, transform: [{ translateY: sheetY }] }]}>
        <TealFill radius={[34, 34, 0, 0]} cx={0.5} cy={0.05} />
        <Edge r={[34, 34, 0, 0]} />
        <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.28)', marginBottom: 18 }} />
        <Tx size={26} w={600} ls={-0.03} c="#fff">
          Как оформим платёж?
        </Tx>
        <Tx size={14} c="rgba(255,255,255,.62)" style={{ marginTop: 6 }}>
          Подписываете в любом случае вы
        </Tx>

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 22, height: 214 }}>
          {card(
            0,
            <View style={[styles.card, styles.finCard]}>
              <LinearGradient colors={['rgba(87,230,196,.34)', 'rgba(47,184,163,.12)', 'rgba(8,43,47,.2)']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: 26 }]} />
              <Edge r={26} strong={1.6} />
              <Fin size={62} mood={picked === 'fin' ? 'happy' : 'idle'} float />
              <View style={{ flex: 1 }} />
              <Tx size={19} w={600} ls={-0.02} c="#fff">
                С Фином
              </Tx>
              <Tx size={13} lh={1.3} c="rgba(255,255,255,.72)" style={{ marginTop: 4 }}>
                Скажите словами — заполню и проверю
              </Tx>
            </View>,
            () => choose('fin'),
            'Оформить с Фином',
          )}
          {card(
            1,
            <View style={[styles.card, styles.selfCard]}>
              <Edge r={26} />
              <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={PEN} size={26} c="#0B2E31" sw={1.9} />
              </View>
              <View style={{ flex: 1 }} />
              <Tx size={19} w={600} ls={-0.02} c="#fff">
                Сам
              </Tx>
              <Tx size={13} lh={1.3} c="rgba(255,255,255,.62)" style={{ marginTop: 4 }}>
                Заполните поля — Фин проверит перед подписью
              </Tx>
            </View>,
            () => choose('self'),
            'Заполнить самому',
          )}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    paddingHorizontal: 20,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: -6 },
  },
  card: { flex: 1, borderRadius: 26, padding: 16, overflow: 'hidden' },
  finCard: { backgroundColor: 'rgba(47,211,176,.10)', shadowColor: '#2FD3B0', shadowOpacity: 0.35, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
  selfCard: { backgroundColor: 'rgba(255,255,255,.07)' },
});
