/**
 * Набор элементов по макетам «ИИ-помощник бизнес-банка · все экраны» (дизайн-проект команды, 19 экранов 390×844).
 * Значения — из вёрстки макетов: фон #040706, текст #F2F6F3, вторичный .6, третичный .42, мятный #8CF0BA,
 * стекло .gl (градиент .085 → .028, размытие 28, тень, кромка 155°), лист с радиусом 38 и свечением снизу.
 * Шрифт — Golos Text из файлов приложения (правило 2: не Google Fonts в рантайме).
 */
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useActive } from './active';
import { Children, isValidElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { justClosedOverlay } from './launch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Ellipse, LinearGradient as SvgLinear, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatDate, formatMoneyParts } from '@app/shared';
import { useSession } from '../state/session';
import { ICONS } from '../theme/icons';
import { toast } from '../ui/toast';
import { useVoice, type VoicePhase } from '../voice/useVoice';

export const WEB = Platform.OS === 'web';
const NATIVE = !WEB;

export const C = {
  bg: '#03090A',
  text: '#F2F6F3',
  sec: 'rgba(242,246,243,.6)',
  ter: 'rgba(242,246,243,.42)',
  mint: '#57E6C4',
  green: '#2FD3B0',
  ink: '#04120C',
  line: 'rgba(255,255,255,.09)',
  fill: 'rgba(255,255,255,.07)',
  coral: '#FF8E80',
  amber: '#FFD27A',
} as const;

// ---------------------------------------------------------------------------
// координаты макета → экран телефона

/**
 * Макеты сняты при верхнем отступе 56 (шапка) и нижнем 26. На телефоне шапка встаёт под «островок»:
 * dy — сдвиг всех вертикальных координат макета, bottom — нижний отступ с учётом полоски «домой».
 */
export function useFrame() {
  const ins = useSafeAreaInsets();
  if (WEB) return { dy: 0, bottom: 26, top: 56 };
  const dy = Math.max(0, ins.top + 12 - 56);
  return { dy, bottom: Math.max(14, 26 + ins.bottom - 34), top: 56 + dy };
}

// ---------------------------------------------------------------------------
// текст

type W = 300 | 400 | 500 | 600;
/** Шрифт итоговых макетов — Golos Text (OFL, файлы в assets/fonts; начертания 400/500/600 нарезаны из переменного). */
function family(_size: number, w: W): string {
  return w >= 600 ? 'GolosText-SemiBold' : w >= 500 ? 'GolosText-Medium' : 'GolosText-Regular';
}

/** Текст макета: размер, начертание, цвет, разрядка в em — как в вёрстке (Golos Text, без поправок). */
export function Tx({
  children,
  size = 15,
  w = 400,
  c = C.text,
  ls = 0,
  lh,
  center,
  lines,
  style,
  selectable,
  onPress,
  label,
}: {
  children: ReactNode;
  size?: number;
  w?: W;
  c?: string;
  ls?: number;
  lh?: number;
  center?: boolean;
  lines?: number;
  style?: StyleProp<TextStyle>;
  selectable?: boolean;
  /** нажимаемый фрагмент текста (число-факт → паспорт решения) */
  onPress?: () => void;
  label?: string;
}) {
  const tight = 0;
  return (
    <Text
      numberOfLines={lines}
      allowFontScaling={false}
      selectable={selectable}
      onPress={onPress}
      accessibilityRole={onPress ? 'link' : undefined}
      accessibilityLabel={label}
      suppressHighlighting
      style={[
        { fontFamily: family(size, w), fontSize: size, color: c, letterSpacing: (ls + tight) * size, fontVariant: ['tabular-nums'] },
        lh ? { lineHeight: size * lh } : null,
        center ? { textAlign: 'center' } : null,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** «ИП Соколов Дмитрий Андреевич» → «ИП Соколов Д. А.»; short — только «ИП Соколов». */
export function shortName(name: string, short = false): string {
  const m = /^ИП\s+(\S+)\s+(\S)\S*\s+(\S)\S*/.exec(name);
  if (!m) return name;
  return short ? `ИП ${m[1]}` : `ИП ${m[1]} ${m[2]}. ${m[3]}.`;
}

/** Неразрывные пробелы в коротких словах, как в макетах (на&nbsp;счетах, до&nbsp;28). */
export const nb = (s: string) => s.replace(/(^|\s)(в|на|до|не|по|за|из|от|со|с|к|у|о|и|а|№)\s/gi, '$1$2\u00a0');

// ---------------------------------------------------------------------------
// иконки (контур, viewBox 24)

export function Ico({ d, size = 20, c = C.text, sw = 1.8, name }: { d?: string[]; name?: string; size?: number; c?: string; sw?: number }) {
  const paths = d ?? ICONS[name ?? ''] ?? [];
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
        {paths.map((p, i) => (
          <Path key={i} d={p} />
        ))}
      </Svg>
    </View>
  );
}
export const P = {
  back: ['M14.5 5.5L8 12l6.5 6.5'],
  next: ['M9.5 6l6 6-6 6'],
  close: ['M7 7l10 10', 'M17 7L7 17'],
  plus: ['M12 5.5v13', 'M5.5 12h13'],
  mic: ['M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3z', 'M5.5 11.5a6.5 6.5 0 0 0 13 0', 'M12 18v2.5'],
  wave: ['M5 10.5v3', 'M8.5 7.5v9', 'M12 5v14', 'M15.5 8.5v7', 'M19 10.5v3'],
  arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
  send: ['M12 19V5', 'M6 11l6-6 6 6'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5'],
  down: ['M7 10l5 5 5-5'],
  retry: ['M4 12a8 8 0 0 1 13.7-5.6L20 8.5', 'M20 4v4.5h-4.5', 'M20 12a8 8 0 0 1-13.7 5.6L4 15.5', 'M4 20v-4.5h4.5'],
  swap: ['M5 8.5h13', 'M15 5l3.5 3.5L15 12', 'M19 15.5H6', 'M9 12l-3.5 3.5L9 19'],
  key: ['M8 15a4 4 0 1 1 3.2-6.4L20 8.6V12h-2.5v2.4H15', 'M8 13.5h.01'],
};

// ---------------------------------------------------------------------------
// нажатие

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Tap({
  onPress,
  children,
  style,
  label,
  scale = 0.955,
  haptic = true,
  disabled,
  hitSlop,
}: {
  onPress?: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  label?: string;
  scale?: number;
  haptic?: boolean;
  disabled?: boolean;
  hitSlop?: number;
}) {
  const s = useRef(new Animated.Value(1)).current;
  // как .press в макетах: вниз — быстро (90 мс), назад — пружиной с лёгким перехлёстом (cubic-bezier(.2,1.5,.4,1))
  const to = (v: number) =>
    v < 1
      ? Animated.timing(s, { toValue: v, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }).start()
      : Animated.spring(s, { toValue: 1, stiffness: 320, damping: 13, mass: 0.8, useNativeDriver: NATIVE }).start();
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={hitSlop}
      onPressIn={() => to(scale)}
      onPressOut={() => to(1)}
      onPress={() => {
        if (NATIVE && haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress?.();
      }}
      style={[style as ViewStyle, { transform: [{ scale: s }] }, disabled ? { opacity: 0.5 } : null]}
    >
      {children}
    </AnimatedPressable>
  );
}

// ---------------------------------------------------------------------------
// стекло .gl: градиент, размытие, тень, блик сверху и кромка 155°

/** Путь скруглённого прямоугольника с разными радиусами углов (кромка пузыря 22 22 6 22). */
function roundRect(w: number, h: number, r: [number, number, number, number], inset = 0.5): string {
  const [tl, tr, br, bl] = r.map((x) => Math.max(0, Math.min(x, w / 2, h / 2) - inset));
  const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset;
  return `M${x0 + tl} ${y0}H${x1 - tr}A${tr} ${tr} 0 0 1 ${x1} ${y0 + tr}V${y1 - br}A${br} ${br} 0 0 1 ${x1 - br} ${y1}H${x0 + bl}A${bl} ${bl} 0 0 1 ${x0} ${y1 - bl}V${y0 + tl}A${tl} ${tl} 0 0 1 ${x0 + tl} ${y0}Z`;
}

let edgeId = 0;
/** Кромка стекла: градиентная рамка 1 pt (.44 → .07 → .02 → .2), как .gl::before в макетах. */
export function Edge({ r, strong = 1 }: { r: number | [number, number, number, number]; strong?: number }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const id = useRef(`e${++edgeId}`).current;
  const radii: [number, number, number, number] = typeof r === 'number' ? [r, r, r, r] : r;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size ? (
        <Svg width={size.w} height={size.h}>
          <Defs>
            <SvgLinear id={id} x1="0.29" y1="0.05" x2="0.71" y2="0.95">
              <Stop offset="0" stopColor="#fff" stopOpacity={0.44 * strong} />
              <Stop offset="0.28" stopColor="#fff" stopOpacity={0.07 * strong} />
              <Stop offset="0.62" stopColor="#fff" stopOpacity={0.02 * strong} />
              <Stop offset="1" stopColor="#fff" stopOpacity={0.2 * strong} />
            </SvgLinear>
          </Defs>
          <Path d={roundRect(size.w, size.h, radii)} fill="none" stroke={`url(#${id})`} strokeWidth={1} />
        </Svg>
      ) : null}
    </View>
  );
}

/** Размытие подложки: iOS — BlurView, веб — CSS backdrop-filter как в макетах. */
export function Blur({ px = 28, r = 0 }: { px?: number; r?: number | [number, number, number, number] }) {
  const radius: ViewStyle = typeof r === 'number' ? { borderRadius: r } : { borderTopLeftRadius: r[0], borderTopRightRadius: r[1], borderBottomRightRadius: r[2], borderBottomLeftRadius: r[3] };
  if (WEB) {
    const css = `blur(${px}px) saturate(1.5)`;
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, radius, { backdropFilter: css, WebkitBackdropFilter: css } as unknown as ViewStyle]} />;
  }
  if (Platform.OS === 'android') return <View pointerEvents="none" style={[StyleSheet.absoluteFill, radius, { backgroundColor: 'rgba(10,16,13,.82)' }]} />;
  return <BlurView pointerEvents="none" tint="dark" intensity={Math.min(60, px)} style={[StyleSheet.absoluteFill, radius, { overflow: 'hidden' }]} />;
}

/** Стекло .gl. r — радиус или четыре радиуса (tl, tr, br, bl). */
export function Gl({
  r = 22,
  children,
  style,
  shadow = true,
  // настоящее размытие под каждым стеклом на телефоне — самое дорогое в интерфейсе (а над живым сиянием шапки
  // оно пересчитывается каждый кадр): по умолчанию только в вебе, на телефоне — плотнее заливка того же стекла
  blur = WEB,
  bg,
}: {
  r?: number | [number, number, number, number];
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  shadow?: boolean;
  blur?: boolean;
  /** своя заливка вместо градиента .085 → .028 */
  bg?: ReactNode;
}) {
  const radius: ViewStyle = typeof r === 'number' ? { borderRadius: r } : { borderTopLeftRadius: r[0], borderTopRightRadius: r[1], borderBottomRightRadius: r[2], borderBottomLeftRadius: r[3] };
  return (
    <View style={[radius, shadow ? styles.glShadow : null, style]}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, radius, { overflow: 'hidden' }]}>
        {blur ? <Blur px={28} r={r} /> : null}
        {bg ?? <LinearGradient colors={blur ? ['rgba(255,255,255,.085)', 'rgba(255,255,255,.028)'] : ['rgba(255,255,255,.13)', 'rgba(255,255,255,.055)']} style={StyleSheet.absoluteFill} />}
        <View style={{ position: 'absolute', top: 0, left: 14, right: 14, height: 1, backgroundColor: 'rgba(255,255,255,.07)' }} />
      </View>
      <Edge r={r} />
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// фон экрана: #040706, зелёное свечение, зерно, подпись прототипа

let glowId = 0;
/** Радиальное пятно (CSS radial-gradient closest-side): цвета по кольцам от центра к краю. */
export function Blob({ left, top, bottom, width, height, stops, style }: { left: number; top?: number; bottom?: number; width: number; height: number; stops: Array<[number, string, number]>; style?: StyleProp<ViewStyle> }) {
  const id = useRef(`g${++glowId}`).current;
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', left, top, bottom, width, height }, style]}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%">
            {stops.map(([o, c, a]) => (
              <Stop key={o} offset={o} stopColor={c} stopOpacity={a} />
            ))}
          </RadialGradient>
        </Defs>
        <Ellipse cx={width / 2} cy={height / 2} rx={width / 2} ry={height / 2} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const GRAIN = require('../../assets/dk/grain.png');
/**
 * Зерно фона — только в вебе (повтор картинки). На iPhone повтор (resizeMode="repeat") рисовал зерно лишь в первой
 * плитке 160 × 160 pt — заметный квадрат сверху слева, остальной фон был гладким. Команде нравится гладкий фон,
 * поэтому на телефоне зерна нет совсем.
 */
export function Grain({ opacity }: { opacity: number }) {
  if (!WEB) return null;
  return <Image source={GRAIN} resizeMode="repeat" style={[StyleSheet.absoluteFill, { opacity }]} />;
}

let rippleId = 0;
/**
 * «Круги на воде» макетов: repeating-radial-gradient с шагом 190 (кольцо светлее на 130) и мягкое свечение под ними.
 * cx, cy — центр в долях экрана (макеты: 82 % · 36 % у помощника, 78 % · 30 % у шапки банка).
 */
export function Ripple({ cx = 0.82, cy = 0.36, ring = 'rgb(87,230,196)', ringA = 0.036, glow = [['rgb(22,150,140)', 0.22], ['rgb(10,72,74)', 0.11]] as Array<[string, number]>, glowR = 0.7 }: { cx?: number; cy?: number; ring?: string; ringA?: number; glow?: Array<[string, number]>; glowR?: number }) {
  const id = useRef(`r${++rippleId}`).current;
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const R = 900;
  const stops: Array<[number, number]> = [];
  for (let p = 0; p < R; p += 190) stops.push([p / R, 0], [(p + 70) / R, 0], [(p + 130) / R, ringA], [(p + 190) / R, 0]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {box ? (
        <Svg width={box.w} height={box.h}>
          <Defs>
            <RadialGradient id={`${id}g`} cx={box.w * cx} cy={box.h * cy} r={Math.max(box.w, box.h) * glowR} gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={glow[0][0]} stopOpacity={glow[0][1]} />
              <Stop offset="0.57" stopColor={glow[1]?.[0] ?? glow[0][0]} stopOpacity={glow[1]?.[1] ?? 0} />
              <Stop offset="1" stopColor={glow[1]?.[0] ?? glow[0][0]} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id={`${id}r`} cx={box.w * cx} cy={box.h * cy} r={R} gradientUnits="userSpaceOnUse">
              {stops.map(([o, a], i) => (
                <Stop key={i} offset={Math.min(1, o)} stopColor={ring} stopOpacity={a} />
              ))}
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={box.w} height={box.h} fill={`url(#${id}g)`} />
          <Rect x={0} y={0} width={box.w} height={box.h} fill={`url(#${id}r)`} />
        </Svg>
      ) : null}
    </View>
  );
}

/** Фон экрана помощника: #03090A, бирюзовое свечение и «круги на воде», зерно, подпись «Прототип · …». */
export function Screen({
  children,
  glow = true,
  caption = true,
  date,
  style,
  captionColor = C.ter,
}: {
  children?: ReactNode;
  glow?: boolean | null;
  caption?: boolean;
  date?: string;
  style?: StyleProp<ViewStyle>;
  captionColor?: string;
}) {
  const { dy } = useFrame();
  const { session } = useSession();
  const day = date ?? (session ? formatDate(session.calcDate) : undefined);
  return (
    <View style={[{ flex: 1, backgroundColor: C.bg, overflow: 'hidden' }, style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {glow ? <Ripple /> : null}
        <Grain opacity={0.55} />
      </View>
      {caption ? <Caption day={day} color={captionColor} dy={dy} /> : null}
      {children}
    </View>
  );
}

export function Caption({ day, color, dy }: { day?: string; color: string; dy: number }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 30 + (WEB ? 0 : dy + 14), left: 0, right: 0, alignItems: 'center', zIndex: 20 }}>
      <Tx size={11} ls={0.02} c={color}>
        Прототип · демо-данные{day ? ` · ${day}` : ''}
      </Tx>
    </View>
  );
}

// ---------------------------------------------------------------------------
// шапка: стеклянная круглая «назад» 44 + заголовок 15/500; справа — что угодно

export function Header({ title, onBack, right, top = 56, backLabel = 'Назад', icon = P.back }: { title?: ReactNode; onBack?: () => void; right?: ReactNode; top?: number; backLabel?: string; icon?: string[] }) {
  const { dy } = useFrame();
  return (
    <View style={{ position: 'absolute', left: 20, right: 20, top: top + dy, height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, zIndex: 10 }}>
      {onBack ? (
        <Tap onPress={onBack} label={backLabel} scale={0.92}>
          <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ico d={icon} size={21} />
          </Gl>
        </Tap>
      ) : null}
      <View style={{ flex: 1 }}>{typeof title === 'string' ? <Tx size={15} w={500} lines={1}>{title}</Tx> : title}</View>
      {right}
    </View>
  );
}

/** Маленькая стеклянная пилюля: «● Модель на устройстве», «сегодня», «● Цепочка цела». */
export function Pill({ children, dot, h = 34, style }: { children: ReactNode; dot?: string; h?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <Gl r={h / 2} shadow={false} style={[{ height: h, paddingHorizontal: h > 30 ? 13 : 11, flexDirection: 'row', alignItems: 'center', gap: 7 }, style]}>
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} /> : null}
      {typeof children === 'string' ? <Tx size={13} w={500} lines={1}>{children}</Tx> : children}
    </Gl>
  );
}

