/**
 * Поиск замечаний (экран «Проверка»). По полосе из N штрихов (пункты проверки карточки) едет сканер — яркая
 * головка с бирюзовым шлейфом. Проверенный штрих вспыхивает бирюзовым и остывает до белого. Пункт с замечанием
 * загорается янтарным: от него расходится кольцо-волна, полоса коротко вздрагивает, телефон отзывается.
 * Подпись «Проверяю: …» сменяется, как табло. Найденное замечание выезжает строкой. В конце по штрихам
 * пробегает волна, и телефон отзывается итогом: «успех» или «внимание».
 * Итог проверки уже посчитан шлюзом (tz/09): анимация только показывает его по шагам, ничего не решает.
 * Всё на нативном драйвере (прозрачность и трансформации) — не нагружает JS.
 */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';
import { C, Ico, Tx } from './kit';
import { SILK, SOFT, useReducedMotion } from './motion';
import { ICONS } from '../theme/icons';

const NATIVE = Platform.OS !== 'web';
const OUT = Easing.bezier(0.22, 1, 0.36, 1);
const H = 6;

export type ScanItem = { title: string; warn: boolean };

/** «Сумма» → «сумма», но «УНП получателя», «IBAN» — как есть (аббревиатура). */
const lowerFirst = (t: string) => (/^[A-ZА-ЯЁ]{2}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

/** Один штрих: наполняется, вспыхивает (бирюзовым или янтарным), у замечания — кольцо-волна; в конце — волна. */
function Dash({ on, warn, reduce, wave, waveDelay }: { on: boolean; warn: boolean; reduce: boolean; wave: number; waveDelay: number }) {
  const fill = useRef(new Animated.Value(on ? 1 : 0)).current;
  const flash = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;
  const bump = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (on) return;
    }
    if (!on) return fill.setValue(0);
    if (reduce) return fill.setValue(1);
    Animated.parallel([
      Animated.timing(fill, { toValue: 1, duration: 220, easing: OUT, useNativeDriver: NATIVE }),
      Animated.sequence([
        Animated.timing(flash, { toValue: 1, duration: 90, easing: SOFT, useNativeDriver: NATIVE }),
        Animated.timing(flash, { toValue: 0, duration: warn ? 900 : 520, easing: SILK, useNativeDriver: NATIVE }),
      ]),
      ...(warn
        ? [
            Animated.sequence([
              Animated.timing(ring, { toValue: 0, duration: 0, useNativeDriver: NATIVE }),
              Animated.timing(ring, { toValue: 1, duration: 760, easing: OUT, useNativeDriver: NATIVE }),
            ]),
          ]
        : []),
    ]).start();
  }, [on, warn, fill, flash, ring, reduce]);
  // финальная волна: штрих приподнимается и садится, слева направо
  useEffect(() => {
    if (!wave || reduce) return;
    const a = Animated.sequence([
      Animated.delay(waveDelay),
      Animated.timing(bump, { toValue: 1, duration: 140, easing: SOFT, useNativeDriver: NATIVE }),
      Animated.spring(bump, { toValue: 0, damping: 9, stiffness: 220, mass: 0.6, useNativeDriver: NATIVE }),
    ]);
    a.start();
    return () => a.stop();
  }, [wave, waveDelay, bump, reduce]);
  const color = warn ? C.amber : C.text;
  return (
    <Animated.View style={{ flex: 1, height: H, transform: [{ scaleY: bump.interpolate({ inputRange: [0, 1], outputRange: [1, 2.2] }) }] }}>
      <View style={{ flex: 1, borderRadius: H / 2, backgroundColor: 'rgba(255,255,255,.12)', overflow: 'hidden' }}>
        {/* заполнение — растяжение от левого края (ширина в % гоняла бы раскладку каждый кадр) */}
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '100%', backgroundColor: color, transformOrigin: 'left center', transform: [{ scaleX: fill }] }} />
        {/* вспышка: проверенный пункт загорается и остывает */}
        <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: warn ? '#FFD27A' : C.mint, opacity: flash }} />
      </View>
      {warn ? (
        <>
          {/* ореол янтарного штриха */}
          <Animated.View
            pointerEvents="none"
            style={{ position: 'absolute', left: -6, right: -6, top: -8, bottom: -8, borderRadius: 10, backgroundColor: C.amber, opacity: flash.interpolate({ inputRange: [0, 1], outputRange: [0, 0.3] }) }}
          />
          {/* кольцо-волна расходится от замечания */}
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: 22,
              height: 22,
              marginLeft: -11,
              marginTop: -11,
              borderRadius: 11,
              borderWidth: 1.5,
              borderColor: C.amber,
              opacity: ring.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.9, 0] }),
              transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.4, 2.6] }) }],
            }}
          />
        </>
      ) : null}
    </Animated.View>
  );
}

