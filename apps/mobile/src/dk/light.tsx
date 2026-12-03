/**
 * Светлая тема банка (итоговые макеты Shell, Docs, Doc, Parties, Profile, Clients, DocsEmpty):
 * фон #EDF1F3 с пастельными пятнами, белые матовые карточки .lc, тёмная бирюзовая шапка с «кругами на воде»,
 * тёмное меню #111315, плавающая кнопка помощника с пульсирующим кольцом.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { formatDate } from '@app/shared';
import { Blob, Blur, C, Caption, Grain, Ico, P, Ripple, Tap, Tx, WEB, useFrame } from './kit';
import { LiquidNav, type NavItem } from './nav';
import { useSession } from '../state/session';
import { useFreshChat } from './assistant';
import { Fin } from './fin';
import { PullSeam } from './pull';
import { launchFrom } from './launch';
import { useDock } from './finFlight';
import { Aurora } from './aurora';
import { useActive } from './active';

const NATIVE = Platform.OS !== 'web';

export const L = {
  bg: '#EDF1F3',
  text: '#16181A',
  sec: '#737A81',
  ter: '#8E959B',
  line: '#ECEEF0',
  dark: '#111315',
  tagBg: '#0C4248',
  tagFg: '#8FF2DC',
  ok: '#17A57C',
  cap: '#A3A9AF',
} as const;

export const TEAL = ['#0E4C52', '#082B2F', '#051517'] as const;

/** Бирюзовый градиент 165° с «кругами на воде» (шапка, кнопка помощника, ключ подписи). */
/** live — шапка «дышит»: плывущие пятна света и плавный перелив тона (src/dk/aurora.tsx). */
export function TealFill({ cx = 0.78, cy = 0.3, radius, live }: { cx?: number; cy?: number; radius?: number | [number, number, number, number]; live?: boolean }) {
  const r: ViewStyle = radius === undefined ? {} : typeof radius === 'number' ? { borderRadius: radius } : { borderTopLeftRadius: radius[0], borderTopRightRadius: radius[1], borderBottomRightRadius: radius[2], borderBottomLeftRadius: radius[3] };
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, r, { overflow: 'hidden' }]}>
      <LinearGradient colors={[...TEAL]} locations={[0, 0.55, 1]} start={{ x: 0.37, y: 0 }} end={{ x: 0.63, y: 1 }} style={StyleSheet.absoluteFill} />
      {live ? <Aurora /> : null}
      <Ripple cx={cx} cy={cy} ring="rgb(120,240,220)" ringA={0.045} glow={[['rgb(60,190,175)', 0.2], ['rgb(60,190,175)', 0]]} glowR={0.62} />
    </View>
  );
}

/**
 * Светлый экран банка: пастельные пятна, зерно; hero — высота тёмной шапки (радиус 34 снизу, светящаяся кромка),
 * full — весь экран тёмный (вход). Подпись «Прототип · …» — белая на шапке, серая на светлом.
 */
