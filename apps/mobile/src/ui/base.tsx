/**
 * Базовые элементы «Liquid Glass» (design/DESIGN_SYSTEM.md, разделы 2–5).
 * Значения — только из src/theme/tokens.ts (копия design/tokens.ts).
 */
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useRef, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View, type Insets, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { type BgKind } from '../theme/backgrounds';
import { F } from '../theme/fonts';
import { ICONS, ICONS_FILLED, MARK } from '../theme/icons';
import { color, glass, seam, sheet } from '../theme/tokens';

const WEB = Platform.OS === 'web';
export const W2 = color.textSecondary;
export const W3 = color.textTertiary;

/** Сдвиг относительно макета: макеты нарисованы при safe-area top = 50 и нижней полоске 34. */
export function useFrame() {
  const ins = useSafeAreaInsets();
  const web = Platform.OS === 'web';
  const top = web ? 0 : ins.top - 50;
  const bottom = web ? 0 : Math.max(ins.bottom - 34, -22);
  return { top, bottom };
}

// ---------- текст ----------

export function T({
  children,
  size = 15,
  w = 'regular',
  color: c = '#fff',
  style,
  lh,
  center,
  ls,
  numberOfLines,
  selectable,
  fit,
}: {
  /** уменьшить шрифт до 80 %, чтобы строка влезла (только iOS/Android; в вебе — обычный перенос) */
  fit?: boolean;
  children: ReactNode;
  size?: number;
  w?: 'regular' | 'medium' | 'semibold' | 'bold' | 'dRegular' | 'dMedium' | 'dSemibold' | 'dBold' | 'dLight';
  color?: string;
  style?: StyleProp<TextStyle>;
  lh?: number;
  center?: boolean;
  ls?: number;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      // системный «крупный текст» iOS не раздувает подписи за пределы карточек: размеры — по дизайн-системе
      allowFontScaling={false}
      adjustsFontSizeToFit={fit}
      minimumFontScale={fit ? 0.8 : undefined}
      style={[
        { fontFamily: F[w], fontSize: size, color: c, fontVariant: ['tabular-nums'] },
        // без округления: в макетах line-height дробный (32 × 1.08 = 34,56), округление сдвигало вторые строки на 1–2,5 pt
        lh ? { lineHeight: size * lh } : null,
        center ? { textAlign: 'center' } : null,
        ls !== undefined ? { letterSpacing: ls * size } : null,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

// ---------- иконки и знак ----------

/** Иконка 24×24. filled — залитый вариант (как «.fill» в iOS), если он нарисован; иначе контурный. */
export function Icon({ name, size = 22, color: c = '#fff', width = 1.8, filled }: { name: keyof typeof ICONS | string; size?: number; color?: string; width?: number; filled?: boolean }) {
  const solid = filled ? ICONS_FILLED[name] : undefined;
  const paths = solid ?? ICONS[name] ?? [];
  // обёртка View: в вебе <svg> без позиционирования рисуется под абсолютным слоем стекла
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      {solid ? (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          {paths.map((d, i) => (
            <Path key={i} d={d} fill={c} fillRule="evenodd" clipRule="evenodd" />
          ))}
        </Svg>
      ) : (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
          {paths.map((d, i) => (
            <Path key={i} d={d} />
          ))}
        </Svg>
      )}
    </View>
  );
}

/** Знак помощника — белый круг с тёмной галочкой. */
/** Знак помощника; inverse — тёмный круг с белой галочкой (на белых карточках шва). */
export function Mark({ size = 22, inverse }: { size?: number; inverse?: boolean }) {
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Circle cx={MARK.circle.cx} cy={MARK.circle.cy} r={MARK.circle.r} fill={inverse ? color.deep : color.markFill} />
        <Path d={MARK.check} fill="none" stroke={inverse ? '#fff' : color.markCheck} strokeWidth={MARK.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}

// ---------- стекло ----------

/** Размытие подложки. iOS — BlurView (expo-blur); веб — CSS backdrop-filter как в макетах (без белой подложки expo-blur). */
export function Backdrop({ tint, intensity, css, radius = 0, topOnly }: { tint: 'light' | 'dark'; intensity: number; css: string; radius?: number; topOnly?: boolean }) {
  // в вебе backdrop-filter не обрезается скруглением родителя — радиус ставим на сам слой
  const r: ViewStyle = topOnly ? { borderTopLeftRadius: radius, borderTopRightRadius: radius } : { borderRadius: radius };
  if (Platform.OS === 'web') return <View style={[StyleSheet.absoluteFill, r, { backdropFilter: css, WebkitBackdropFilter: css } as unknown as ViewStyle]} />;
  return <BlurView tint={tint} intensity={intensity} style={StyleSheet.absoluteFill} />;
}

export function Glass({
  variant = 'g1',
  radius = 28,
  style,
  children,
  shadow = true,
  pointerEvents,
  fill = true,
  blur = true,
}: {
  /** false — без размытия подложки (вложенное стекло: в CSS фильтр карточки-родителя ограничивает, что видит вложенный) */
  blur?: boolean;
  /** false — без градиентной заливки: только размытие, рамка и блик (кнопки макетов: `.st button{background:none}`) */
  fill?: boolean;
  variant?: 'g1' | 'g2';
  radius?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  shadow?: boolean;
  pointerEvents?: 'auto' | 'none' | 'box-none';
}) {
  const g = glass[variant];
  const android = Platform.OS === 'android';
  return (
    <View
      pointerEvents={pointerEvents}
      style={[
        { borderRadius: radius },
        WEB ? ({ isolation: 'isolate' } as unknown as ViewStyle) : null,
        shadow ? { shadowColor: g.shadow.color, shadowOpacity: g.shadow.opacity, shadowRadius: g.shadow.radius, shadowOffset: { width: 0, height: g.shadow.offsetY } } : null,
        style,
      ]}
    >
      {/* в вебе непозиционированные <svg>/<input> рисуются под абсолютным слоем — уводим фон на zIndex −1 */}
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }, WEB ? { zIndex: -1 } : null]} pointerEvents="none">
        {!blur ? null : android ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: variant === 'g1' ? 'rgba(255,255,255,.06)' : 'rgba(12,17,15,.92)' }]} />
        ) : (
          <Backdrop radius={radius} tint="dark" intensity={g.blurIntensity} css={variant === 'g1' ? 'blur(24px) saturate(140%)' : 'blur(36px) saturate(150%)'} />
        )}
        {variant === 'g2' ? <View style={[StyleSheet.absoluteFill, { backgroundColor: glass.g2.base }]} /> : null}
        {fill ? <LinearGradient colors={g.gradient as unknown as [string, string]} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
        <View style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: g.border }]} />
        <View style={{ position: 'absolute', top: 0, left: radius / 2, right: radius / 2, height: 1, backgroundColor: g.topHighlight }} />
      </View>
      {children}
    </View>
  );
}