/** Найденное замечание: выезжает строкой с янтарной полоской слева, значок отскакивает. */
function Found({ title }: { title: string }) {
  const v = useRef(new Animated.Value(0)).current;
  const ico = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(v, { toValue: 1, duration: 420, easing: OUT, useNativeDriver: NATIVE }),
      Animated.sequence([Animated.delay(120), Animated.spring(ico, { toValue: 1, damping: 8, stiffness: 260, mass: 0.6, useNativeDriver: NATIVE })]),
    ]).start();
  }, [v, ico]);
  return (
    <Animated.View
      style={{
        marginTop: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: v,
        transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) }],
      }}
    >
      <View style={{ width: 2, alignSelf: 'stretch', borderRadius: 1, backgroundColor: C.amber, marginVertical: 2 }} />
      <Animated.View style={{ transform: [{ scale: ico.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }}>
        <Ico d={ICONS.warn} size={15} c={C.amber} sw={2} />
      </Animated.View>
      <Tx size={14} c={C.text} lines={1} style={{ flex: 1 }}>
        {title}
      </Tx>
    </Animated.View>
  );
}

/** «Проверяю: …» — новая строка въезжает снизу, как на табло. */
function Ticker({ text }: { text: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 200, easing: OUT, useNativeDriver: NATIVE }).start();
  }, [v]);
  return (
    <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
      <Tx size={13} c={C.ter} lines={1}>
        {text}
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
  const live = useRef(new Animated.Value(done ? 0 : 1)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const total = items.length || 1;
  const lastWarn = useRef(-1);
  // волна в конце — только если проверку показывали по шагам (повторный вход — сразу итог, без волны)
  const scanned = useRef(!done);
  const [wave, setWave] = useState(0);
  useEffect(() => {
    Animated.spring(head, { toValue: (Math.min(count, total) / total) * w, damping: 20, stiffness: 180, mass: 0.7, useNativeDriver: NATIVE }).start();
  }, [count, total, w, head]);
  useEffect(() => {
    Animated.timing(live, { toValue: done ? 0 : 1, duration: done ? 500 : 300, easing: SILK, useNativeDriver: NATIVE }).start();
    if (done && scanned.current) {
      scanned.current = false;
      setWave((n) => n + 1);
      const warned = items.some((x) => x.warn);
      if (NATIVE) void Haptics.notificationAsync(warned ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
  }, [done, live, items]);
  // найденное замечание: отклик телефона и короткая дрожь полосы
  useEffect(() => {
    const i = count - 1;
    if (i > lastWarn.current && items[i]?.warn && !done) {
      lastWarn.current = i;
      if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      if (!reduce)
        Animated.sequence([
          Animated.timing(shake, { toValue: 1, duration: 50, useNativeDriver: NATIVE }),
          Animated.timing(shake, { toValue: -1, duration: 70, useNativeDriver: NATIVE }),
          Animated.timing(shake, { toValue: 0.5, duration: 60, useNativeDriver: NATIVE }),
          Animated.timing(shake, { toValue: 0, duration: 90, easing: SOFT, useNativeDriver: NATIVE }),
        ]).start();
    }
  }, [count, items, done, shake, reduce]);
  const found = items.slice(0, count).filter((x) => x.warn);
  const current = !done ? items[Math.min(count, total - 1)] : null;
  return (
    <View>
      <Animated.View
        accessible
        accessibilityLabel="Ход проверки"
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        style={{ marginTop: 14, height: H, flexDirection: 'row', gap: 4, transform: [{ translateX: shake.interpolate({ inputRange: [-1, 1], outputRange: [-4, 4] }) }] }}
      >
        {items.map((x, i) => (
          <Dash key={i} on={i < count} warn={x.warn} reduce={reduce} wave={wave} waveDelay={i * 34} />
        ))}
        {/* сканер: бирюзовый шлейф и яркая головка на текущем пункте */}
        {!reduce && w ? (
          <Animated.View pointerEvents="none" style={{ position: 'absolute', top: -9, height: H + 18, width: 96, opacity: live, transform: [{ translateX: Animated.add(head, -96) }] }}>
            <LinearGradient colors={['rgba(87,230,196,0)', 'rgba(87,230,196,.10)', 'rgba(87,230,196,.42)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: 'absolute', left: 0, right: 0, top: 6, bottom: 6, borderRadius: 6 }} />
            <View style={{ position: 'absolute', right: -1, top: 0, bottom: 0, width: 2, borderRadius: 1, backgroundColor: '#B8FFEE' }} />
            <View style={{ position: 'absolute', right: -5, top: 6, bottom: 6, width: 10, borderRadius: 5, backgroundColor: 'rgba(87,230,196,.35)' }} />
          </Animated.View>
        ) : null}
      </Animated.View>
      <View style={{ minHeight: 22, marginTop: 12 }}>
        {current ? (
          <Animated.View style={{ opacity: live }}>
            <Ticker key={count} text={`Проверяю: ${lowerFirst(current.title)}`} />
          </Animated.View>
        ) : null}
        {found.slice(0, 2).map((x, i) => (
          <Found key={i} title={x.title} />
        ))}
        {found.length > 2 ? (
          <Tx size={13} c={C.sec} style={{ marginTop: 6, marginLeft: 33 }}>
            и ещё {found.length - 2}
          </Tx>
        ) : null}
      </View>
    </View>
  );
}
