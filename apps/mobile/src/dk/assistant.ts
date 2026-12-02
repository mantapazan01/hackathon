/**
 * Помощник поверх экранов: какой ответ какой экран открывает.
 * Черновик (confirmation.created) → «Проверка»; прогноз → «Прогноз»; ui.navigate → экран банка.
 * Сами открываются только свежие ответы (вопрос задан только что): при повторном открытии приложения
 * события приходят повтором, и старые ответы не должны уводить с экрана.
 */
import { router, useNavigationContainerRef, type Href } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { segmentsToText, type Block, type BlockOf, type Chip } from '@app/shared';
import { allBlocks, type ChatState, type Turn } from '../state/chat';
import { useSession } from '../state/session';

export { segmentsToText };

const FRESH_MS = 20000;

/**
 * Раздел банка из любого места: экраны поверх банка (чат, прогноз, документ, помощник) закрываются,
 * и вкладки банка переключаются на раздел. Без этого push клал второй экземпляр банка поверх чата.
 */
export function openBank(href: Href) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(href);
}

// корень навигации — чтобы знать, открыт ли уже чат (ставится один раз в корне приложения)
type NavState = { routes?: Array<{ name: string; state?: NavState }> };
let rootNav: { getRootState?: () => NavState | undefined } | null = null;
export function useCaptureRootNav() {
  rootNav = useNavigationContainerRef() as unknown as typeof rootNav;
}
function hasRoute(st: NavState | undefined, name: string): boolean {
  return !!st?.routes?.some((r) => r.name === name || hasRoute(r.state, name));
}
function inStack(name: string): boolean {
  return hasRoute(rootNav?.getRootState?.(), name);
}

/**
 * Открыть чат помощника, не создавая второй: если чат уже под текущим экраном (документ, прогноз, путь платежа,
 * подпись) — экраны над ним закрываются; иначе чат открывается листом поверх текущего экрана.
 */
export function openChat() {
  if (inStack('chat')) router.dismissTo('/chat');
  else router.push('/chat');
}
export const backToChat = openChat;

export function fresh(t: Turn): boolean {
  return Date.now() - t.startedAt < FRESH_MS;
}

export function blockOf<T extends Block['type']>(t: Turn | null | undefined, type: T): BlockOf<T> | null {
  if (!t) return null;
  return (allBlocks(t).find((b) => b.type === type) as BlockOf<T> | undefined) ?? null;
}

/** Текст ответа помощника строками (как прислал шлюз, слова каталога TXT-* без изменений). */
export function textLines(t: Turn): string[] {
  return allBlocks(t)
    .filter((b): b is BlockOf<'text'> => b.type === 'text')
    .flatMap((b) => b.lines.map((l) => segmentsToText(l.segments)));
}

export function briefTurn(chat: ChatState): Turn | null {
  return chat.turns.find((t) => allBlocks(t).some((b) => b.type === 'brief')) ?? null;
}

/** Маршрут шлюза (ui.navigate, tz/06) → экран приложения. */
export function goRoute(route: string) {
  const [path, qs] = route.split('?');
  const filter = /filter=(\w+)/.exec(qs ?? '')?.[1];
  if (path === '/home') return openBank('/bank');
  if (path === '/documents') return openBank({ pathname: '/bank/docs', params: { filter: filter ?? 'all' } });
  if (path.startsWith('/documents/')) return router.push({ pathname: '/doc/[id]', params: { id: path.split('/')[2] } });
  if (path.startsWith('/trace/')) return router.push({ pathname: '/passport/[turnId]', params: { turnId: path.split('/')[2] } });
  if (path === '/counterparties') return openBank('/bank/parties');
  if (path === '/audit') return router.push('/journal');
  if (path === '/profile') return router.push('/profile');
}

/** Подсказка, которую выполняет само устройство (подушка «Свободно сегодня» хранится только на нём). */
export function clientChip(c: Chip, turn: Turn): boolean {
  if (c.payload.clientAction === 'cushion') {
    router.push({ pathname: '/cushion', params: { ask: turn.userText ?? '' } } as Href);
    return true;
  }
  return false;
}

/** Подсказка «Почему?» открывает паспорт решения хода, остальные — уходят помощнику. */
export function isWhy(c: Chip): boolean {
  return c.payload.intent === 'EXPLAIN' || /^почему/i.test(c.label);
}

/**
 * Следит за лентой и открывает экраны ответов. Ставится один раз в корне приложения.
 * Экран подписи сам ведёт на «Путь платежа», поэтому статус после подписи здесь не открывается.
 */
export function useAssistantAutoNav(chat: ChatState) {
  const seenCards = useRef(new Set<string>());
  const seenTurns = useRef(new Set<string>());
  const navSeen = useRef(chat.navSeq);
  useEffect(() => {
    for (const t of chat.turns) {
      if (t.cardId && !seenCards.current.has(t.cardId)) {
        seenCards.current.add(t.cardId);
        const c = chat.cards[t.cardId];
        const createdAt = c ? Date.parse(c.expiresAt) - c.ttlMs : 0;
        if (c && c.state === 'open' && Date.now() - createdAt < FRESH_MS) router.push({ pathname: '/review/[cardId]', params: { cardId: t.cardId } } as Href);
      }
      if (!seenTurns.current.has(t.turnId) && t.status !== 'running') {
        seenTurns.current.add(t.turnId);
        if (fresh(t) && blockOf(t, 'forecast')) router.push({ pathname: '/outlook/[turnId]', params: { turnId: t.turnId } } as Href);
        else if (fresh(t) && blockOf(t, 'free_today')) router.push({ pathname: '/free/[turnId]', params: { turnId: t.turnId } } as Href);
        else if (fresh(t) && blockOf(t, 'reconcile')?.paid) router.push({ pathname: '/reconcile/[turnId]', params: { turnId: t.turnId } } as Href);
      }
    }
  }, [chat.turns, chat.cards]);
  useEffect(() => {
    if (chat.navSeq === navSeen.current) return;
    navSeen.current = chat.navSeq;
    const t = [...chat.turns].reverse().find((x) => x.navigate);
    if (t?.navigate && fresh(t)) goRoute(t.navigate.route);
  }, [chat.navSeq, chat.turns]);
}

/**
 * Вопрос Фину по теме: чат начинается заново с этого вопроса (прежние ходы — под «Предыдущий разговор»),
 * лист выплывает, Фин сразу разбирает. Фраза — обычный текст пользователя (или подсказка с нагрузкой шлюза):
 * тот же разбор, те же TXT-ответы, что и при вводе руками.
 */
export function useAskFin() {
  const { send, setThread } = useSession();
  return useCallback(
    (text: string, opts?: { source?: 'text' | 'chip' | 'quick_action'; payload?: Record<string, unknown>; open?: () => void }) => {
      setThread('pending');
      (opts?.open ?? openChat)();
      void send(text, { source: opts?.source ?? 'quick_action', payload: opts?.payload }).then((turnId) => setThread(turnId));
    },
    [send, setThread],
  );
}
