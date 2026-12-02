/**
 * Токены дизайна «Liquid Glass» — помощник в СберБизнес.
 * Источник истины для значений: design/source/*.html (HTML-макеты), картинки: design/screens/*.png.
 * Все размеры — в pt для ширины экрана 390 (iPhone 15/16/17 Pro). Макеты сняты в @2x.
 */

export const color = {
  white: '#FFFFFF',
  text: '#FFFFFF',
  textSecondary: 'rgba(255,255,255,0.74)', // W2
  textTertiary: 'rgba(255,255,255,0.52)', // W3
  hairline: 'rgba(255,255,255,0.12)',
  hairlineStrong: 'rgba(255,255,255,0.16)',
  deep: '#05301F', // тёмно-зелёный текст на белом (кнопки, карточки на шве)
  seamSecondary: '#4E6B60', // вторичный текст на белых карточках шва
  amber: '#FFD27A', // требует решения человека (точки со свечением)
  amberChipBg: '#F7E3B5', // номер вопроса на белой карточке
  amberChipText: '#8A5A00',
  coral: '#FF9C8A', // ошибка (цифры «02», «Удалить»)
  coralBright: '#FFB4A6', // ошибочные цифры IBAN в шапке блокировки
  mint: '#B9F3D4', // живой процесс, «принят», отметки на листе подписи
  liveGreen: '#18A86B', // пульсирующая точка на белой карточке
  markFill: '#FFFFFF', // знак помощника: белый круг
  markCheck: '#0A4F3A', // галочка знака
} as const;

/** Фон экрана = картинка состояния (design/assets/bg/*.jpg, 1170×2532). Внутри: градиент, размытые пятна, круги-волны, зерно. */
export const backgrounds = {
  hero: 'bg-hero.jpg', // обычные экраны: главная, документы, платежи, продукты, чат, черновик
  heroDone: 'bg-hero-done.jpg', // «Принят банком»
  heroStop: 'bg-hero-stop.jpg', // блокировка (R-S1, R-B1)
  heroForecast: 'bg-hero-fc.jpg', // прогноз
  heroFocus: 'bg-hero-focus.jpg', // лист подписи
} as const;

/** Нижний матовый лист (разделение фона). Верх листа задаётся на каждом экране (sheetTop, см. SCREENS.md). */
export const sheet = {
  radiusTop: 36,
  topHighlight: 'rgba(255,255,255,0.22)', // 1pt линия по верхнему краю (inset)
  shadow: { color: '#00140C', opacity: 0.25, radius: 20, offsetY: -18 },
  blurIntensity: 60, // expo-blur, tint 'dark'
  gradients: {
    hero: ['rgba(3,28,20,0.78)', 'rgba(3,24,17,0.93)'],
    heroDone: ['rgba(4,36,27,0.76)', 'rgba(3,28,20,0.92)'],
    heroStop: ['rgba(30,21,14,0.80)', 'rgba(24,17,11,0.94)'],
    heroForecast: ['rgba(3,28,32,0.78)', 'rgba(2,22,26,0.93)'],
    heroFocus: ['rgba(2,18,12,0.84)', 'rgba(1,13,9,0.96)'],
  },
} as const;

/** Стекло. g1 — карточки и кнопки на фоне; g2 — плотное стекло (нижняя панель меню, листы-модалки); gs — тонкая подложка внутри карточек. */
export const glass = {
  g1: {
    blurIntensity: 30, // expo-blur, tint 'light' (iOS: systemUltraThinMaterialLight тоже подходит)
    gradient: ['rgba(255,255,255,0.24)', 'rgba(255,255,255,0.07)'], // 140°, вторая точка на 60%
    border: 'rgba(255,255,255,0.16)', // 1pt
    topHighlight: 'rgba(255,255,255,0.55)', // 1pt по верхнему краю
    shadow: { color: '#00140C', opacity: 0.22, radius: 24, offsetY: 24 },
  },
  g2: {
    blurIntensity: 60, // tint 'dark'
    gradient: ['rgba(255,255,255,0.20)', 'rgba(255,255,255,0.06)'],
    base: 'rgba(6,34,25,0.42)',
    border: 'rgba(255,255,255,0.14)',
    topHighlight: 'rgba(255,255,255,0.5)',
    shadow: { color: '#00100A', opacity: 0.35, radius: 30, offsetY: -20 },
  },
  gs: { background: 'rgba(255,255,255,0.12)', border: 'rgba(255,255,255,0.12)' },
} as const;

