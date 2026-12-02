/**
 * Сессия клиента: выбор демо-клиента, ключ устройства, поток событий SSE (react-native-sse) с досылкой по Last-Event-ID,
 * отправка сообщений. Подпись — только confirmAndSign() на экране подписи.
 */
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import EventSource from 'react-native-sse';
import { isConfirmWord, isDeclineWord, type ConfirmationCard } from '@app/shared';
import { loadOrCreateKey, registerKey, type DeviceKey } from '../keys/keys';
import { bankDirectUrl, gatewayUrl } from '../net/config';
import { api, GatewayError } from '../net/gateway';
import { EVENT_TYPES, emptyChat, reduce, type ChatState, type Ev } from './chat';

export interface SessionInfo {
  sessionId: string;
  clientId: string;
  clientName: string;
  typeShort: string;
  calcDate: string;
  bankDirectUrl: string;
}

type Action = { type: 'event'; e: Ev } | { type: 'reset' } | { type: 'local'; fn: (s: ChatState) => ChatState };

function reducer(s: ChatState, a: Action): ChatState {
  if (a.type === 'reset') return emptyChat;
  if (a.type === 'local') return a.fn(s);
  return reduce(s, a.e);
}

export type OpenResult = { ok: true } | { ok: false; reason: 'enroll_closed' | 'network' | 'error'; message: string };

interface Ctx {
  /** Попытка восстановить сессию после перезагрузки завершена. */
  ready: boolean;
  session: SessionInfo | null;
  key: DeviceKey | null;
  chat: ChatState;
  connected: boolean;
  /** Локальные подсказки клиента (TXT-ACK-WARNINGS-FIRST и т. п.), не из шлюза. */
  notice: string | null;
  setNotice(n: string | null): void;
  openClient(clientId: string): Promise<OpenResult>;
  restore(): Promise<boolean>;
  logout(): Promise<void>;
  send(text: string, opts?: { source?: 'text' | 'voice' | 'chip' | 'quick_action'; payload?: Record<string, unknown> }): Promise<string | null>;
  startBrief(): Promise<void>;
  decline(card: ConfirmationCard): Promise<void>;
  /** Отмеченные предупреждения карточки (свайп неактивен, пока не закрыты все). */
  acks: Record<string, string[]>;
  setAck(cardId: string, ruleId: string, on: boolean): void;
  /** Свайп проведён для этой карточки: экран подписи открывается только после него (tz/20, правило 8, аудит №7). */
  armSign(cardId: string): void;
  isSignArmed(cardId: string): boolean;
  disarmSign(cardId: string): void;
  /**
   * Тема разговора: с какого хода показывать ленту чата. Вопрос по теме (кнопка «Платёж», «Хватит до…», контрагент)
   * начинает чат заново — прежние ходы прячутся под «Предыдущий разговор». 'pending' — вопрос отправлен, ход ещё не пришёл.
   * Сессия шлюза та же: открытая карточка, уточнения и журнал не теряются.
   */
  thread: string | null;
  setThread(t: string | null): void;
  /**
   * Подушка для «Свободно сегодня» (копейки; null — не задана). Хранится только на устройстве (secure-store / localStorage
   * «демо») и уходит шлюзу в нагрузке каждого сообщения — в модель не попадает (tz/08, 6.1).
   */
  cushion: number | null;
  setCushion(k: number | null): Promise<void>;
}

const SessionCtx = createContext<Ctx | null>(null);
const STORE_KEY = 'session-v1';
const CUSHION_KEY = 'cushion-v1';

