/** Фоны состояний (design/assets/bg, 1170×2532): градиент, пятна, круги-волны, зерно. */
export const BG = {
  hero: require('../../assets/bg/bg-hero.jpg'),
  heroDone: require('../../assets/bg/bg-hero-done.jpg'),
  heroStop: require('../../assets/bg/bg-hero-stop.jpg'),
  heroForecast: require('../../assets/bg/bg-hero-fc.jpg'),
  heroFocus: require('../../assets/bg/bg-hero-focus.jpg'),
};
export type BgKind = keyof typeof BG;