/** Пузырь вопроса справа: стекло, углы 22 22 6 22, 16/1.32, ширина до 296. */
export function Bubble({ text }: { text: string }) {
  return (
    <Gl r={[22, 22, 6, 22]} style={{ alignSelf: 'flex-end', maxWidth: 296, paddingVertical: 11, paddingHorizontal: 16 }}>
      <Tx size={16} lh={1.32}>
        {text}
      </Tx>
    </Gl>
  );
}

/** Крупная сумма: 58/500/−.05em, копейки .42, «BYN» 15/500 вторичным. */
export function Amount({ kopecks, size = 58, unit = false, c = C.text }: { kopecks: number; size?: number; unit?: boolean; c?: string }) {
  const p = formatMoneyParts(kopecks);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', marginLeft: -2 }}>
      <Tx size={size} w={500} ls={-0.05} c={c} lh={1} lines={1}>
        {p.sign}
        {p.whole}
        <Tx size={size} w={500} ls={-0.05} c={C.ter} lh={1}>
          {p.frac}
        </Tx>
      </Tx>
      {unit ? (
        <Tx size={15} w={500} c={C.sec} style={{ marginLeft: 8 }}>
          BYN
        </Tx>
      ) : null}
    </View>
  );
}

/** Строка «подпись — значение» 52: 15 вторичным слева, 17/500 справа, черта .09. */
export function Kv({ k, v, last, mono, h = 52, onPress }: { k: string; v: ReactNode; last?: boolean; mono?: boolean; h?: number; onPress?: () => void }) {
  const row = (
    <View style={{ minHeight: h, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line }}>
      <Tx size={15} c={C.sec} lines={1} style={{ flexShrink: 0 }}>
        {k}
      </Tx>
      {typeof v === 'string' ? (
        <Tx size={17} w={500} ls={-0.01} lines={1} style={[{ flexShrink: 1, textAlign: 'right' }, mono ? MONO : null]}>
          {v}
        </Tx>
      ) : (
        v
      )}
    </View>
  );
  return onPress ? (
    <Tap onPress={onPress} label={k} scale={0.98}>
      {row}
    </Tap>
  ) : (
    row
  );
}
export const MONO: TextStyle = WEB ? ({ fontFeatureSettings: '"tnum", "zero"' } as unknown as TextStyle) : {};