/** Подложка gs внутри карточек. */
export const gsStyle: ViewStyle = { backgroundColor: glass.gs.background, borderWidth: 1, borderColor: glass.gs.border };

// ---------- фон экрана и лист ----------

const SHEET_VARIANT: Record<BgKind, keyof typeof sheet.gradients> = {
  hero: 'hero',
  heroDone: 'heroDone',
  heroStop: 'heroStop',
  heroForecast: 'heroForecast',
  heroFocus: 'heroFocus',
};

export function Sheet({ top, kind }: { top: number; kind: BgKind }) {
  const [a, b] = sheet.gradients[SHEET_VARIANT[kind]];
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          top,
          borderTopLeftRadius: sheet.radiusTop,
          borderTopRightRadius: sheet.radiusTop,
          shadowColor: sheet.shadow.color,
          shadowOpacity: sheet.shadow.opacity,
          shadowRadius: sheet.shadow.radius,
          shadowOffset: { width: 0, height: sheet.shadow.offsetY },
        },
      ]}
    >
      <View style={[StyleSheet.absoluteFill, { borderTopLeftRadius: sheet.radiusTop, borderTopRightRadius: sheet.radiusTop, overflow: 'hidden' }]}>
        {Platform.OS !== 'android' ? <Backdrop tint="dark" intensity={sheet.blurIntensity} css="blur(40px) saturate(160%)" radius={sheet.radiusTop} topOnly /> : null}
        <LinearGradient colors={[a, b]} style={StyleSheet.absoluteFill} />
        <View style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 1, backgroundColor: sheet.topHighlight }} />
        <Grabber />
      </View>
    </View>
  );
}