export function LightScreen({ children, hero, full }: { children?: ReactNode; hero?: number; full?: boolean }) {
  const { dy } = useFrame();
  const { session } = useSession();
  const day = session ? formatDate(session.calcDate) : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: L.bg, overflow: 'hidden' }}>
      {/* фон обрезан своим слоем: пятна за краем не расширяют экран (в вебе браузер иначе прокручивал экран вбок) */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <Blob left={-150} top={150} width={360} height={360} stops={[[0, '#B9F1E1', 1], [0.55, '#B9F1E1', 0.6], [1, '#B9F1E1', 0]]} />
        <Blob left={230} top={330} width={360} height={380} stops={[[0, '#F8C9DF', 1], [0.55, '#F8C9DF', 0.6], [1, '#F8C9DF', 0]]} />
        <Blob left={20} bottom={-150} width={380} height={340} stops={[[0, '#C9DBFF', 1], [0.55, '#C9DBFF', 0.6], [1, '#C9DBFF', 0]]} />
        <Blob left={190} top={-80} width={260} height={260} stops={[[0, '#D9F4FF', 1], [0.55, '#D9F4FF', 0.6], [1, '#D9F4FF', 0]]} />
        {full ? <TealFill cx={0.8} cy={0.18} live /> : null}
        {hero ? (
          <View style={[{ position: 'absolute', left: 0, right: 0, top: 0, height: hero + dy, borderBottomLeftRadius: 34, borderBottomRightRadius: 34 }, styles.heroShadow]}>
            <TealFill radius={[0, 0, 34, 34]} live />
            <LinearGradient colors={['rgba(120,240,220,0)', 'rgba(120,240,220,.55)', 'rgba(120,240,220,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1 }} />
          </View>
        ) : null}
        <Grain opacity={0.4} />
      </View>
      <Caption day={day} color={hero || full ? 'rgba(255,255,255,.5)' : L.cap} dy={dy} />
      {children}
    </View>
  );
}

/** Тёмная бирюзовая шапка раздела в ленте (уезжает вверх вместе с содержимым): радиус 34 снизу, светящаяся кромка. */
export function TealHero({ children, style }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { dy } = useFrame();
  return (
    <View style={[{ paddingTop: 56 + dy, paddingHorizontal: 20, paddingBottom: 30, borderBottomLeftRadius: 34, borderBottomRightRadius: 34 }, styles.heroShadow, style]}>
      {/* продолжение вверх — часть шапки: без верхнего края нет стыка от тени при оттягивании */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: -800, height: 801, backgroundColor: TEAL[0] }} />
      {/* та же «живая» шапка, что на главной, в «Документах» и «Контрагентах»: сияние и перелив цвета */}
      <TealFill radius={[0, 0, 34, 34]} live />
      <PullSeam tint={TEAL[0]} />
      <LinearGradient pointerEvents="none" colors={['rgba(120,240,220,0)', 'rgba(120,240,220,.55)', 'rgba(120,240,220,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1 }} />
      {children}
    </View>
  );
}

/** Белая матовая карточка .lc: белый .74, размытие, внутренняя белая кромка, мягкая тень. */
export function Lc({ children, r = 26, style }: { children?: ReactNode; r?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ borderRadius: r }, styles.lcShadow, style]}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: r, overflow: 'hidden' }, WEB ? ({ zIndex: -1 } as ViewStyle) : null]}>
        {/* на телефоне размытие под почти непрозрачной белой заливкой не видно, а стоит дорого: без него */}
        {WEB ? <Blur px={26} r={r} /> : null}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: WEB ? 'rgba(255,255,255,.74)' : 'rgba(255,255,255,.86)' }]} />
        <View style={[StyleSheet.absoluteFill, { borderRadius: r, borderWidth: 1, borderColor: 'rgba(255,255,255,.95)' }]} />
      </View>
      {children}
    </View>
  );
}

const AV: Array<[string, string]> = [
  ['#C9F3E7', '#0B5F53'],
  ['#FAD7E7', '#86295A'],
  ['#D7E3FF', '#27469A'],
];
/** Кружок с первой буквой названия (без «ООО/ЧУП/ИП» и кавычек), цвет — по букве. */
export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const letter = (name.replace(/^(ООО|ОАО|ЗАО|ЧУП|УП|ИП)\s+/i, '').replace(/[«»"]/g, '').trim()[0] ?? '?').toUpperCase();
  const [bg, fg] = AV[letter.charCodeAt(0) % AV.length];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,.6)' }}>
      <Tx size={size * 0.4} w={600} c={fg}>
        {letter}
      </Tx>
    </View>
  );
}

/** Метка статуса: тёмно-бирюзовая «принят» с галочкой, серая «исполнен», янтарная «на подпись», коралловая «отклонён». */
export function Tag({ text, kind = 'muted' }: { text: string; kind?: 'accent' | 'muted' | 'warn' | 'bad' }) {
  const [bg, fg] = kind === 'accent' ? [L.tagBg, L.tagFg] : kind === 'warn' ? ['#FFF1D6', '#8A5A00'] : kind === 'bad' ? ['#FFE3DE', '#A1301C'] : ['rgba(22,24,26,.06)', L.sec];
  return (
    <View style={{ height: 22, paddingHorizontal: 9, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: bg }}>
      {kind === 'accent' ? <Ico d={P.check} size={11} c={fg} sw={2.6} /> : null}
      <Tx size={12} w={500} c={fg}>
        {text}
      </Tx>
    </View>
  );
}