/** Подпись секции 14 вторичным («Помощник заметил», «На чём основан…»). */
export function Cap({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return (
    <Tx size={14} c={C.sec} style={style}>
      {children}
    </Tx>
  );
}

/** Строка списка 56: текст 17 и шеврон .42 (или своё справа). */
export function Row({ text, right, onPress, last, h = 56, sub }: { text: string; right?: ReactNode; onPress?: () => void; last?: boolean; h?: number; sub?: string }) {
  return (
    <Tap onPress={onPress} label={text} scale={0.98}>
      <View style={{ minHeight: h, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line, paddingVertical: sub ? 9 : 0 }}>
        <View style={{ flex: 1 }}>
          <Tx size={17} ls={-0.01} lines={1}>
            {text}
          </Tx>
          {sub ? (
            <Tx size={14} c={C.sec} style={{ marginTop: 2 }} lines={1}>
              {sub}
            </Tx>
          ) : null}
        </View>
        {right ?? <Ico d={P.next} size={17} c={C.ter} sw={2} />}
      </View>
    </Tap>
  );
}

// ---------------------------------------------------------------------------
// лист снизу: радиус 38, градиент .34 → .82, размытие 18, «ручка», свечение снизу

export function Sheet({ top, children, glow = 1, style, pad = true, enter = true }: { top: number; children?: ReactNode; glow?: number; style?: StyleProp<ViewStyle>; pad?: boolean; enter?: boolean }) {
  const { dy, bottom } = useFrame();
  const r: [number, number, number, number] = [38, 38, 0, 0];
  const v = useRef(new Animated.Value(enter ? 0 : 1)).current;
  const { height: winH } = useWindowDimensions();
  // лист выплывает снизу пружиной (лёгкий перелёт вверх и посадка), а не проявляется на месте
  useEffect(() => {
    if (enter) Animated.spring(v, { toValue: 1, delay: 40, damping: 20, stiffness: 150, mass: 1, useNativeDriver: NATIVE }).start();
  }, [v, enter]);
  return (
    <Animated.View
      style={[
        { position: 'absolute', left: 0, right: 0, top: top + dy, bottom: 0, borderTopLeftRadius: 38, borderTopRightRadius: 38 },
        styles.sheetShadow,
        style,
        { opacity: v.interpolate({ inputRange: [0, 0.25], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [winH * 0.55, 0] }) }] },
      ]}
    >
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderTopLeftRadius: 38, borderTopRightRadius: 38, overflow: 'hidden' }]}>
        <Blur px={18} r={r} />
        <LinearGradient colors={['rgba(8,24,26,.34)', 'rgba(2,8,9,.82)']} locations={[0, 0.58]} style={StyleSheet.absoluteFill} />
        {glow ? (
          <Blob
            left={-45}
            bottom={-215}
            width={480}
            height={390}
            stops={[
              [0, 'rgb(28,190,160)', 0.6 * glow],
              [0.55, 'rgb(10,98,96)', 0.28 * glow],
              [1, 'rgb(10,98,96)', 0],
            ]}
          />
        ) : null}
        <View style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 1, backgroundColor: 'rgba(255,255,255,.07)' }} />
      </View>
      <Edge r={r} />
      <View style={{ alignSelf: 'center', marginTop: 10, width: 36, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.34)' }} />
      <View style={[{ flex: 1 }, pad ? { paddingHorizontal: 20, paddingBottom: bottom } : null]}>{children}</View>
    </Animated.View>
  );
}