/** «Ручка» по центру верха листа — как у системных листов iOS. */
export function Grabber() {
  return <View pointerEvents="none" style={{ position: 'absolute', top: 7, left: '50%', marginLeft: -18, width: 36, height: 4, borderRadius: 2, backgroundColor: sheet.grabber }} />;
}

/**
 * Фон экрана: картинка состояния (hero, done, stop…) и, если задан sheetTop, тёмный лист на этой высоте.
 * bare — без своего фона: разделы нижнего меню лежат на одном общем фоне (TabsBackground), и при листании
 * между ними нет шва — двигается только содержимое.
 */
export function ScreenBg({ kind = 'hero', sheetTop, children, bare }: { kind?: BgKind; sheetTop: number | null; children?: ReactNode; bare?: boolean }) {
  const { top } = useFrame();
  return (
    <View style={{ flex: 1, backgroundColor: bare ? 'transparent' : color.ink, overflow: 'hidden' }}>
      {bare ? null : <BgImage kind={kind} />}
      {sheetTop !== null ? <Sheet top={sheetTop + top} kind={kind} /> : null}
      {children}
    </View>
  );
}

/** Цвет свечения фона по состоянию: обычное — зелёное, «принят» — ярче, блокировка — тёплое, прогноз — бирюзовое. */
const GLOW: Record<BgKind, { c: string; bottom: number; top: number }> = {
  hero: { c: color.glowGreen, bottom: 0.5, top: 0.16 },
  heroDone: { c: '#25B870', bottom: 0.62, top: 0.24 },
  heroStop: { c: '#B8642A', bottom: 0.5, top: 0.18 },
  heroForecast: { c: '#17968A', bottom: 0.5, top: 0.18 },
  heroFocus: { c: color.glowGreen, bottom: 0.34, top: 0.1 },
};

/**
 * Фон экрана: почти чёрный, снизу — мягкое свечение, сверху слева — слабый отсвет (стиль «графит»).
 * Рисуется векторно: без картинок, одинаково чётко на любом экране. Не принимает касаний.
 */
export function BgImage({ kind = 'hero' }: { kind?: BgKind }) {
  const g = GLOW[kind];
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color.ink }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={`bgb-${kind}`} cx="50%" cy="100%" r="80%" fx="50%" fy="100%">
            <Stop offset="0" stopColor={g.c} stopOpacity={g.bottom} />
            <Stop offset="0.45" stopColor={g.c} stopOpacity={g.bottom * 0.32} />
            <Stop offset="1" stopColor={g.c} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`bgt-${kind}`} cx="12%" cy="0%" r="90%" fx="12%" fy="0%">
            <Stop offset="0" stopColor={g.c} stopOpacity={g.top} />
            <Stop offset="1" stopColor={g.c} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="42%" fill={`url(#bgt-${kind})`} />
        <Rect x="0" y="52%" width="100%" height="48%" fill={`url(#bgb-${kind})`} />
      </Svg>
    </View>
  );
}

/** Белое свечение за главным числом (300×120, радиальный градиент .22 → 0). */
export function Glow({ top, width = 300, height = 120 }: { top: number; width?: number; height?: number }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top, left: '50%', marginLeft: -width / 2, width, height }}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor="#fff" stopOpacity={0.05} />
            <Stop offset="1" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={width / 2} cy={height / 2} rx={width / 2} ry={height / 2} fill="url(#glow)" />
      </Svg>
    </View>
  );
}

// ---------- кнопки ----------

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const NATIVE = Platform.OS !== 'web';

/**
 * Любая нажимаемая область. Как в iOS: при касании мягко «утапливается» (пружина, без рывка) и чуть темнеет,
 * при отпускании пружинит обратно; на телефоне — лёгкий тактильный отклик. haptic: 'none' — без отклика
 * (у элементов, которые сами дают более сильный отклик, например свайп подписи).
 */
