import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export type Tone = 'mint' | 'amber' | 'coral' | 'neutral';

export function Panel(props: { id?: string; title: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section id={props.id} className={`panel ${props.className ?? ''}`} aria-label={props.title}>
      <header className="panel-head">
        <h2>{props.title}</h2>
        {props.aside ? <div className="panel-aside">{props.aside}</div> : null}
      </header>
      {props.children}
    </section>
  );
}

/** Чип состояния: точка цвета и подпись (цвет всегда дублируется текстом). */
export function StatusChip(props: { label: string; value: string; tone: Tone; title?: string }) {
  return (
    <span className={`chip chip-${props.tone}`} title={props.title}>
      <span className="dot" aria-hidden="true" />
      <span className="chip-label">{props.label}:</span> <span className="chip-value">{props.value}</span>
    </span>
  );
}

export function Switch(props: { on: boolean; label: string; hint?: string; busy?: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={props.on} className={`switch ${props.on ? 'is-on' : ''}`} disabled={props.busy} onClick={props.onToggle}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-knob" />
      </span>
      <span className="switch-text">
        <span className="switch-label">{props.label}</span>
        {props.hint ? <span className="switch-hint">{props.hint}</span> : null}
      </span>
    </button>
  );
}

export function Modal(props: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose.current();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input, button.btn-primary, button.btn-danger')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={props.title} ref={ref}>
        <h3>{props.title}</h3>
        <div className="modal-body">{props.children}</div>
        <div className="modal-actions">{props.actions}</div>
      </div>
    </div>
  );
}

// ---------- всплывающие сообщения ----------

interface ToastItem {
  id: number;
  text: string;
  tone: Tone;
}
type Notify = (text: string, tone?: Tone) => void;
const ToastCtx = createContext<Notify>(() => undefined);

export function ToastProvider(props: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const notify = useCallback<Notify>((text, tone = 'neutral') => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-3), { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={notify}>
      {props.children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/** Выполнить действие пульта: блокировка кнопки на время запроса, ошибка — во всплывающем сообщении. */
export function useAction() {
  const notify = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, ok?: string | ((r: T) => string)): Promise<T | null> => {
      setBusy(key);
      try {
        const r = await fn();
        if (ok) notify(typeof ok === 'function' ? ok(r) : ok, 'mint');
        return r;
      } catch (e) {
        notify(e instanceof Error ? e.message : String(e), 'coral');
        return null;
      } finally {
        setBusy(null);
      }
    },
    [notify],
  );
  return { busy, run };
}
