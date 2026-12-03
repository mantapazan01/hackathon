/**
 * Шрифты — из файлов приложения (tz/20 правило 2: не Google Fonts). Итоговый дизайн целиком на Golos Text
 * (OFL, assets/fonts/GolosText-OFL.txt); Inter больше не грузим — это 5,4 МБ на старте, особенно долго через туннель.
 */
export const FONT_FILES = {
  'GolosText-Regular': require('../../assets/fonts/GolosText-Regular.ttf'),
  'GolosText-Medium': require('../../assets/fonts/GolosText-Medium.ttf'),
  'GolosText-SemiBold': require('../../assets/fonts/GolosText-SemiBold.ttf'),
};

export const F = {
  regular: 'GolosText-Regular',
  medium: 'GolosText-Medium',
  semibold: 'GolosText-SemiBold',
  bold: 'GolosText-SemiBold',
  dLight: 'GolosText-Regular',
  dRegular: 'GolosText-Regular',
  dMedium: 'GolosText-Medium',
  dSemibold: 'GolosText-SemiBold',
  dBold: 'GolosText-SemiBold',
  mono: 'Menlo',
} as const;