export function Press({
  onPress,
  children,
  style,
  disabled,
  label,
  role = 'button',
  scaleTo = 0.96,
  haptic = 'light',
  hitSlop,
  selected,
}: {
  onPress?: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  label?: string;
  role?: 'button' | 'link' | 'tab';
  scaleTo?: number;
  haptic?: 'light' | 'medium' | 'none';
  hitSlop?: number | Insets;
  selected?: boolean;
}) {
  const s = useRef(new Animated.Value(1)).current;
  const o = useRef(new Animated.Value(1)).current;
  const to = (scale: number, opacity: number, fast: boolean) =>
    Animated.parallel([
      Animated.spring(s, { toValue: scale, useNativeDriver: NATIVE, ...(fast ? { speed: 50, bounciness: 0 } : { speed: 18, bounciness: 6 }) }),
      Animated.timing(o, { toValue: opacity, duration: fast ? 90 : 180, useNativeDriver: NATIVE }),
    ]).start();
  return (
    <AnimatedPressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={selected !== undefined ? { selected, disabled } : { disabled }}
      disabled={disabled}
      hitSlop={hitSlop}
      onPressIn={() => to(scaleTo, 0.82, true)}
      onPressOut={() => to(1, 1, false)}
      onPress={() => {
        if (NATIVE && haptic !== 'none') void Haptics.impactAsync(haptic === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
        onPress?.();
      }}
      style={[style as ViewStyle, { transform: [{ scale: s }], opacity: disabled ? 0.5 : o }]}
    >
      {children}
    </AnimatedPressable>
  );
}

export function RoundButton({ icon, onPress, label, size = 44, iconSize = 18, width }: { icon: string; onPress?: () => void; label: string; size?: number; iconSize?: number; width?: number }) {
  return (
    <Press onPress={onPress} label={label}>
      <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,.10)' }}>
        <Icon name={icon} size={iconSize} width={width ?? 1.8} />
      </View>
    </Press>
  );
}

/** Главная кнопка — белая пилюля с тёмно-зелёным текстом. */
export function WhiteButton({ title, onPress, style, height = 54, disabled, size = 16 }: { title: string; onPress?: () => void; style?: StyleProp<ViewStyle>; height?: number; disabled?: boolean; size?: number }) {
  return (
    <Press onPress={onPress} disabled={disabled} label={title} haptic="medium" style={[{ height, borderRadius: height / 2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 }, style]}>
      <T size={size} w="semibold" color={color.deep}>
        {title}
      </T>
    </Press>
  );
}

export function GlassButton({ title, onPress, style, height = 54, size = 16 }: { title: string; onPress?: () => void; style?: StyleProp<ViewStyle>; height?: number; size?: number }) {
  return (
    <Press onPress={onPress} label={title} style={style}>
      <View style={{ height, borderRadius: height / 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22, backgroundColor: 'rgba(255,255,255,.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,.11)' }}>
        <T size={size} w="semibold">
          {title}
        </T>
      </View>
    </Press>
  );
}

// ---------- шов ----------

export function SeamCard({ children, style, radius = seam.radius, onLayout }: { children: ReactNode; style?: StyleProp<ViewStyle>; radius?: number; onLayout?: (height: number) => void }) {
  return (
    <View
      onLayout={onLayout ? (e) => onLayout(e.nativeEvent.layout.height) : undefined}
      style={[
        {
          backgroundColor: seam.background,
          borderRadius: radius,
          borderWidth: 1,
          borderColor: seam.border,
          shadowColor: seam.shadow.color,
          shadowOpacity: seam.shadow.opacity,
          shadowRadius: seam.shadow.radius,
          shadowOffset: { width: 0, height: seam.shadow.offsetY },
          zIndex: 4,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// ---------- прочее ----------

export function Monogram({ text, size = 38, blur = true }: { text: string; size?: number; blur?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: blur ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,.10)' }}>
      <T size={size * 0.36} w="semibold">
        {text}
      </T>
    </View>
  );
}

export function monogramOf(name: string): string {
  const clean = name.replace(/^(ИП|ООО|ОАО|ЗАО|ЧУП|УП)\s+/i, '').replace(/[«»"]/g, '');
  const parts = clean.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
}

export function Hairline({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 1, backgroundColor: color.hairline }, style]} />;
}

export function Dot({ c, size = 7, glow = true }: { c: string; size?: number; glow?: boolean }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c, shadowColor: c, shadowOpacity: glow ? 0.9 : 0, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } }} />;
}
