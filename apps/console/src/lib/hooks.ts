import { useCallback, useEffect, useRef, useState } from 'react';
import { api, AUDIT_STREAM_URL } from './api';
import type { AuditEntry, BankRequest } from './types';

/** Опрос без наложения запросов: следующий — через `ms` после ответа на предыдущий. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const kick = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const tick = async () => {
      if (!alive || running) return;
      running = true;
      clearTimeout(timer);
      try {
        const d = await fnRef.current();
        if (alive) {
          setData(d);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        running = false;
        if (alive) timer = setTimeout(tick, ms);
      }
    };
    kick.current = () => void tick();
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [ms, enabled]);

  const refresh = useCallback(() => kick.current(), []);
  return { data, error, refresh };
}

/** Текущее время, обновляется раз в `ms` (для обратных отсчётов). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * Живая лента журнала: SSE /v1/audit/stream (история, затем новые записи).
 * Сброс демо обнуляет нумерацию: запись с тем же seq, но другим хэшем, или «demo.reset» под № 1
 * означает новую цепочку — старые записи с этого места выбрасываются.
 */
export type StreamState = 'connecting' | 'open' | 'error';

export function useAuditStream(enabled = true) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [state, setState] = useState<StreamState>('connecting');
  const store = useRef(new Map<number, AuditEntry>());
  const dirty = useRef(false);

  const put = useCallback((e: AuditEntry) => {
    const m = store.current;
    const old = m.get(e.seq);
    if ((e.type === 'demo.reset' && e.seq === 1) || (old && old.hash !== e.hash)) {
      for (const k of [...m.keys()]) if (k >= e.seq) m.delete(k);
    }
    m.set(e.seq, e);
    dirty.current = true;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const connect = () => {
      es = new EventSource(AUDIT_STREAM_URL);
      // шлюз отдаёт заголовки потока вместе с первой записью или пингом: при пустом журнале
      // «open» приходит не сразу, поэтому до ошибки состояние — «подключаюсь», а не «нет связи»
      es.onopen = () => setState('open');
      es.onerror = () => {
        setState('error');
        // ответ не 200 (например, шлюз за прокси лежит) закрывает поток насовсем — переподключаемся сами
        if (es?.readyState === EventSource.CLOSED && alive) {
          es.close();
          retry = setTimeout(connect, 3000);
        }
      };
      es.addEventListener('audit', (ev) => {
        setState('open');
        try {
          put(JSON.parse((ev as MessageEvent<string>).data) as AuditEntry);
        } catch {
          /* битая строка потока — пропускаем */
        }
      });
    };
    connect();
    const flush = setInterval(() => {
      if (!dirty.current) return;
      dirty.current = false;
      setEntries([...store.current.values()].sort((a, b) => a.seq - b.seq));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(retry);
      es?.close();
      clearInterval(flush);
    };
  }, [enabled, put]);

  /** Подменить запись (после «Испортить запись» — показать изменённый payload). */
  const replace = useCallback((e: AuditEntry) => {
    store.current.set(e.seq, e);
    dirty.current = true;
  }, []);

  const clear = useCallback(() => {
    store.current.clear();
    dirty.current = true;
  }, []);

  return { entries, state, replace, clear };
}

const KEEP_REQUESTS = 300;

/**
 * Живой поток запросов к банку: опрос /__bank/requests?afterId= каждые ~700 мс.
 * Сброс банка пересоздаёт базу и нумерацию — тогда поток начинается заново.
 */
export function useBankRequests(totalRequests: number | null, enabled = true, ms = 700) {
  const [rows, setRows] = useState<BankRequest[]>([]);
  const [ok, setOk] = useState(true);
  /** Записи (POST, PATCH), увиденные пультом с последнего сброса. */
  const [writesSeen, setWritesSeen] = useState(0);
  const lastId = useRef<number | null>(null);

  const restart = useCallback(() => {
    lastId.current = 0;
    setRows([]);
    setWritesSeen(0);
  }, []);

  // после сброса банка счётчик запросов меньше последнего увиденного номера
  useEffect(() => {
    if (totalRequests !== null && lastId.current !== null && totalRequests < lastId.current) restart();
  }, [totalRequests, restart]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        if (lastId.current === null) {
          // первый показ: только последние записи, а не вся история
          const st = await api.bankState();
          lastId.current = Math.max(0, st.counters.requests - KEEP_REQUESTS);
        }
        const fresh = await api.bankRequests(lastId.current);
        if (!alive) return;
        setOk(true);
        if (Array.isArray(fresh) && fresh.length) {
          lastId.current = fresh[fresh.length - 1].id;
          setRows((prev) => [...fresh.slice().reverse(), ...prev].slice(0, KEEP_REQUESTS));
          const w = fresh.filter((r) => isWrite(r.method)).length;
          if (w) setWritesSeen((n) => n + w);
        }
      } catch {
        if (alive) setOk(false);
      } finally {
        if (alive) timer = setTimeout(tick, ms);
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [enabled, ms]);

  return { rows, ok, writesSeen, restart };
}

/** Запись в банк — POST или PATCH (tz/04, раздел 4: счётчик записей). */
export function isWrite(method: string): boolean {
  return method === 'POST' || method === 'PATCH';
}
