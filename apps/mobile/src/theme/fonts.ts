/** Шрифты Inter и Inter Display — из файлов приложения (tz/20 правило 2: не Google Fonts). */
export const FONT_FILES = {
  'Inter-Regular': require('../../assets/fonts/Inter-Regular.otf'),
  'Inter-Medium': require('../../assets/fonts/Inter-Medium.otf'),
  'Inter-SemiBold': require('../../assets/fonts/Inter-SemiBold.otf'),
  'Inter-Bold': require('../../assets/fonts/Inter-Bold.otf'),
  'InterDisplay-Light': require('../../assets/fonts/InterDisplay-Light.otf'),
  'InterDisplay-Regular': require('../../assets/fonts/InterDisplay-Regular.otf'),
  'InterDisplay-Medium': require('../../assets/fonts/InterDisplay-Medium.otf'),
  'InterDisplay-SemiBold': require('../../assets/fonts/InterDisplay-SemiBold.otf'),
  'InterDisplay-Bold': require('../../assets/fonts/InterDisplay-Bold.otf'),
  // итоговый дизайн: Golos Text (OFL, assets/fonts/GolosText-OFL.txt)
  'GolosText-Regular': require('../../assets/fonts/GolosText-Regular.ttf'),
  'GolosText-Medium': require('../../assets/fonts/GolosText-Medium.ttf'),
  'GolosText-SemiBold': require('../../assets/fonts/GolosText-SemiBold.ttf'),
};

export const F = {
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
  dLight: 'InterDisplay-Light',
  dRegular: 'InterDisplay-Regular',
  dMedium: 'InterDisplay-Medium',
  dSemibold: 'InterDisplay-SemiBold',
  dBold: 'InterDisplay-Bold',
  mono: 'Menlo',
} as const;