/** Белые карточки «на шве» — сидят на границе шапки и листа. */
export const seam = {
  background: 'rgba(255,255,255,0.95)',
  text: color.deep,
  textSecondary: color.seamSecondary,
  radius: 22,
  pillHeight: 36,
  shadow: { color: '#00140C', opacity: 0.35, radius: 15, offsetY: 14 },
} as const;

export const font = {
  // Файлы в design/assets/fonts (Inter, OFL). Display — для крупных чисел и заголовков ≥ 22pt.
  text: { regular: 'Inter-Regular', medium: 'Inter-Medium', semibold: 'Inter-SemiBold', bold: 'Inter-Bold' },
  display: { light: 'InterDisplay-Light', regular: 'InterDisplay-Regular', medium: 'InterDisplay-Medium', semibold: 'InterDisplay-SemiBold', bold: 'InterDisplay-Bold' },
  mono: 'JetBrainsMono-Regular', // только таймер на листе подписи; при отсутствии — Menlo
  tabularNums: ['tabular-nums'] as const, // fontVariant для всех чисел
} as const;

/** Шкала текста (pt). letterSpacing в pt = em × size. */
export const type = {
  heroAmount: { size: 60, family: font.display.semibold, letterSpacingEm: -0.045 }, // главная сумма в шапке (52–60 по экрану)
  heroAmountUnit: { sizeRatio: 0.37, family: font.display.medium, opacity: 0.72 }, // «BYN»
  heroAmountKopecks: { opacity: 0.62 }, // «,00» тем же кеглем
  pageTitle: { size: 30, family: font.display.semibold, letterSpacingEm: -0.03 },
  heroTitle: { size: 30, family: font.display.semibold, letterSpacingEm: -0.03 },
  heroGreeting: { size: 32, family: font.display.semibold, letterSpacingEm: -0.035, lineHeight: 1.08 },
  sectionLead: { size: 15, family: font.text.semibold }, // строка над крупным числом в шапке
  body: { size: 15, family: font.text.regular, lineHeight: 1.4 },
  bodyStrong: { size: 15, family: font.text.semibold },
  bubble: { size: 16.5, family: font.text.regular, lineHeight: 1.38 },
  row: { size: 15.5, family: font.text.semibold },
  rowSub: { size: 12.5, family: font.text.regular },
  caption: { size: 13, family: font.text.regular },
  cap: { size: 11, family: font.text.semibold, letterSpacingEm: 0.08, uppercase: true }, // подписи секций
  marker: { size: 10.5, family: font.text.regular }, // «прототип · демо-данные»
  tab: { size: 10.5, family: font.text.medium },
} as const;

export const radius = { glassCard: 28, card: 26, seamCard: 22, bubble: 22, tile: 18, pill: 999, iconTile: 14, sheetModal: 44 } as const;
export const space = { screenX: 14, contentX: 20, gap: 8, row: 60, rowTall: 64, statusBar: 50, headerTop: 54, headerH: 44 } as const;

/** Компоненты нижней части. */
export const composer = { height: 56, radius: 28, bottom: 26, side: 14, voiceButton: 40 } as const;
export const tabBar = { side: 10, bottom: 18, radius: 34, padding: 7, askHeight: 50, itemIcon: 24, items: ['Главная', 'Документы', 'Создать', 'Продукты', 'Инфо'] } as const;
export const swipe = { height: 66, radius: 33, knob: 56, bottom: 96, side: 14, threshold: 0.85, label: 'Проверить и подписать' } as const;

/** Движение (Reanimated). Только transform и opacity. Reduce Motion → без анимации. */
export const motion = {
  easeOut: [0.23, 1, 0.32, 1] as const, // cubic-bezier
  press: { scale: 0.97, duration: 160 },
  pulse: { duration: 2200, from: { scale: 1, opacity: 0.7 }, to: { scale: 2.6, opacity: 0 } }, // живая точка, кольцо Face ID
  shimmer: { duration: 2600 }, // перелив текста на свайпе
  nudge: { duration: 1800, dx: 6 }, // ручка свайпа подсказывает жест
  flow: { duration: 1200 }, // пунктир «принят → исполнен»
  sealSpin: { duration: 40000 }, // текст по кругу печати
  sheetSpring: { damping: 22, stiffness: 220 },
  amountRoll: { duration: 280 }, // смена сумм
} as const;

/** Цвета статусов документа (06-api.md, 2.5) в этой теме: точки 7pt со свечением. */
export const statusDot = {
  Черновик: color.amber,
  'Готов к подписанию': color.amber,
  'Принят банком': color.mint,
  Исполнен: color.mint,
  Отклонен: color.coral,
} as const;
