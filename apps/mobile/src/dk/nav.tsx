/**
 * Нижнее меню банка — светлое матовое стекло (радиус 24) в тон светлым экранам, с жидкой «каплей», как в iOS 26.
 * Капля — шарик Фина: круглый мятный перелив с бликом, светлой кромкой и свечением вокруг значка активного пункта:
 * — в покое значок под шариком тёмный (как глаза Фина), подпись под шариком — бирюзовая;
 * — нажали на пункт — капля приподнимается стеклянной линзой и перетекает к нему, вытягиваясь на ходу, с лёгким перехлёстом;
 * — зажали меню — линзу можно вести пальцем по пунктам (щелчок на каждом), отпустили — раздел открывается;
 * — под линзой пункты увеличены и мятные; «Создать» и «Продукты» — действия: капля возвращается на раздел.
 * Меню одно на все разделы банка (app/bank/_layout), поэтому при смене раздела капля перетекает, а не появляется заново.
 */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { BlurView } from 'expo-blur';
import { Animated, Easing, PanResponder, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Stop } from 'react-native-svg';
import { C, Ico, Tx, WEB, useFrame } from './kit';

const NATIVE = Platform.OS !== 'web';

export interface NavItem {
  key: string;
  label: string;
  icon: string[];
  /** раздел (капля остаётся на нём) или действие (капля возвращается) */
  section: boolean;
}

// палитра Фина (src/dk/fin.tsx): мятный блик → бирюза → глубокая вода
const FIN = { glow: '#57E6C4', light: '#86F3D8', mid: '#3FCDB2', deep: '#1E9C8C', foam: '#E9FFF8' } as const;
const IDLE = '#6E8A86';
const ON_ORB = C.ink;
const LABEL_ON = '#0E6B60';
const BAR_H = 68;
const ORB = 40; // шарик-капля вокруг значка
const ORB_TOP = 5; // от верха ряда до шарика; подпись — под шариком
const LENS = { sx: 1.3, sy: 1.3, mag: 1.18, tint: LABEL_ON };

const stretchOf = (v: number) => 0.4 * (1 - Math.exp(-Math.abs(v) / 9));

