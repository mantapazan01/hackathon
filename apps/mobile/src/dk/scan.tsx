/**
 * Поиск замечаний (экран «Проверка»): по полосе из N штрихов (пункты проверки карточки) бежит мягкий световой блик,
 * штрихи по очереди наполняются слева направо. Пункт с замечанием «вспыхивает» янтарным, под полосой выплывает
 * строка с его названием, на телефоне — лёгкий отклик. Под полосой — какой пункт проверяется сейчас.
 * Итог проверки уже посчитан шлюзом (tz/09): анимация только показывает его по шагам, ничего не решает.
 */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, View } from 'react-native';
import { C, Ico, Tx } from './kit';
import { SILK, SOFT, useReducedMotion } from './motion';
import { ICONS } from '../theme/icons';

const NATIVE = Platform.OS !== 'web';

export type ScanItem = { title: string; warn: boolean };

/** Один штрих: наполняется слева направо; с замечанием — янтарный и «вздрагивает». */
function Dash({ on, warn, reduce }: { on: boolean; warn: boolean; reduce: boolean }) {
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  const pop = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (on) return;
    }
    if (!on) return v.setValue(0);
    if (reduce) return v.setValue(1);
    Animated.timing(v, { toValue: 1, duration: 260, easing: SOFT, useNativeDriver: NATIVE }).start();
    if (warn)
      Animated.sequence([
        Animated.timing(pop, { toValue: 1, duration: 200, easing: SOFT, useNativeDriver: NATIVE }),
        Animated.timing(pop, { toValue: 0, duration: 520, easing: SILK, useNativeDriver: NATIVE }),
      ]).start();
  }, [on, warn, v, pop, reduce]);
  const color = warn ? C.amber : C.text;
  return (
    <Animated.View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,.16)', transform: [{ scaleY: pop.interpolate({ inputRange: [0, 1], outputRange: [1, 2.1] }) }] }}>
      {/* заполнение — растяжение от левого края на нативном драйвере (ширина в % гоняла бы раскладку каждый кадр) */}
      <Animated.View style={{ height: 4, width: '100%', borderRadius: 2, backgroundColor: color, transformOrigin: 'left center', transform: [{ scaleX: v }] }} />
      {warn ? (
        <Animated.View
          pointerEvents="none"
          style={{ position: 'absolute', left: -4, right: -4, top: -6, bottom: -6, borderRadius: 8, backgroundColor: C.amber, opacity: pop.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] }) }}
        />
      ) : null}
    </Animated.View>
  );
}

/** Найденное замечание: выплывает под полосой. */
function Found({ title }: { title: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, damping: 18, stiffness: 140, mass: 1, useNativeDriver: NATIVE }).start();
  }, [v]);
  return (
    <Animated.View
      style={{
        marginTop: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: v,
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
      }}
    >
      <Ico d={ICONS.warn} size={15} c={C.amber} sw={2} />
      <Tx size={14} c={C.text} lines={1} style={{ flex: 1 }}>
        {title}
      </Tx>
    </Animated.View>
  );
}

/**
 * Полоса поиска. count — сколько пунктов уже проверено (ведёт экран), done — всё проверено.
 * Под полосой: пока идёт — «Проверяю: <пункт>»; найденные замечания — строками (не больше двух, дальше «ещё N»).
 */
export function ScanBar({ items, count, done }: { items: ScanItem[]; count: number; done: boolean }) {
  const reduce = useReducedMotion();
  const [w, setW] = useState(0);
  const head = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(done ? 0 : 1)).current;
  const total = items.length || 1;
  const lastWarn = useRef(-1);
  useEffect(() => {
    Animated.timing(head, { toValue: (Math.min(count, total) / total) * w, duration: 240, easing: SOFT, useNativeDriver: NATIVE }).start();
  }, [count, total, w, head]);
  useEffect(() => {
    Animated.timing(glow, { toValue: done ? 0 : 1, duration: done ? 600 : 300, easing: SILK, useNativeDriver: NATIVE }).start();
  }, [done, glow]);
  // отклик на найденное замечание
  useEffect(() => {
    const i = count - 1;
    if (i > lastWarn.current && items[i]?.warn) {
      lastWarn.current = i;
      if (NATIVE && !done) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  }, [count, items, done]);
  const found = items.slice(0, count).filter((x) => x.warn);
  const current = !done ? items[Math.min(count, total - 1)] : null;
  return (
    <View>
      <View accessible accessibilityLabel="Ход проверки" onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ marginTop: 14, height: 4, flexDirection: 'row', gap: 4 }}>
        {items.map((x, i) => (
          <Dash key={i} on={i < count} warn={x.warn} reduce={reduce} />
        ))}
        {/* блик: мягкое пятно света на «голове» проверки */}
        {!reduce && w ? (
          <Animated.View pointerEvents="none" style={{ position: 'absolute', top: -14, height: 32, width: 72, opacity: glow, transform: [{ translateX: Animated.add(head, -36) }] }}>
            <LinearGradient colors={['rgba(87,230,196,0)', 'rgba(87,230,196,.32)', 'rgba(87,230,196,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: 1, borderRadius: 16 }} />
          </Animated.View>
        ) : null}
      </View>
      <View style={{ minHeight: 22, marginTop: 10 }}>
        {current ? (
          <Animated.View key={count} style={{ opacity: glow }}>
            <Tx size={13} c={C.ter} lines={1}>
              Проверяю: {current.title.charAt(0).toLowerCase() + current.title.slice(1)}
            </Tx>
          </Animated.View>
        ) : null}
        {found.slice(0, 2).map((x, i) => (
          <Found key={i} title={x.title} />
        ))}
        {found.length > 2 ? (
          <Tx size={13} c={C.sec} style={{ marginTop: 6, marginLeft: 23 }}>
            и ещё {found.length - 2}
          </Tx>
        ) : null}
      </View>
    </View>
  );
}