/** Затемнение экрана под листом (чат и паспорт поверх банка): проявляется, светлеет при смахивании листа вниз. */
export function Dim({ onPress, drag }: { onPress: () => void; drag?: Animated.Value }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 320, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }).start();
  }, [v]);
  const fade = drag ? Animated.multiply(v, drag.interpolate({ inputRange: [0, 400], outputRange: [1, 0], extrapolate: 'clamp' })) : v;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(2,6,7,.55)', opacity: fade }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onPress} accessibilityLabel="Закрыть" />
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// подсказки-кнопки (стекло 38) и ряд с прокруткой вбок

export function Chip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Tap onPress={onPress} label={label} scale={0.95}>
      <Gl r={19} shadow={false} style={{ height: 38, paddingHorizontal: 15, justifyContent: 'center' }}>
        <Tx size={14} w={500} lines={1}>
          {label}
        </Tx>
      </Gl>
    </Tap>
  );
}

export function Chips({ items, style }: { items: Array<{ label: string; onPress: () => void }>; style?: StyleProp<ViewStyle> }) {
  if (!items.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[{ marginRight: -20, flexGrow: 0 }, style]} contentContainerStyle={{ gap: 8, paddingRight: 20 }}>
      {items.map((c) => (
        <Chip key={c.label} label={c.label} onPress={c.onPress} />
      ))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// поле ввода: большое (стекло 30, плейсхолдер сверху, ряд «+ · микрофон · белый круг») и строка (чат)

function useKeyboardLift(): Animated.Value {
  const h = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (WEB) return;
    const ios = Platform.OS === 'ios';
    const move = (to: number, d?: number) => Animated.timing(h, { toValue: to, duration: d || 250, easing: Easing.bezier(0.17, 0.59, 0.4, 0.77), useNativeDriver: true }).start();
    const a = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => move(e.endCoordinates.height, e.duration));
    const b = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (e) => move(0, e.duration));
    return () => {
      a.remove();
      b.remove();
    };
  }, [h]);
  return h;
}

