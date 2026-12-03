/**
 * «Всего на счетах» на главной, который помнит, что пользователь видел в прошлый раз. Остаток изменился (платёж
 * исполнен банком, пришли деньги) — при входе на главную сумма плавно отсчитывается от старой к новой, а подпись
 * над ней на время превращается в разницу: «−5 000,00 BYN» (коралловым) или «+… BYN» (мятным). Первый показ и
 * смена клиента — без анимации. Деньги форматирует только packages/shared (formatMoneyParts / formatMoney).
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';
import { formatMoney, formatMoneyParts } from '@app/shared';
import { Tap, Tx } from './kit';
import { useReducedMotion } from './motion';

const NATIVE = Platform.OS !== 'web';
const DELAY_MS = 450; // главная успела появиться — тогда считаем
const COUNT_MS = 1700;

/** Что было на экране в последний раз (по сессии): с этого числа и начнётся отсчёт. */
let shown: { sid: string; v: number } | null = null;

export function TotalTicker({ sid, kopecks, focused, onPress }: { sid: string; kopecks: number; focused: boolean; onPress?: () => void }) {
  const reduce = useReducedMotion();
  const [v, setV] = useState(() => (shown && shown.sid === sid ? shown.v : kopecks));
  const [delta, setDelta] = useState<number | null>(null);
  const swap = useRef(new Animated.Value(0)).current; // 0 — «Всего на счетах», 1 — разница
  const pop = useRef(new Animated.Value(0)).current; // лёгкий толчок суммы в начале отсчёта
  useEffect(() => {
    if (!focused) return;
    const from = shown && shown.sid === sid ? shown.v : null;
    if (from === null || from === kopecks || reduce) {
      shown = { sid, v: kopecks };
      setV(kopecks);
      return;
    }
    const d = kopecks - from;
    setV(from);
    setDelta(d);
    let raf = 0;
    const t0 = Date.now() + DELAY_MS;
    // подпись → разница, сумма чуть «вздрагивает», считаем; в конце подпись возвращается
    Animated.sequence([
      Animated.delay(DELAY_MS - 150),
      Animated.timing(swap, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE }),
      Animated.delay(COUNT_MS + 700),
      Animated.timing(swap, { toValue: 0, duration: 420, easing: Easing.inOut(Easing.cubic), useNativeDriver: NATIVE }),
    ]).start();
    Animated.sequence([
      Animated.delay(DELAY_MS),
      Animated.timing(pop, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
      Animated.spring(pop, { toValue: 0, damping: 9, stiffness: 180, useNativeDriver: NATIVE }),
    ]).start();
    const hap = setTimeout(() => NATIVE && void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined), DELAY_MS);
    const tick = () => {
      const p = Math.min(1, Math.max(0, (Date.now() - t0) / COUNT_MS));
      const e = 1 - Math.pow(1 - p, 3); // быстро в начале, мягко докатывается
      setV(Math.round(from + d * e));
      if (p < 1) raf = requestAnimationFrame(tick);
      else shown = { sid, v: kopecks };
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(hap);
      shown = { sid, v: kopecks }; // ушли с главной посреди отсчёта — новое число считается увиденным
      setV(kopecks);
    };
  }, [kopecks, focused, sid, reduce, swap, pop]);

  const parts = formatMoneyParts(v);
  const down = (delta ?? 0) < 0;
  return (
    <View style={{ alignItems: 'center', alignSelf: 'stretch' }}>
      <View style={{ height: 19, alignSelf: 'stretch', alignItems: 'center' }}>
        <Animated.View style={{ position: 'absolute', opacity: swap.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateY: swap.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }) }] }}>
          <Tx size={14} c="rgba(255,255,255,.66)" center>
            Всего на счетах, BYN
          </Tx>
        </Animated.View>
        {delta ? (
          <Animated.View style={{ position: 'absolute', opacity: swap, transform: [{ translateY: swap.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
            <Tx size={14} w={600} c={down ? '#FF9A86' : '#8FF2DC'} center>
              {down ? formatMoney(delta) : `+${formatMoney(delta)}`}
            </Tx>
          </Animated.View>
        ) : null}
      </View>
      <View style={{ marginTop: 4, height: 56, justifyContent: 'center', alignSelf: 'stretch', alignItems: 'center' }}>
        <Tap onPress={onPress} label="Спросить Фина об остатке" scale={0.97}>
          <Animated.View style={{ transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [1, 0.96] }) }] }}>
            <Tx size={52} w={600} ls={-0.035} lh={1.06} c="#fff" lines={1} center style={{ fontVariant: ['tabular-nums'] }}>
              {parts.sign}
              {parts.whole}
              <Tx size={52} w={600} ls={-0.035} lh={1.06} c="rgba(255,255,255,.42)">
                {parts.frac}
              </Tx>
            </Tx>
          </Animated.View>
        </Tap>
      </View>
    </View>
  );
}