/** Пульсирующее кольцо вокруг кнопки помощника (@keyframes halo: 1 → 1,75, .6 → 0, 2,8 с). */
export function Halo({ size, color = C.mint }: { size: number; color?: string }) {
  const v = useRef(new Animated.Value(0)).current;
  const active = useActive();
  useEffect(() => {
    if (!active) return;
    const a = Animated.loop(Animated.sequence([Animated.delay(1200), Animated.timing(v, { toValue: 1, duration: 2800, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }), Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: NATIVE })]));
    a.start();
    return () => a.stop();
  }, [v, active]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderColor: color,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.75] }) }],
      }}
    />
  );
}

/** Плавающая кнопка помощника справа над меню: Фин 60 покачивается, кольцо; точка — есть открытый черновик (Фин задумался). */
export function AssistantFab() {
  const { bottom } = useFrame();
  const { chat } = useSession();
  const dot = Object.values(chat.cards).some((c) => c.state === 'open' && Date.parse(c.expiresAt) > Date.now());
  const fresh = useFreshChat();
  const orb = useRef<ComponentRef<typeof View>>(null);
  // сюда перетекает Фин с плашки главной при переходе по меню (src/dk/finFlight.tsx)
  const vis = useDock('fab', orb);
  return (
    <Animated.View style={{ position: 'absolute', right: 20, bottom: bottom + 78, zIndex: 12, opacity: vis }}>
      {/* чат раскрывается кругом из этого шарика (src/dk/launch.ts) */}
      <Tap onPress={() => launchFrom({ box: orb.current, orb: orb.current, radius: 30, kind: 'fab' }, fresh)} label={dot ? 'Помощник: есть открытый черновик' : 'Помощник'} scale={0.92}>
        <View ref={orb} style={[{ width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' }, styles.fabShadow]}>
          <Fin size={60} mood={dot ? 'think' : 'idle'} float />
          <Halo size={60} />
          {dot ? <View style={{ position: 'absolute', right: -1, top: -1, width: 14, height: 14, borderRadius: 7, backgroundColor: C.mint, borderWidth: 3, borderColor: L.bg }} /> : null}
        </View>
      </Tap>
    </Animated.View>
  );
}

const NAV = {
  home: ['M4 11l8-7 8 7', 'M6 10v9h12v-9'],
  docs: ['M7.5 3.5h9A2.5 2.5 0 0 1 19 6v12a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5z', 'M9 9h6', 'M9 13h6', 'M9 17h3'],
  plus: ['M12 5.5v13', 'M5.5 12h13'],
  grid: [
    'M6 4h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'M15 4h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'M6 13h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z',
    'M15 13h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z',
  ],
  info: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M12 11v5', 'M12 8h.01'],
};

/**
 * Тёмное меню банка #111315 (радиус 22) с пятью пунктами и жидкой каплей (src/dk/nav.tsx).
 * Рисуется один раз в app/bank/_layout — общее для всех пяти разделов банка.
 */
export type BankSection = 'home' | 'docs' | 'create' | 'products' | 'parties';
export function DarkNav({ active }: { active: BankSection | null }) {
  const go: Record<string, () => void> = {
    home: () => router.navigate('/bank'),
    docs: () => router.navigate('/bank/docs'),
    create: () => router.navigate('/bank/create'),
    products: () => router.navigate('/bank/products'),
    parties: () => router.navigate('/bank/parties'),
  };
  return <LiquidNav items={BANK_NAV} active={active ?? 'home'} onSelect={(k) => go[k]?.()} />;
}

const BANK_NAV: NavItem[] = [
  { key: 'home', label: 'Главная', icon: NAV.home, section: true },
  { key: 'docs', label: 'Документы', icon: NAV.docs, section: true },
  { key: 'create', label: 'Создать', icon: NAV.plus, section: true },
  { key: 'products', label: 'Продукты', icon: NAV.grid, section: true },
  { key: 'parties', label: 'Инфо', icon: NAV.info, section: true },
];

/** Тёмная кнопка #111315 (h 54): «Показать все», «Повторить платёж», «Журнал помощника». */
export function DarkButton({ title, onPress, h = 54 }: { title: string; onPress?: () => void; h?: number }) {
  return (
    <Tap onPress={onPress} label={title} scale={0.97}>
      <View style={{ height: h, borderRadius: h / 2, backgroundColor: L.dark, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 }}>
        <Tx size={16} w={500} c="#fff">
          {title}
        </Tx>
      </View>
    </Tap>
  );
}

/** Бирюзовая кнопка-строка с белым кругом справа: «Спросите или поручите» (Shell), «Спросить помощника» (Doc). */
export function TealBar({ title, sub, onPress, h = 66, icon, halo, launch, dock, dot }: { title: string; sub?: string; onPress?: () => void; h?: number; icon?: string[]; halo?: boolean; launch?: boolean; dock?: string; dot?: boolean }) {
  const k = h - 14;
  const orb = useRef<ComponentRef<typeof View>>(null);
  // dock: место Фина в разделе — при переходе по меню шарик перетекает отсюда в угол раздела и обратно
  const vis = useDock(dock ?? null, orb);
  const bar = useRef<ComponentRef<typeof View>>(null);
  // launch: чат вырастает из этой кнопки, шарик Фина перелетает в шапку чата (src/dk/launch.ts, src/dk/morph.tsx)
  const press = onPress && launch ? () => launchFrom({ box: bar.current, orb: orb.current, radius: h / 2, kind: 'bar', title, sub }, onPress) : onPress;
  return (
    <Tap onPress={press} label={title} scale={0.97}>
      <View ref={bar} style={[{ height: h, borderRadius: h / 2, paddingLeft: 22, paddingRight: 7, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: 'rgba(87,230,196,.28)' }, styles.barShadow]}>
        <TealFill radius={h / 2} cx={0.88} cy={0.5} />
        <View style={{ flex: 1 }}>
          <Tx size={17} w={500} c="#fff" lines={1}>
            {title}
          </Tx>
          {sub ? (
            <Tx size={13} c={C.mint} lines={1}>
              {sub}
            </Tx>
          ) : null}
        </View>
        {icon ? (
          <View style={{ width: k, height: k, borderRadius: k / 2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
            <Ico d={icon} size={20} c={C.ink} sw={2.1} />
            {halo ? <Halo size={k} /> : null}
          </View>
        ) : (
          <Animated.View ref={orb} style={{ width: k, height: k, opacity: vis }}>
            <Fin size={k} />
            {halo ? <Halo size={k} /> : null}
            {/* точка на знаке — непрочитанная сводка с замечаниями (O-5) */}
            {dot ? <View style={{ position: 'absolute', top: 1, right: 1, width: 12, height: 12, borderRadius: 6, backgroundColor: C.amber, borderWidth: 2, borderColor: '#0E3B33' }} /> : null}
          </Animated.View>
        )}
      </View>
    </Tap>
  );
}

/** Круглая светлая кнопка 44 (назад на светлом фоне, фильтр). */
export function LightRound({ icon, onPress, label }: { icon: string[]; onPress?: () => void; label: string }) {
  return (
    <Tap onPress={onPress} label={label} scale={0.92}>
      <Lc r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ico d={icon} size={20} c={L.text} sw={1.9} />
      </Lc>
    </Tap>
  );
}

const styles = StyleSheet.create({
  heroShadow: { shadowColor: '#06282C', shadowOpacity: 0.3, shadowRadius: 22, shadowOffset: { width: 0, height: 20 } },
  lcShadow: { shadowColor: '#183048', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: 16 } },
  fabShadow: { shadowColor: '#06282C', shadowOpacity: 0.45, shadowRadius: 14, shadowOffset: { width: 0, height: 12 } },
  barShadow: { shadowColor: '#06282C', shadowOpacity: 0.38, shadowRadius: 18, shadowOffset: { width: 0, height: 18 } },
});