export function WhiteCircle({ children, size = 40 }: { children: ReactNode; size?: number }) {
  return <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.text, alignItems: 'center', justifyContent: 'center' }, styles.whiteShadow]}>{children}</View>;
}

/**
 * Поле «Спросите или поручите». big — стекло 30 с плейсхолдером сверху и рядом кнопок (главный, путь, прогноз);
 * иначе — строка-пилюля (чат). Пустое поле: справа «голос» (белый круг с волной), с текстом — стрелка «отправить».
 * Поднимается над клавиатурой. onVoice / onAttach — заглушки прототипа (голос — пункт 12 очереди, tz/16).
 */
export function Composer({
  onSend,
  placeholder = 'Спросите или поручите',
  big = true,
  onVoice,
  onAttach,
  busy,
  autoFocus,
  lift = true,
}: {
  /** source: «voice» — текст распознан из голоса (шлюз не примет голосовое «да» как подтверждение). */
  onSend: (t: string, source?: 'text' | 'voice') => void;
  placeholder?: string;
  big?: boolean;
  /** Своё действие на микрофон вместо голосового ввода. */
  onVoice?: () => void;
  onAttach?: () => void;
  busy?: boolean;
  autoFocus?: boolean;
  lift?: boolean;
}) {
  const [text, setText] = useState('');
  const kb = useKeyboardLift();
  const { bottom } = useFrame();
  const voice = useVoice();
  useEffect(() => {
    if (!voice.error) return;
    toast(voice.error);
    voice.clearError();
  }, [voice]);
  const submit = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    Keyboard.dismiss();
    onSend(t, 'text');
  };
  // микрофон: первое касание — запись, второе — распознать и отправить
  const mic = async () => {
    if (onVoice) return onVoice();
    if (voice.phase === 'rec') {
      const t = await voice.stop();
      if (t) onSend(t, 'voice');
      return;
    }
    if (voice.phase === 'idle' && !busy) {
      Keyboard.dismiss();
      await voice.start();
    }
  };
  const live = voice.phase !== 'idle';
  const input = (
    <TextInput
      value={text}
      onChangeText={setText}
      onSubmitEditing={submit}
      placeholder={placeholder}
      placeholderTextColor={C.sec}
      returnKeyType="send"
      keyboardAppearance="dark"
      allowFontScaling={false}
      autoFocus={autoFocus}
      selectionColor={C.mint}
      blurOnSubmit
      accessibilityLabel="Сообщение помощнику"
      style={{ flex: big ? undefined : 1, fontFamily: 'GolosText-Regular', fontSize: big ? 17 : 16, letterSpacing: 0, color: C.text, padding: 0, height: big ? 24 : 44, outlineStyle: 'none', ...(WEB ? { position: 'relative', zIndex: 1 } : null) } as never}
    />
  );
  const action = (
    <Tap onPress={text && !live ? submit : () => void mic()} label={text && !live ? 'Отправить' : voice.phase === 'rec' ? 'Закончить и отправить' : 'Голосовой ввод'} scale={0.9}>
      <WhiteCircle>
        {voice.phase === 'busy' ? (
          <VoiceSpin />
        ) : voice.phase === 'rec' ? (
          <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: C.coral }} />
        ) : busy ? (
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: C.ink }} />
        ) : (
          <Ico d={text ? P.send : P.wave} size={20} c={C.ink} sw={2.1} />
        )}
      </WhiteCircle>
    </Tap>
  );
  const strip = <VoiceStrip phase={voice.phase} ms={voice.ms} level={voice.level} onCancel={() => void voice.cancel()} big={big} />;
  const plus = (
    <Tap onPress={onAttach} label="Прикрепить счёт" scale={0.9}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: big ? C.fill : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <Ico d={P.plus} size={20} />
      </View>
    </Tap>
  );
  // над клавиатурой поле стоит в 8 pt от её края
  const up = lift ? kb.interpolate({ inputRange: [0, Math.max(1, bottom - 8), 2000], outputRange: [0, 0, -(2000 - (bottom - 8))], extrapolate: 'clamp' }) : 0;
  return (
    <Animated.View style={{ transform: [{ translateY: up }] }}>
      {big ? (
        <Gl r={30} style={{ paddingTop: 18, paddingRight: 10, paddingBottom: 10, paddingLeft: 20, gap: 14 }}>
          {live ? strip : input}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: -8 }}>
            {plus}
            <View style={{ flex: 1 }} />
            <Tap onPress={() => void mic()} label="Диктовка" scale={0.9}>
              <View style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={P.mic} size={21} c={C.sec} sw={1.7} />
              </View>
            </Tap>
            {action}
          </View>
        </Gl>
      ) : (
        <Gl r={29} style={{ height: 58, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 8, gap: 4 }}>
          {live ? null : plus}
          {live ? strip : input}
          {action}
        </Gl>
      )}
    </Animated.View>
  );
}

