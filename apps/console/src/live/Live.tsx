/**
 * Пульт жюри · «Как работает Фин». Светлый сияющий фон, как в приложении. В центре — схема Фина: по связям между
 * его частями бегут импульсы на каждое настоящее событие шлюза, карточки загораются и показывают цифры.
 * Справа — путь текущего хода по шагам с данными и недавние ходы. Внизу — одно поле «спросить Фина».
 * Данные: журнал (/v1/audit/stream) и события всех сессий (/v1/events/stream). Подписать отсюда нельзя.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { usePoll } from '../lib/hooks';
import type { AuditEntry } from '../lib/types';
import { TraceStore } from './trace';
import { PathView } from './path';
import { Flow, type FlowHandle } from './flow';
import { Director } from './signals';
import './live.css';

const SESSION_EVENTS = ['turn.started', 'nlu.parsed', 'step.started', 'step.finished', 'message.agent', 'turn.finished', 'confirmation.created', 'confirmation.resolved', 'document.updated'];

type Ev = { id: number; event: string; data: Record<string, unknown> };

/** Журнал и события всех сессий → ходы (история + живое) и импульсы на схеме (только живое). */
function useFeeds(store: TraceStore, director: Director, sessions: Array<{ id: string }>) {
  const [online, setOnline] = useState(false);
  useEffect(() => {
    let alive = true;
    let audit: EventSource | null = null;
    void fetch('/v1/audit/tail?limit=300')
      .then((r) => (r.ok ? (r.json() as Promise<AuditEntry[]>) : []))
      .catch(() => [] as AuditEntry[])
      .then((tail) => {
        if (!alive) return;
        for (const e of tail) store.audit(e, true);
        store.flush();
        audit = new EventSource(`/v1/audit/stream?afterSeq=${tail.length ? tail[tail.length - 1].seq : 0}`);
        audit.onopen = () => setOnline(true);
        audit.onerror = () => setOnline(false);
        audit.addEventListener('audit', (ev) => {
          try {
            const e = JSON.parse((ev as MessageEvent<string>).data) as AuditEntry;
            store.audit(e);
            director.audit(e);
          } catch {
            /* битая строка */
          }
        });
      });
    // один поток событий всех сессий: у браузера всего 6 соединений к одному адресу
    const events = new EventSource('/v1/events/stream');
    for (const type of SESSION_EVENTS)
      events.addEventListener(type, (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent<string>).data) as Record<string, unknown>;
          store.event(String(d.sessionId), { id: Number(d.eventId) || 0, event: type, data: d });
          director.event(type, d);
        } catch {
          /* битая строка */
        }
      });
    return () => {
      alive = false;
      audit?.close();
      events.close();
    };
  }, [store, director]);
  const loaded = useRef(new Set<string>());
  useEffect(() => {
    for (const s of sessions) {
      if (loaded.current.has(s.id)) continue;
      loaded.current.add(s.id);
      void fetch(`/v1/sessions/${s.id}/events/recent?limit=250`)
        .then((r) => (r.ok ? (r.json() as Promise<Ev[]>) : []))
        .catch(() => [] as Ev[])
        .then((list) => {
          for (const e of list) store.event(s.id, e, true);
          store.flush();
        });
    }
  }, [sessions, store]);
  return online;
}

export function Live() {
  const store = useMemo(() => new TraceStore(), []);
  const flow = useRef<FlowHandle>(null);
  const director = useMemo(() => new Director(() => flow.current), []);
  const admin = usePoll(api.adminState, 5000);
  const [clients, setClients] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch('/v1/clients')
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Array<{ id: number | string; name: string }>) => setClients(Object.fromEntries(list.map((c) => [String(c.id), c.name]))))
      .catch(() => undefined);
  }, []);
  const sessions = useMemo(() => [...(admin.data?.sessions ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)), [admin.data]);
  const names = useMemo(() => Object.fromEntries(sessions.map((x) => [x.id, clients[x.client_id] ?? `клиент ${x.client_id}`])), [sessions, clients]);
  const online = useFeeds(store, director, sessions);

  const [, bump] = useState(0);
  useEffect(() => {
    const off = store.subscribe(() => bump((n) => n + 1));
    return () => {
      off();
    };
  }, [store]);
  const turns = store.list().filter((t) => t.text && t.source !== 'system');

  const [picked, setPicked] = useState<string | null>(null);
  const latest = turns[turns.length - 1] ?? null;
  const lastSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!latest || latest.id === lastSeen.current) return;
    if (lastSeen.current !== null) setPicked(null);
    lastSeen.current = latest.id;
  }, [latest]);
  const current = (picked ? turns.find((t) => t.id === picked) : null) ?? latest;
  const busy = !!latest && !latest.tEnd && Date.now() - latest.t0 < 60000;

  const [sid, setSid] = useState('');
  useEffect(() => {
    if (!sid && sessions.length) setSid(current?.sid ?? sessions[0].id);
  }, [sessions, sid, current]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const send = async () => {
    const phrase = text.trim();
    if (!phrase || !sid) return;
    setSending(true);
    const r = await fetch(`/v1/sessions/${sid}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientMsgId: `jury_${Date.now()}`, text: phrase, source: 'text' }),
    }).catch(() => null);
    setSending(false);
    if (r?.ok) {
      setText('');
      setPicked(null);
    }
  };

  return (
    <div className="calm">
      <div className="c-glow" aria-hidden>
        <i className="g1" />
        <i className="g2" />
        <i className="g3" />
        <i className="g4" />
      </div>
      <header className="c-top">
        <div className="c-brand">Фин · как он работает</div>
        <div className="c-status">
          <i className={online ? 'on' : ''} />
          {online ? 'в реальном времени' : 'подключаюсь…'}
          <a href="#panel">технический пульт</a>
        </div>
      </header>
      <main className="c-main">
        <Flow ref={flow} busy={busy} />
        <section className="c-bottom">
          <div className="c-card c-path">{current ? <PathView key={current.id} t={current} client={names[current.sid]} /> : <div className="c-empty">Спросите Фина с телефона или в поле ниже — здесь появится путь хода.</div>}</div>
          <form
            className="c-ask"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Спросите Фина — и смотрите, как идёт информация" aria-label="Спросить Фина" />
            <select value={sid} onChange={(e) => setSid(e.target.value)} aria-label="От имени клиента">
              {sessions.map((x) => (
                <option key={x.id} value={x.id}>
                  {names[x.id]}
                </option>
              ))}
            </select>
            <button type="submit" disabled={!text.trim() || !sid || sending}>
              Спросить
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