export function LiquidNav({ items, active, onSelect }: { items: NavItem[]; active: string; onSelect: (key: string) => void }) {
  const { bottom } = useFrame();
  const N = items.length;
  const LAST = N - 1;
  const clampIdx = (t: number) => Math.max(0, Math.min(LAST, t));
  const rubber = (t: number) => (t < 0 ? t * 0.22 : t > LAST ? LAST + (t - LAST) * 0.22 : t);
  const [row, setRow] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const itemW = row.w / N;
  const activeIdx = Math.max(0, items.findIndex((t) => t.key === active));

  const x = useRef(new Animated.Value(activeIdx)).current;
  const stretch = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(0)).current;
  const live = useRef({ activeIdx, onSelect, itemW, items });
  live.current = { activeIdx, onSelect, itemW, items };
  const sim = useRef({ x: activeIdx, v: 0, target: activeIdx, raf: 0, last: 0, touching: false, flying: false, tick: -1, rowLeft: 0, res: 0, grabT: 0, moved: false }).current;
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const measure = () => rowRef.current?.measureInWindow((wx) => (sim.rowLeft = wx));

  /** Перелёт капли к пункту: пружина с перехлёстом, вытяжка на ходу, линза опускается. */
  const fly = useRef((target: number, v: number, from: number) => {
    const d = Math.abs(target - from);
    sim.flying = true;
    Animated.parallel([
      Animated.spring(x, { toValue: target, velocity: v, stiffness: 320, damping: 22, mass: 1, useNativeDriver: NATIVE }),
      Animated.sequence([
        Animated.timing(stretch, { toValue: Math.min(0.4, Math.max(stretchOf(v), d > 0.3 ? 0.08 + 0.09 * d : 0)), duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
        Animated.spring(stretch, { toValue: 0, stiffness: 260, damping: 12, mass: 1, useNativeDriver: NATIVE }),
      ]),
      Animated.sequence([Animated.delay(d > 0.5 ? 150 : 70), Animated.spring(lift, { toValue: 0, stiffness: 240, damping: 20, mass: 1, useNativeDriver: NATIVE })]),
    ]).start(({ finished }) => {
      if (finished && !sim.touching) {
        sim.flying = false;
        sim.x = target;
        sim.v = 0;
      }
    });
  }).current;

  const { pan, stop } = useMemo(() => {
    const frame = () => {
      const now = Date.now();
      const dt = Math.min(0.034, Math.max(0.001, (now - sim.last) / 1000));
      sim.last = now;
      // пока палец стоит — мягкая пружина (капля перетекает к нажатому пункту), повёл — жёсткая (линза за пальцем)
      const k = sim.moved ? 700 : 240;
      const c = 2 * Math.sqrt(k) * 0.8;
      sim.v += (-k * (sim.x - sim.target) - c * sim.v) * dt;
      sim.x += sim.v * dt;
      sim.res *= Math.exp(-dt / 0.1);
      x.setValue(sim.x);
      stretch.setValue(Math.max(stretchOf(sim.v), sim.res));
      sim.raf = sim.touching ? requestAnimationFrame(frame) : 0;
    };
    const toIdx = (pageX: number) => rubber((pageX - sim.rowLeft) / (live.current.itemW || 1) - 0.5);
    const grab = (t: number) => {
      sim.touching = true;
      sim.target = t;
      sim.grabT = t;
      sim.moved = false;
      sim.tick = Math.round(clampIdx(t));
      const begin = (from: number) => {
        sim.x = from;
        sim.v = 0;
        sim.last = Date.now();
        x.setValue(from);
        if (!sim.raf && sim.touching) sim.raf = requestAnimationFrame(frame);
      };
      stretch.stopAnimation((s) => (sim.res = Math.max(0, s)));
      Animated.spring(lift, { toValue: 1, stiffness: 380, damping: 17, mass: 0.8, useNativeDriver: NATIVE }).start();
      if (NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      // капля ещё летит — продолжаем с того места, где она сейчас
      if (sim.flying) x.stopAnimation((v) => begin(v));
      else begin(live.current.activeIdx);
    };
    const drag = (t: number) => {
      sim.target = t;
      if (!sim.moved && Math.abs(t - sim.grabT) > 0.12) sim.moved = true;
      const tick = Math.round(clampIdx(t));
      if (tick !== sim.tick) {
        sim.tick = tick;
        if (NATIVE) void Haptics.selectionAsync();
      }
    };
    const release = (select: boolean) => {
      if (!sim.touching) return;
      sim.touching = false;
      if (sim.raf) cancelAnimationFrame(sim.raf);
      sim.raf = 0;
      const { activeIdx: cur, onSelect: go, items: list } = live.current;
      const picked = select ? Math.round(clampIdx(sim.target)) : cur;
      // действие («Создать», «Продукты») — выполняем, а капля возвращается на текущий раздел
      const target = list[picked]?.section ? picked : cur;
      fly(target, sim.v, sim.x);
      sim.target = target;
      if (select && picked !== cur) go(list[picked].key);
    };
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (_e, g) => {
        measure();
        grab(toIdx(g.x0));
      },
      onPanResponderMove: (_e, g) => drag(toIdx(g.moveX)),
      onPanResponderRelease: () => release(true),
      onPanResponderTerminate: () => release(false),
    });
    return {
      pan: responder,
      stop: () => {
        if (sim.raf) cancelAnimationFrame(sim.raf);
      },
    };
    // значения-анимации и sim живут всё время жизни меню
  }, []);
  useEffect(() => stop, [stop]);

  // раздел сменился не через меню (кнопка «Все ›», «назад») — капля перетекает сама
  const prev = useRef(activeIdx);
  useEffect(() => {
    const from = prev.current;
    prev.current = activeIdx;
    if (from === activeIdx || sim.touching || sim.target === activeIdx) return;
    sim.target = activeIdx;
    fly(activeIdx, 0, from);
  }, [activeIdx, fly, sim]);

  const anim = useMemo(() => {
    const sx = Animated.add(1, stretch);
    const sy = Animated.subtract(1, Animated.multiply(stretch, 0.4));
    const lensX = lift.interpolate({ inputRange: [0, 1], outputRange: [1, LENS.sx] });
    const lensY = lift.interpolate({ inputRange: [0, 1], outputRange: [1, LENS.sy] });
    const mag = lift.interpolate({ inputRange: [0, 1], outputRange: [1, LENS.mag] });
    return {
      tx: Animated.multiply(x, itemW),
      ntx: Animated.multiply(x, -itemW),
      sx,
      sy,
      unSx: Animated.divide(1, sx),
      unSy: Animated.divide(1, sy),
      lensX,
      lensY,
      magX: Animated.divide(Animated.divide(mag, lensX), sx),
      magY: Animated.divide(Animated.divide(mag, lensY), sy),
      lensOpacity: lift.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
      restOpacity: lift.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' }),
      // пункт под каплей в нижнем слое гаснет — его рисует капля (белым в покое, мятным под линзой)
      fade: items.map((_, i) => x.interpolate({ inputRange: [i - 1, i - 0.62, i - 0.3, i + 0.3, i + 0.62, i + 1], outputRange: [1, 1, 0, 0, 1, 1], extrapolate: 'clamp' })),
    };
  }, [x, stretch, lift, itemW, items]);

  const side = Math.max(0, (itemW - ORB) / 2);
  const R = ORB / 2;
  // копия ряда внутри шарика: значки совпадают до точки с нижним рядом, шарик их «перекрашивает»
  const copy = (tint: string) => (
    <Animated.View style={[styles.row, { position: 'absolute', left: -side, top: -ORB_TOP, width: row.w, height: row.h, transform: [{ translateX: anim.ntx }] }]}>
      {items.map((t) => (
        <Cell key={t.key} t={t} tint={tint} label={false} />
      ))}
    </Animated.View>
  );

  return (
    <View style={[styles.bar, { bottom: Math.max(10, bottom - 10) }]}>
      {/* плашка: светлое матовое стекло, белый блик по верхней кромке, лёгкая мятная дымка снизу */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 24, overflow: 'hidden' }]}>
        <Frost />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(250,253,252,.74)' }]} />
        <LinearGradient colors={['rgba(255,255,255,.9)', 'rgba(255,255,255,0)', 'rgba(87,230,196,.10)']} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
        <View style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 1, backgroundColor: '#fff' }} />
      </View>
      <View
        ref={rowRef}
        style={styles.row}
        onLayout={(e) => {
          const l = e.nativeEvent.layout;
          setRow({ x: l.x, y: l.y, w: l.width, h: l.height });
          measure();
        }}
        {...pan.panHandlers}
      >
        {items.map((t, i) => {
          const under = itemW ? anim.fade[i] : i === activeIdx ? 0 : 1;
          const over = itemW ? anim.fade[i].interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) : i === activeIdx ? 1 : 0;
          return (
            <View
              key={t.key}
              accessible
              accessibilityRole="tab"
              accessibilityLabel={t.label}
              aria-selected={i === activeIdx}
              onAccessibilityTap={() => onSelect(t.key)}
              style={styles.cell}
            >
              {/* значок под шариком гаснет — его рисует шарик; подпись под шариком перетекает в бирюзовую */}
              <Animated.View style={[styles.orbSlot, { opacity: under }]}>
                <Ico d={t.icon} size={21} c={IDLE} sw={1.7} />
              </Animated.View>
              <View style={{ alignSelf: 'stretch' }}>
                <Animated.View style={{ opacity: under }}>
                  <Tx size={10} w={500} c={IDLE} center lines={1}>
                    {t.label}
                  </Tx>
                </Animated.View>
                <Animated.View style={[StyleSheet.absoluteFill, { opacity: over }]}>
                  <Tx size={10} w={600} c={LABEL_ON} center lines={1}>
                    {t.label}
                  </Tx>
                </Animated.View>
              </View>
            </View>
          );
        })}
      </View>

      {itemW ? (
        // шарик над плашкой (линза выходит за край); касания проходят к ряду под ним
        <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ position: 'absolute', left: row.x, top: row.y, width: itemW, height: row.h, transform: [{ translateX: anim.tx }] }}>
          <Animated.View style={{ position: 'absolute', left: side, top: ORB_TOP, width: ORB, height: ORB, transform: [{ scaleX: anim.sx }, { scaleY: anim.sy }] }}>
            {/* покой: шарик Фина — мятный перелив, блик, светлая кромка и свечение; значок в нём тёмный */}
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim.restOpacity }]}>
              <View style={[StyleSheet.absoluteFill, styles.orbGlow]} />
              <View style={[StyleSheet.absoluteFill, { borderRadius: R, overflow: 'hidden' }]}>
                <LinearGradient colors={[FIN.light, FIN.mid, FIN.deep]} locations={[0, 0.52, 1]} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
                <LinearGradient colors={['rgba(255,255,255,.55)', 'rgba(255,255,255,0)']} locations={[0, 0.5]} style={StyleSheet.absoluteFill} />
                <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scaleX: anim.unSx }, { scaleY: anim.unSy }] }]}>{copy(ON_ORB)}</Animated.View>
              </View>
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.orbRim]} />
            </Animated.View>
            {/* линза: приподнятое светлое стекло с мятной кромкой, значки под ней крупнее и бирюзовые */}
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim.lensOpacity, transform: [{ scaleX: anim.lensX }, { scaleY: anim.lensY }] }]}>
              <View style={[StyleSheet.absoluteFill, styles.lensShadow, { borderRadius: R }]} />
              <View style={[StyleSheet.absoluteFill, { borderRadius: R, overflow: 'hidden' }]}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(240,252,248,.82)' }]} />
                <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scaleX: anim.magX }, { scaleY: anim.magY }] }]}>{copy(LENS.tint)}</Animated.View>
                <LinearGradient pointerEvents="none" colors={['rgba(255,255,255,.7)', 'rgba(255,255,255,0)']} locations={[0, 0.5]} style={StyleSheet.absoluteFill} />
                <LinearGradient pointerEvents="none" colors={['rgba(87,230,196,0)', 'rgba(87,230,196,.22)']} locations={[0.5, 1]} style={StyleSheet.absoluteFill} />
              </View>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Svg width={ORB} height={ORB}>
                  <Defs>
                    <SvgGradient id="navRim" x1="0" y1="0" x2="1" y2="1">
                      <Stop offset="0" stopColor="#FFFFFF" stopOpacity="1" />
                      <Stop offset="0.4" stopColor={FIN.glow} stopOpacity="0.55" />
                      <Stop offset="1" stopColor={FIN.deep} stopOpacity="0.9" />
                    </SvgGradient>
                  </Defs>
                  <Circle cx={R} cy={R} r={R - 0.7} fill="none" stroke="url(#navRim)" strokeWidth={1.3} />
                </Svg>
              </View>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Матовое стекло плашки: в вебе — размытие фона, на iPhone — светлый BlurView, на Android — плотная заливка. */