/**
 * Строка записи голоса в поле ввода: «×» отменяет, красная точка дышит, время записи, полоски громкости
 * плавно следуют за голосом; пока распознаётся — «Распознаю…».
 */
export function VoiceStrip({ phase, ms, level, onCancel, big }: { phase: VoicePhase; ms: number; level: number; onCancel: () => void; big: boolean }) {
  const lv = useRef(new Animated.Value(0)).current;
  const breath = useRef(new Animated.Value(0)).current;
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 360, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: NATIVE }).start();
    const a = Animated.loop(Animated.sequence([Animated.timing(breath, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }), Animated.timing(breath, { toValue: 0, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE })]));
    a.start();
    return () => a.stop();
  }, [breath, enter]);
  useEffect(() => {
    Animated.timing(lv, { toValue: phase === 'rec' ? level : 0, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
  }, [level, phase, lv]);
  const sec = Math.floor(ms / 1000);
  const bars = [0.45, 0.75, 1, 0.6, 0.9, 0.5, 0.8, 0.4, 0.7];
  return (
    <Animated.View style={{ flex: 1, height: big ? 24 : 44, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: enter, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }}>
      {phase === 'rec' ? (
        <Tap onPress={onCancel} label="Отменить запись" scale={0.9} hitSlop={8}>
          <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: C.fill }}>
            <Ico d={P.close} size={14} c={C.sec} sw={2.2} />
          </View>
        </Tap>
      ) : null}
      <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: phase === 'rec' ? C.coral : C.mint, opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) }} />
      <Tx size={15} w={500} style={{ fontVariant: ['tabular-nums'] }}>
        {phase === 'busy' ? 'Распознаю…' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}
      </Tx>
      {phase === 'rec' ? (
        <View style={{ flex: 1, height: 22, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          {bars.map((k, i) => (
            <Animated.View key={i} style={{ width: 3, borderRadius: 2, backgroundColor: C.mint, height: lv.interpolate({ inputRange: [0, 1], outputRange: [3, 3 + 19 * k] }) }} />
          ))}
        </View>
      ) : (
        <View style={{ flex: 1 }} />
      )}
    </Animated.View>
  );
}

