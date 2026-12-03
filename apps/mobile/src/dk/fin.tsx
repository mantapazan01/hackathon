/**
 * Фин — маскот помощника: стеклянная бирюзовая капля с глазами. Рисуется кодом (SVG + Animated), а не картинкой,
 * чтобы глаза жили: моргают, смотрят по сторонам, меняют настроение.
 *
 * Настроения — как на эскизе:
 *  idle  — два вертикальных глаза ▮ ▮ (ждёт, слушает);
 *  calm  — две черточки — — (упрощённый режим, нет связи: «дремлет»);
 *  happy — дуги ^ ^ (платёж принят банком, всё в порядке);
 *  think — глаза разной высоты ▮ ▯ и взгляд в сторону (разбираю фразу, проверяю).
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useActive } from './active';
import { Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';

export type FinMood = 'idle' | 'calm' | 'happy' | 'think';

const NATIVE = Platform.OS !== 'web';

// форма глаза для настроения: масштаб по X/Y относительно «▮», сдвиг по Y (доли высоты глаза)
type EyeShape = { sx: number; sy: number; dy: number };
const SHAPES: Record<Exclude<FinMood, 'happy'>, [EyeShape, EyeShape]> = {
  idle: [
    { sx: 1, sy: 1, dy: 0 },
    { sx: 1, sy: 1, dy: 0 },
  ],
  calm: [
    { sx: 1.75, sy: 0.16, dy: 0.05 },
    { sx: 1.75, sy: 0.16, dy: 0.05 },
  ],
  think: [
    { sx: 1, sy: 1, dy: 0 },
    { sx: 1, sy: 0.5, dy: 0 },
  ],
};

export function Fin({
  size = 40,
  mood = 'idle',
  float = false,
  glow = false,
  still = false,
  style,
}: {
  size?: number;
  mood?: FinMood;
  /** Лёгкое покачивание вверх-вниз (плавающая кнопка, пустой чат). */
  float?: boolean;
  /** Отражение-свечение под шаром; включили — не вспыхивает, а мягко растекается из-под шара. */
  glow?: boolean;
  /** Без моргания (старые ответы в ленте — живой только последний). */
  still?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const id = useId().replace(/:/g, '');
  const ew = Math.max(2, size * 0.088); // ширина глаза
  const eh = size * 0.25; // высота глаза
  const gap = size * 0.15; // от центра до глаза
  const cy = size * 0.47; // глаза чуть выше центра

  // анимируемые формы глаз
  const eyes = useRef(
    [0, 1].map(() => ({ sx: new Animated.Value(1), sy: new Animated.Value(1), dy: new Animated.Value(0) })),
  ).current;
  const happyOp = useRef(new Animated.Value(mood === 'happy' ? 1 : 0)).current;
  const blink = useRef(new Animated.Value(1)).current;
  const look = useRef(new Animated.Value(0)).current;
  const bob = useRef(new Animated.Value(0)).current;
  // платформа-свечение: проявляется и расширяется из-под шара, когда glow включили (и при появлении)
  const glowIn = useRef(new Animated.Value(0)).current;
  const [hasGlow, setHasGlow] = useState(glow);
  if (glow && !hasGlow) setHasGlow(true);
  useEffect(() => {
    const a = Animated.timing(glowIn, { toValue: glow ? 1 : 0, duration: glow ? 900 : 200, delay: glow ? 60 : 0, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [glow, glowIn]);

  // смена настроения — перетекание формы глаз
  useEffect(() => {
    const anims: Animated.CompositeAnimation[] = [
      Animated.timing(happyOp, { toValue: mood === 'happy' ? 1 : 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
    ];
    if (mood !== 'happy') {
      SHAPES[mood].forEach((s, i) => {
        anims.push(Animated.spring(eyes[i].sx, { toValue: s.sx, damping: 14, stiffness: 260, useNativeDriver: NATIVE }));
        anims.push(Animated.spring(eyes[i].sy, { toValue: s.sy, damping: 14, stiffness: 260, useNativeDriver: NATIVE }));
        anims.push(Animated.spring(eyes[i].dy, { toValue: s.dy * eh, damping: 16, stiffness: 240, useNativeDriver: NATIVE }));
      });
    }
    Animated.parallel(anims).start();
  }, [mood, eh, eyes, happyOp]);

  // экран не виден (под чатом, соседняя страница, свёрнуто) — Фин не моргает и не качается
  const active = useActive();
  // моргание раз в 2,5–5 с (в «спокойном» и «довольном» глаза и так узкие — не моргаем)
  useEffect(() => {
    if (!active || still || mood === 'calm' || mood === 'happy') return;
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      t = setTimeout(
        () => {
          if (!alive) return;
          const twice = Math.random() < 0.25;
          const one = [
            Animated.timing(blink, { toValue: 0.08, duration: 70, easing: Easing.in(Easing.quad), useNativeDriver: NATIVE }),
            Animated.timing(blink, { toValue: 1, duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
          ];
          Animated.sequence(twice ? [...one, Animated.delay(90), ...one] : one).start(loop);
        },
        2500 + Math.random() * 2500,
      );
    };
    loop();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [mood, blink, still, active]);

  // «думает» — взгляд влево-вправо
  useEffect(() => {
    if (mood !== 'think' || !active) {
      Animated.spring(look, { toValue: 0, damping: 16, stiffness: 200, useNativeDriver: NATIVE }).start();
      return;
    }
    const a = Animated.loop(
      Animated.sequence([
        Animated.timing(look, { toValue: 1, duration: 420, easing: Easing.inOut(Easing.cubic), useNativeDriver: NATIVE }),
        Animated.delay(520),
        Animated.timing(look, { toValue: -0.6, duration: 520, easing: Easing.inOut(Easing.cubic), useNativeDriver: NATIVE }),
        Animated.delay(380),
      ]),
    );
    a.start();
    return () => a.stop();
  }, [mood, look, active]);

  // покачивание
  useEffect(() => {
    if (!float || !active) return;
    const a = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: NATIVE }),
        Animated.timing(bob, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: NATIVE }),
      ]),
    );
    a.start();
    return () => a.stop();
  }, [float, bob, active]);

  const lift = bob.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.06] });
  const shadowScale = bob.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] });
  const lookX = look.interpolate({ inputRange: [-1, 1], outputRange: [-size * 0.07, size * 0.07] });
  const pillsOp = happyOp.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const arc = size * 0.075; // полуширина дуги ^
  const sw = Math.max(1.6, size * 0.045);

  return (
    <View style={[{ width: size, height: size }, style]} pointerEvents="none" accessible={false}>
      {hasGlow ? (
        <Animated.View
          style={{
            position: 'absolute',
            left: size * 0.12,
            right: size * 0.12,
            top: size * 0.96,
            height: size * 0.16,
            borderRadius: size,
            backgroundColor: 'rgba(47,211,176,.22)',
            opacity: glowIn,
            transform: [{ scaleX: Animated.multiply(shadowScale, glowIn.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] })) }],
          }}
        />
      ) : null}
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: lift }] }}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Defs>
            <RadialGradient id={`b${id}`} cx="34%" cy="28%" r="78%" fx="30%" fy="22%">
              <Stop offset="0" stopColor="#7FF2D6" />
              <Stop offset="0.28" stopColor="#2FB8A3" />
              <Stop offset="0.66" stopColor="#11706F" />
              <Stop offset="1" stopColor="#073B3F" />
            </RadialGradient>
            <RadialGradient id={`h${id}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor="#E9FFF8" stopOpacity="0.85" />
              <Stop offset="1" stopColor="#E9FFF8" stopOpacity="0" />
            </RadialGradient>
            <RadialGradient id={`r${id}`} cx="50%" cy="100%" r="60%">
              <Stop offset="0" stopColor="#57E6C4" stopOpacity="0.35" />
              <Stop offset="1" stopColor="#57E6C4" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx="50" cy="50" r="48.5" fill={`url(#b${id})`} />
          {/* вихрь внутри стекла */}
          <Path d="M30 78 C 50 92, 86 74, 80 48 C 76 30, 58 26, 50 34" stroke="#BFFFF0" strokeOpacity="0.1" strokeWidth="5" fill="none" strokeLinecap="round" />
          <Path d="M48 86 C 70 88, 90 66, 84 46" stroke="#BFFFF0" strokeOpacity="0.08" strokeWidth="3" fill="none" strokeLinecap="round" />
          {/* отсвет снизу и блик сверху слева */}
          <Ellipse cx="54" cy="84" rx="30" ry="12" fill={`url(#r${id})`} />
          <Ellipse cx="34" cy="26" rx="20" ry="12" fill={`url(#h${id})`} transform="rotate(-24 34 26)" />
          <Circle cx="50" cy="50" r="48.5" stroke="#CFFFF2" strokeOpacity="0.42" strokeWidth="1.4" fill="none" />
        </Svg>

        {/* глаза ▮ ▮ / — — / ▮ ▯ */}
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, opacity: pillsOp, transform: [{ translateX: lookX }] }}>
          {eyes.map((e, i) => (
            <Animated.View
              key={i}
              style={{
                position: 'absolute',
                width: ew,
                height: eh,
                borderRadius: ew / 2,
                backgroundColor: '#fff',
                left: size / 2 + (i ? gap : -gap) - ew / 2,
                top: cy - eh / 2,
                shadowColor: '#BFFFF0',
                shadowOpacity: 0.6,
                shadowRadius: size * 0.04,
                transform: [{ translateY: e.dy }, { scaleX: e.sx }, { scaleY: Animated.multiply(e.sy, blink) }],
              }}
            />
          ))}
        </Animated.View>

        {/* довольный ^ ^ */}
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, opacity: happyOp }}>
          <Svg width={size} height={size}>
            {[-1, 1].map((k) => {
              const x = size / 2 + k * gap;
              const y = cy + arc * 0.3;
              return <Path key={k} d={`M${x - arc} ${y} Q ${x} ${y - arc * 1.5} ${x + arc} ${y}`} stroke="#fff" strokeWidth={sw} strokeLinecap="round" fill="none" />;
            })}
          </Svg>
        </Animated.View>
      </Animated.View>
    </View>
  );
}