async function cushionGet(): Promise<number | null> {
  const raw = Platform.OS === 'web' ? (typeof localStorage === 'undefined' ? null : localStorage.getItem(`demo:${CUSHION_KEY}`)) : await SecureStore.getItemAsync(CUSHION_KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
async function cushionSet(k: number | null) {
  if (Platform.OS === 'web') {
    if (k === null) localStorage.removeItem(`demo:${CUSHION_KEY}`);
    else localStorage.setItem(`demo:${CUSHION_KEY}`, String(k));
    return;
  }
  if (k === null) await SecureStore.deleteItemAsync(CUSHION_KEY);
  else await SecureStore.setItemAsync(CUSHION_KEY, String(k));
}

async function storeGet(): Promise<string | null> {
  if (Platform.OS === 'web') return typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_KEY);
  return SecureStore.getItemAsync(STORE_KEY);
}
async function storeSet(v: string | null) {
  if (Platform.OS === 'web') {
    if (v === null) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, v);
    return;
  }
  if (v === null) await SecureStore.deleteItemAsync(STORE_KEY);
  else await SecureStore.setItemAsync(STORE_KEY, v);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [key, setKey] = useState<DeviceKey | null>(null);
  const [chat, dispatch] = useReducer(reducer, emptyChat);
  const [connected, setConnected] = useState(false);
  const [thread, setThread] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [acks, setAcks] = useState<Record<string, string[]>>({});
  const [ready, setReady] = useState(false);
  const signArm = useRef(new Set<string>());
  const armSign = useCallback((cardId: string) => void signArm.current.add(cardId), []);
  const isSignArmed = useCallback((cardId: string) => signArm.current.has(cardId), []);
  const disarmSign = useCallback((cardId: string) => void signArm.current.delete(cardId), []);
  const lastId = useRef(0);
  const esRef = useRef<EventSource<string> | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const msgN = useRef(0);
  const seen = useRef(0);
  const sidRef = useRef<string | null>(null);

  useEffect(() => {
    lastId.current = chat.lastEventId;
  }, [chat.lastEventId]);

  const connect = useCallback((sid: string) => {
    sidRef.current = sid;
    if (retry.current) clearTimeout(retry.current);
    esRef.current?.removeAllEventListeners();
    esRef.current?.close();
    const url = `${gatewayUrl()}/v1/sessions/${sid}/events?lastEventId=${lastId.current}`;
    const es = new EventSource<string>(url, { pollingInterval: 0, timeout: 0, headers: { 'Last-Event-ID': String(lastId.current) } });
    esRef.current = es;
    seen.current = Date.now();
    es.addEventListener('open', () => {
      seen.current = Date.now();
      setConnected(true);
    });
    // шлюз шлёт ping раз в 10 с: по нему сторож понимает, что поток жив
    es.addEventListener('ping' as never, () => {
      seen.current = Date.now();
    });
    for (const t of EVENT_TYPES) {
      es.addEventListener(t, (ev: { data?: string | null; lastEventId?: string | null }) => {
        if (!ev.data) return;
        try {
          const data = JSON.parse(ev.data);
          const id = Number(ev.lastEventId ?? 0);
          seen.current = Date.now();
          dispatch({ type: 'event', e: { id, event: t, data } });
        } catch {
          /* битое событие */
        }
      });
    }
    es.addEventListener('error', () => {
      setConnected(false);
      es.removeAllEventListeners();
      es.close();
      if (retry.current) clearTimeout(retry.current);
      // автоповтор с Last-Event-ID (NFR-11)
      retry.current = setTimeout(() => connect(sid), 1500);
    });
  }, []);

  useEffect(
    () => () => {
      esRef.current?.close();
      if (retry.current) clearTimeout(retry.current);
    },
    [],
  );

  // Сторож потока (NFR-11): поток мог закрыться «тихо» (перезапуск шлюза, туннель, сон телефона) — библиотека
  // тогда не сообщает ни об ошибке, ни о закрытии. Нет ни события, ни ping 25 с — переподключаемся с Last-Event-ID;
  // вернулись из фона и тишина дольше 12 с — сразу.
  useEffect(() => {
    const check = (limit: number) => {
      const sid = sidRef.current;
      if (sid && esRef.current && Date.now() - seen.current > limit) {
        setConnected(false);
        connect(sid);
      }
    };
    const t = setInterval(() => check(25000), 5000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check(12000);
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [connect]);

  const begin = useCallback(
    async (info: SessionInfo, k: DeviceKey) => {
      setKey(k);
      setSession(info);
      dispatch({ type: 'reset' });
      lastId.current = 0;
      await storeSet(JSON.stringify(info));
      connect(info.sessionId);
    },
    [connect],
  );

  const openClient = useCallback(
    async (clientId: string): Promise<OpenResult> => {
      try {
        const cfg = await api.config();
        let k = await loadOrCreateKey(clientId);
        const tryCreate = async () => api.createSession(clientId, k.serial!);
        if (!k.serial) {
          const r = await registerKey(bankDirectUrl(cfg.bankDirectUrl), k);
          if (!r.ok) return r;
          k = r.key;
        }
        let s;
        try {
          s = await tryCreate();
        } catch (e) {
          // ключ мог пропасть после сброса демо — регистрируем заново (только в окне привязки)
          if (e instanceof GatewayError && e.code === 'key_not_registered') {
            const r = await registerKey(bankDirectUrl(cfg.bankDirectUrl), { ...k, serial: null });
            if (!r.ok) return r;
            k = r.key;
            s = await tryCreate();
          } else throw e;
        }
        await begin({ sessionId: s.sessionId, clientId, clientName: s.client.name, typeShort: s.client.typeShort, calcDate: s.calcDate, bankDirectUrl: cfg.bankDirectUrl }, k);
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: e instanceof GatewayError && e.status === 0 ? 'network' : 'error', message: (e as Error).message };
      }
    },
    [begin],
  );

  const restore = useCallback(async () => {
    const raw = await storeGet();
    if (!raw) return false;
    try {
      const info = JSON.parse(raw) as SessionInfo;
      // Полный вход заново: банк мог перезапуститься и забыть ключи устройств — тогда ключ регистрируется снова
      // (в окне привязки), а шлюз присоединяет устройство к той же активной сессии (joined) и досылает события.
      const r = await openClient(info.clientId);
      if (!r.ok) await storeSet(null);
      return r.ok;
    } catch {
      await storeSet(null);
      return false;
    }
  }, [openClient]);

  // восстановление сессии один раз при запуске (в т. ч. при прямом заходе на /assistant в вебе)
  useEffect(() => {
    // не дольше 10 с: если стенд не отвечает, показываем выбор клиента с «Повторить», а не пустой экран
    const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), 10000));
    Promise.race([restore(), timeout])
      .then((ok) => console.log(`[app] сессия ${ok ? 'восстановлена' : 'не восстановлена'}`))
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);

  const logout = useCallback(async () => {
    sidRef.current = null;
    if (retry.current) clearTimeout(retry.current);
    esRef.current?.removeAllEventListeners();
    esRef.current?.close();
    esRef.current = null;
    await storeSet(null);
    setSession(null);
    setThread(null);
    dispatch({ type: 'reset' });
  }, []);

  const [cushion, setCushionState] = useState<number | null>(null);
  useEffect(() => {
    void cushionGet().then(setCushionState);
  }, []);
  const setCushion = useCallback(async (k: number | null) => {
    setCushionState(k);
    await cushionSet(k);
  }, []);

  const send: Ctx['send'] = useCallback(
    async (text, opts = {}) => {
      if (!session) return null;
      const source = opts.source ?? 'text';
      // «Да»/«нет» при открытой карточке обрабатывает клиент до шлюза (tz/03, раздел 5)
      const open = Object.values(chat.cards).find((c) => c.state === 'open' && Date.parse(c.expiresAt) > Date.now());
      if (open && source === 'text') {
        if (isDeclineWord(text)) {
          await api.decline(session.sessionId, open.cardId, 'user_no').catch(() => undefined);
          return null;
        }
        if (isConfirmWord(text)) {
          const acked = acks[open.cardId] ?? [];
          const missing = open.warnings.filter((w) => !acked.includes(w.ruleId));
          // Подтверждение текстом не подписывает: подпись — только через экран подписи с подтверждением устройства
          setNotice(missing.length ? 'На карточке есть предупреждения. Отметьте каждое, что прочитали, — после этого платёж можно будет отправить.' : 'Проведите «Проверить и подписать» — подпись ставится на экране подписи.');
          return null;
        }
      }
      try {
        // подушка — только с устройства, как число в нагрузке; если нагрузка уже несёт свою — не трогаем
        const payload = cushion !== null && opts.payload?.cushionKopecks === undefined ? { ...(opts.payload ?? {}), cushionKopecks: cushion } : opts.payload;
        const r = await api.send(session.sessionId, { clientMsgId: `c${Date.now()}_${++msgN.current}`, text, source, payload });
        return r.turnId;
      } catch {
        setNotice('Нет связи со стендом');
        return null;
      }
    },
    [session, chat.cards, acks, cushion],
  );

  const startBrief = useCallback(async () => {
    if (!session) return;
    await api.brief(session.sessionId).catch(() => undefined);
  }, [session]);

  const decline = useCallback(
    async (card: ConfirmationCard) => {
      if (!session) return;
      await api.decline(session.sessionId, card.cardId, 'user_no').catch(() => undefined);
    },
    [session],
  );

  const setAck = useCallback((cardId: string, ruleId: string, on: boolean) => {
    setAcks((a) => {
      const cur = new Set(a[cardId] ?? []);
      if (on) cur.add(ruleId);
      else cur.delete(ruleId);
      return { ...a, [cardId]: [...cur] };
    });
  }, []);

  const value = useMemo<Ctx>(
    () => ({ ready, session, key, chat, connected, notice, setNotice, openClient, restore, logout, send, startBrief, decline, acks, setAck, armSign, isSignArmed, disarmSign, thread, setThread, cushion, setCushion }),
    [ready, session, key, chat, connected, notice, openClient, restore, logout, send, startBrief, decline, acks, setAck, armSign, isSignArmed, disarmSign, thread, cushion, setCushion],
  );
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession(): Ctx {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('SessionProvider missing');
  return c;
}