/** Крутилка на белой кнопке, пока голос распознаётся. */
export function VoiceSpin() {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: NATIVE }));
    a.start();
    return () => a.stop();
  }, [v]);
  return (
    <Animated.View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2.4, borderColor: 'rgba(4,18,12,.2)', borderTopColor: C.ink, transform: [{ rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }} />
  );
}

// ---------------------------------------------------------------------------
// кнопки

/** «К подписи»: зелёное стекло 64, белый объёмный круг со стрелкой справа. */
export function Primary({ title, onPress, icon = P.arrow, disabled, h = 64, sub }: { title: string; onPress?: () => void; icon?: string[]; disabled?: boolean; h?: number; sub?: string }) {
  return (
    <Tap onPress={onPress} label={title} disabled={disabled} scale={0.97}>
      <View style={[{ height: h, borderRadius: h / 2, paddingLeft: 26, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }, styles.primaryShadow]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: h / 2, overflow: 'hidden' }]}>
          <Blur px={20} r={h / 2} />
          <LinearGradient colors={['rgba(35,205,170,.08)', 'rgba(35,205,170,.38)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
          <View style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 1, backgroundColor: 'rgba(255,255,255,.2)' }} />
        </View>
        <Edge r={h / 2} />
        <View style={{ flex: 1 }}>
          <Tx size={18} w={500} ls={-0.015} lines={1}>
            {title}
          </Tx>
          {sub ? (
            <Tx size={13} c={C.sec} lines={1} style={{ marginTop: 1 }}>
              {sub}
            </Tx>
          ) : null}
        </View>
        <Knob size={h - 12} icon={icon} />
      </View>
    </Tap>
  );
}

/** Белый объёмный круг (радиальный градиент #FFF → #F2F6F3 → #CFE4E0) с иконкой. */
export function Knob({ size = 52, icon, children }: { size?: number; icon?: string[]; children?: ReactNode }) {
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2 }, styles.knobShadow]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, overflow: 'hidden' }]}>
        <Blob
          left={-size * 0.25}
          top={-size * 0.4}
          width={size * 1.9}
          height={size * 1.9}
          stops={[
            [0, '#FFFFFF', 1],
            [0.55, '#F2F6F3', 1],
            [1, '#CFE4E0', 1],
          ]}
        />
      </View>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>{children ?? (icon ? <Ico d={icon} size={22} c={C.ink} sw={2.3} /> : null)}</View>
    </View>
  );
}

/** «Остановить», «Журнал», «Повторить платёж»: стекло 64 с текстом 17/500 по центру. */
export function Secondary({ title, onPress, h = 64, c = C.text }: { title: string; onPress?: () => void; h?: number; c?: string }) {
  return (
    <Tap onPress={onPress} label={title} scale={0.97}>
      <Gl r={h / 2} style={{ height: h, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 }}>
        <Tx size={17} w={500} c={c}>
          {title}
        </Tx>
      </Gl>
    </Tap>
  );
}

/** Текстовая кнопка («Не отправлять», «Изменить»). */
export function TextBtn({ title, onPress, c = C.sec, size = 15 }: { title: string; onPress?: () => void; c?: string; size?: number }) {
  return (
    <Tap onPress={onPress} label={title} scale={0.95} hitSlop={10}>
      <Tx size={size} w={500} c={c}>
        {title}
      </Tx>
    </Tap>
  );
}

/** Серая плашка-заглушка загрузки (экран «Нет связи»). */
export function Skel({ w, h, r = 12, style }: { w: number | `${number}%`; h: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const v = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: NATIVE }), Animated.timing(v, { toValue: 0.5, duration: 900, useNativeDriver: NATIVE })]));
    a.start();
    return () => a.stop();
  }, [v]);
  return <Animated.View style={[{ width: w, height: h, borderRadius: r, backgroundColor: 'rgba(255,255,255,.07)', opacity: v }, style]} />;
}

/** Мягкое «дыхание» (точки, кольца): opacity .75 ↔ 1, как @keyframes breathe. */
export function Breathe({ children, ms = 2600, style }: { children: ReactNode; ms?: number; style?: StyleProp<ViewStyle> }) {
  const v = useRef(new Animated.Value(0.75)).current;
  const active = useActive();
  useEffect(() => {
    if (!active) return;
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: ms / 2, useNativeDriver: NATIVE }), Animated.timing(v, { toValue: 0.75, duration: ms / 2, useNativeDriver: NATIVE })]));
    a.start();
    return () => a.stop();
  }, [v, ms, active]);
  return <Animated.View style={[style, { opacity: v }]}>{children}</Animated.View>;
}

