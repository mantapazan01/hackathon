/**
 * Откуда открыли чат: виджет «Спросите или поручите» (или плавающая кнопка Фина) перед переходом запоминает свою
 * рамку и шарик Фина. Чат по ним вырастает из виджета, шарик перелетает в шапку, а при закрытии всё собирается
 * обратно в виджет (src/dk/morph.tsx). Точка живёт недолго: если перехода не случилось, через пару секунд она
 * уже не действует.
 */

/** Всё, что умеет замериться в окне (View по ref). */
type Measurable = { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LaunchOrigin {
  /** рамка виджета в координатах окна и её скругление */
  rect: Rect;
  radius: number;
  /** шарик Фина на виджете */
  orb: Rect;
  /** плашка с надписью (bar) или круглая плавающая кнопка (fab) */
  kind: 'bar' | 'fab';
  title?: string;
  sub?: string;
}

const TTL_MS = 2000;
let pending: { o: LaunchOrigin; at: number } | null = null;

/** Точка запуска, если её только что оставил виджет (не стирает: чат стирает её сам после первого кадра). */
export function peekLaunch(): LaunchOrigin | null {
  return pending && Date.now() - pending.at < TTL_MS ? pending.o : null;
}

export function clearLaunch() {
  pending = null;
}

const measure = (m: Measurable | null) =>
  new Promise<Rect | null>((resolve) => {
    if (!m) return resolve(null);
    m.measureInWindow((x, y, w, h) => resolve(w > 0 && h > 0 ? { x, y, w, h } : null));
  });

/** Замерить виджет и шарик и только потом открыть чат; без замера (экран уже уходит) — обычное открытие снизу. */
export function launchFrom(
  t: { box: Measurable | null; orb: Measurable | null; radius: number; kind: LaunchOrigin['kind']; title?: string; sub?: string },
  open: () => void,
) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    open();
  };
  void Promise.all([measure(t.box), measure(t.orb)]).then(([rect, orb]) => {
    if (!done && rect && orb) pending = { o: { rect, orb, radius: t.radius, kind: t.kind, title: t.title, sub: t.sub }, at: Date.now() };
    go();
  });
  setTimeout(go, 150);
}

/**
 * Чат и листы открываются поверх раздела, раздел под ними не уходит: когда такой экран закрывается, разделу
 * не надо заново проигрывать появление блоков (Stagger) — иначе кажется, что страница перезагрузилась.
 */
let overlayClosedAt = 0;
export function noteOverlayClosed() {
  overlayClosedAt = Date.now();
}
export function justClosedOverlay(): boolean {
  return Date.now() - overlayClosedAt < 1200;
}
