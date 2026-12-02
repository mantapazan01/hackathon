/**
 * Нижнее меню банка (итоговый макет: тёмная плашка #111315, радиус 22) с жидкой «каплей», как в iOS 26:
 * — в покое под активным пунктом светлая капсула, пункт белый;
 * — нажали на пункт — капля приподнимается стеклянной линзой и перетекает к нему, вытягиваясь на ходу, с лёгким перехлёстом;
 * — зажали меню — линзу можно вести пальцем по пунктам (щелчок на каждом), отпустили — раздел открывается;
 * — под линзой пункты увеличены и мятные; «Создать» и «Продукты» — действия: капля возвращается на раздел.
 * Меню одно на все разделы банка (app/bank/_layout), поэтому при смене раздела капля перетекает, а не появляется заново.
 */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, PanResponder, Platform, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient as SvgGradient, Rect, Stop } from 'react-native-svg';
import { C, Ico, Tx, useFrame } from './kit';

const NATIVE = Platform.OS !== 'web';

export interface NavItem {
  key: string;
  label: string;
  icon: string[];
  /** раздел (капля остаётся на нём) или действие (капля возвращается) */
  section: boolean;
}

const IDLE = '#8E959B';
const PILL_SIDE = 3;
const PILL_TOP = 4;
const PILL_BOTTOM = 4;
const PILL_R = 16;
const LENS = { sx: 1.3, sy: 1.22, mag: 1.16, tint: C.mint };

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

  const pillW = itemW - PILL_SIDE * 2;
  const pillH = row.h - PILL_TOP - PILL_BOTTOM;
  const lensR = Math.min(pillW, pillH) / 2;
  const copy = (tint: string, strong: boolean) => (
    <Animated.View style={[styles.row, { position: 'absolute', left: -PILL_SIDE, top: -PILL_TOP, width: row.w, height: row.h, transform: [{ translateX: anim.ntx }] }]}>
      {items.map((t) => (
        <Cell key={t.key} t={t} tint={tint} strong={strong} />
      ))}
    </Animated.View>
  );

  return (
    <View style={[styles.bar, { bottom: Math.max(10, bottom - 10) }]}>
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
        {items.map((t, i) => (
          <Animated.View
            key={t.key}
            accessible
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            aria-selected={i === activeIdx}
            onAccessibilityTap={() => onSelect(t.key)}
            style={{ flex: 1, opacity: itemW ? anim.fade[i] : i === activeIdx ? 0 : 1 }}
          >
            <Cell t={t} tint={IDLE} strong={false} />
          </Animated.View>
        ))}
      </View>

      {itemW ? (
        // капля над плашкой меню (линза выходит за край); касания проходят к ряду под ней
        <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ position: 'absolute', left: row.x, top: row.y, width: itemW, height: row.h, transform: [{ translateX: anim.tx }] }}>
          <Animated.View style={{ position: 'absolute', left: PILL_SIDE, right: PILL_SIDE, top: PILL_TOP, bottom: PILL_BOTTOM, transform: [{ scaleX: anim.sx }, { scaleY: anim.sy }] }}>
            {/* покой: светлая капсула, под ней активный пункт белым */}
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim.restOpacity }]}>
              <View style={[StyleSheet.absoluteFill, styles.restPill]} />
              <View style={[StyleSheet.absoluteFill, { borderRadius: PILL_R, overflow: 'hidden' }]}>
                <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scaleX: anim.unSx }, { scaleY: anim.unSy }] }]}>{copy('#fff', true)}</Animated.View>
              </View>
            </Animated.View>
            {/* линза: приподнятое стекло с радужной кромкой, пункты под ней крупнее и мятные */}
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim.lensOpacity, transform: [{ scaleX: anim.lensX }, { scaleY: anim.lensY }] }]}>
              <View style={[StyleSheet.absoluteFill, styles.lensShadow, { borderRadius: lensR }]} />
              <View style={[StyleSheet.absoluteFill, { borderRadius: lensR, overflow: 'hidden' }]}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(17,19,21,.6)' }]} />
                <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scaleX: anim.magX }, { scaleY: anim.magY }] }]}>{copy(LENS.tint, true)}</Animated.View>
                <LinearGradient pointerEvents="none" colors={['rgba(255,255,255,.24)', 'rgba(255,255,255,0)']} locations={[0, 0.5]} style={StyleSheet.absoluteFill} />
                <LinearGradient pointerEvents="none" colors={['rgba(87,230,196,0)', 'rgba(87,230,196,.16)']} locations={[0.55, 1]} style={StyleSheet.absoluteFill} />
              </View>
              {pillW > 0 && pillH > 0 ? (
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                  <Svg width={pillW} height={pillH}>
                    <Defs>
                      <SvgGradient id="navRim" x1="0" y1="0" x2="1" y2="1">
                        <Stop offset="0" stopColor="#C9FFF0" stopOpacity="0.95" />
                        <Stop offset="0.3" stopColor="#FFFFFF" stopOpacity="0.35" />
                        <Stop offset="0.62" stopColor="#FFC6EE" stopOpacity="0.55" />
                        <Stop offset="1" stopColor="#9FD6FF" stopOpacity="0.9" />
                      </SvgGradient>
                    </Defs>
                    <Rect x={0.7} y={0.7} width={pillW - 1.4} height={pillH - 1.4} rx={lensR - 0.7} ry={lensR - 0.7} fill="none" stroke="url(#navRim)" strokeWidth={1.3} />
                  </Svg>
                </View>
              ) : null}
            </Animated.View>
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Пункт меню: значок 22 и подпись 10/500 — одинаково в нижнем ряду и в копиях внутри капли (совпадают до точки). */
function Cell({ t, tint, strong }: { t: NavItem; tint: string; strong: boolean }) {
  return (
    <View style={styles.cell}>
      <Ico d={t.icon} size={22} c={tint} sw={strong ? 1.9 : 1.7} />
      <Tx size={10} w={500} c={tint}>
        {t.label}
      </Tx>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: 64,
    borderRadius: 22,
    backgroundColor: '#111315',
    paddingHorizontal: 6,
    justifyContent: 'center',
    zIndex: 11,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 12 },
  },
  row: { flexDirection: 'row', height: 64 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  restPill: { borderRadius: PILL_R, backgroundColor: 'rgba(255,255,255,.10)', borderWidth: 1, borderColor: 'rgba(255,255,255,.07)' },
  lensShadow: { backgroundColor: 'rgba(255,255,255,.05)', shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
});