/** Появление снизу (@keyframes up / rise): dy — сдвиг, ms — длительность, delay — задержка. */
export function Rise({ children, style, delay = 0, dy = 8, ms = 240, soft = false, run = 0 }: { children: ReactNode; style?: StyleProp<ViewStyle>; delay?: number; dy?: number; ms?: number; soft?: boolean; run?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  // задержка — только при появлении: смена задержки потом не перезапускает анимацию
  const first = useRef(delay);
  useEffect(() => {
    // run сменился (повторный вход на экран) — показываем заново, без пересоздания содержимого
    if (run) v.setValue(0);
    // soft — долгий бархатный выход без рывка в начале (ответы Фина)
    const a = Animated.timing(v, { toValue: 1, duration: ms, delay: first.current, easing: soft ? Easing.bezier(0.16, 1, 0.3, 1) : Easing.bezier(0.2, 0.9, 0.2, 1), useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [v, ms, soft, run]);
  // soft: прозрачность нарастает медленнее подъёма — текст «проявляется», а не вспыхивает
  const opacity = soft ? v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.25, 1] }) : v;
  const scale = soft ? v.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] }) : 1;
  return <Animated.View style={[style, { opacity, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [dy, 0] }) }, { scale }] }]}>{children}</Animated.View>;
}

/**
 * Ответ помощника «течёт»: каждый новый блок или строка мягко поднимается и проявляется, по очереди с шагом step.
 * Уже показанное не анимируется заново, когда к ответу дописываются новые блоки (поток SSE).
 */
export function Flow({ children, step = 190, base = 160, style }: { children: ReactNode; step?: number; base?: number; style?: StyleProp<ViewStyle> }) {
  const seen = useRef(new Set<string>());
  const items = Children.toArray(children).filter(isValidElement);
  let n = 0;
  const delays = items.map((c) => (seen.current.has(String(c.key)) ? 0 : base + n++ * step));
  useEffect(() => {
    for (const c of items) seen.current.add(String(c.key));
  });
  return (
    <View style={style}>
      {items.map((c, i) => (
        <Rise key={String(c.key)} delay={delays[i]} dy={16} ms={900} soft>
          {c}
        </Rise>
      ))}
    </View>
  );
}

/** Блоки экрана появляются по очереди, как .stg в макетах: подъём на 14 pt за 520 мс, шаг 45 мс. */
/**
 * Каскад появления — один для всех экранов: блоки мягко поднимаются и проявляются по очереди.
 * При каждом возвращении на экран (вкладка, «назад») каскад проигрывается заново — без пересоздания содержимого,
 * так что введённый текст и раскрытые блоки сохраняются. Ключ элемента сохраняется: строки, пришедшие после
 * скелета, появляются своим подъёмом, а не «выскакивают» в уже показанное место.
 */
/**
 * Появление белых блоков (карточки, плитки, виджет на светлом фоне): каждый всплывает снизу пружиной — чуть
 * растёт из 96 %, проявляется и мягко садится, один за другим. Тёмные шапки разделов этим не анимируются: они
 * стоят на месте, а белое «наплывает» на них. При возвращении в раздел — заново (не после чата или листа поверх).
 */
export function Appear({ children, base = 60, step = 85, dy = 26, from = 0.96, style }: { children: ReactNode; base?: number; step?: number; dy?: number; from?: number; style?: StyleProp<ViewStyle> }) {
  const items = Children.toArray(children);
  const [run, setRun] = useState(0);
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current && !justClosedOverlay()) setRun((n) => n + 1);
      focused.current = true;
    }, []),
  );
  return (
    <View style={style}>
      {items.map((c, i) => (
        <AppearItem key={isValidElement(c) && c.key != null ? String(c.key) : i} delay={base + Math.min(i, 8) * step} dy={dy} from={from} run={run}>
          {c}
        </AppearItem>
      ))}
    </View>
  );
}

function AppearItem({ children, delay, dy, from, run }: { children: ReactNode; delay: number; dy: number; from: number; run: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    v.setValue(0);
    const a = Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, damping: 19, stiffness: 120, mass: 1, useNativeDriver: NATIVE })]);
    a.start();
    return () => a.stop();
    // задержка — только при появлении: смена позиции в списке не перезапускает
  }, [run, v]);
  return (
    <Animated.View
      style={{
        opacity: v.interpolate({ inputRange: [0, 0.45, 1], outputRange: [0, 0.9, 1], extrapolate: 'clamp' }),
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [dy, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

export function Stagger({ children, base = 0, step = 70, soft = true, style }: { children: ReactNode; base?: number; step?: number; soft?: boolean; style?: StyleProp<ViewStyle> }) {
  const items = Children.toArray(children);
  const [run, setRun] = useState(0);
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      // первый показ уже анимируется при появлении; заново — только при возвращении в раздел,
      // но не после чата или листа поверх него (раздел никуда не уходил — повтор выглядит как перезагрузка)
      if (focused.current && !justClosedOverlay()) setRun((n) => n + 1);
      focused.current = true;
    }, []),
  );
  return (
    <View style={style}>
      {items.map((c, i) => (
        <Rise
          key={isValidElement(c) && c.key != null ? String(c.key) : i}
          delay={base + Math.min(i, 10) * step}
          dy={soft ? 18 : 14}
          ms={soft ? 780 : 520}
          soft={soft}
          run={run}
        >
          {c}
        </Rise>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  glShadow: { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 18 } },
  sheetShadow: { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 25, shadowOffset: { width: 0, height: -18 } },
  whiteShadow: { shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 6 } },
  primaryShadow: { shadowColor: '#23CDAA', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 0 } },
  knobShadow: { shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 9, shadowOffset: { width: 0, height: 8 } },
});