function Frost() {
  if (WEB) {
    const css = 'blur(22px) saturate(1.6)';
    return <View style={[StyleSheet.absoluteFill, { backdropFilter: css, WebkitBackdropFilter: css } as never]} />;
  }
  if (Platform.OS === 'android') return <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(250,253,252,.96)' }]} />;
  return <BlurView tint="light" intensity={60} style={StyleSheet.absoluteFill} />;
}

/** Пункт для копий внутри шарика: значок в том же месте, что в нижнем ряду (подпись в шарик не попадает). */
function Cell({ t, tint, label }: { t: NavItem; tint: string; label: boolean }) {
  return (
    <View style={styles.cell}>
      <View style={styles.orbSlot}>
        <Ico d={t.icon} size={21} c={tint} sw={1.9} />
      </View>
      {label ? (
        <Tx size={10} w={500} c={tint}>
          {t.label}
        </Tx>
      ) : (
        <View style={{ height: 13 }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: BAR_H,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(196,228,220,.9)',
    paddingHorizontal: 6,
    justifyContent: 'center',
    zIndex: 11,
    shadowColor: '#0E4C52',
    shadowOpacity: 0.16,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  row: { flexDirection: 'row', height: BAR_H - 2 },
  cell: { flex: 1, alignItems: 'center', paddingTop: ORB_TOP },
  orbSlot: { width: ORB, height: ORB, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  orbGlow: { borderRadius: ORB / 2, backgroundColor: FIN.mid, shadowColor: FIN.glow, shadowOpacity: 0.75, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } },
  orbRim: { borderRadius: ORB / 2, borderWidth: 1, borderColor: 'rgba(233,255,248,.7)' },
  lensShadow: { backgroundColor: 'rgba(255,255,255,.4)', shadowColor: '#0E4C52', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
});
