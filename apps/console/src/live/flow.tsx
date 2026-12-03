/**
 * Схема Фина: части системы — графитовые карточки с тонкой рамкой, связи — тонкие изогнутые линии. Каждое настоящее
 * событие шлюза — сигнал: по линии пробегает короткий штрих с хвостом (едет по stroke-dashoffset), рамка
 * узла-получателя на миг подсвечивается, и в нём появляется настоящая цифра.
 * Сигналы идут друг за другом, а не пачкой, чтобы глаз успевал следить. Без частиц и неона.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';

export type NodeKey = 'phone' | 'core' | 'model' | 'orch' | 'read' | 'bank' | 'checks' | 'sign' | 'submit';
export type EdgeKey = 'phone-core' | 'core-model' | 'core-orch' | 'orch-read' | 'read-bank' | 'orch-checks' | 'checks-sign' | 'phone-sign' | 'sign-submit' | 'submit-bank';
export type Kind = 'read' | 'write' | 'warn';

// сцена рисуется в своей системе 1440 × 720 и целиком масштабируется под экран — линии всегда стыкуются с карточками
export const W = 1440;
export const H = 720;
const NW = 284; // ширина карточки
const NH = 96; // высота карточки
const CW = 300;
const CH = 112;
export const NODES: Record<NodeKey, { x: number; y: number; title: string; hint: string; icon: ReactNode; big?: boolean }> = {
  phone: { x: 150, y: 330, title: 'Клиент', hint: 'телефон · приложение', icon: <IcoPhone /> },
  core: { x: 540, y: 330, title: 'Фин', hint: 'шлюз · ведёт разговор', icon: null, big: true },
  model: { x: 540, y: 95, title: 'Понимание', hint: 'модель на этом Mac', icon: <IcoSpark /> },
  orch: { x: 930, y: 330, title: 'План и факты', hint: 'шаги и расчёты', icon: <IcoPlan /> },
  read: { x: 1170, y: 110, title: 'Чтение банка', hint: 'только чтение', icon: <IcoRead /> },
  bank: { x: 1305, y: 400, title: 'Банк', hint: 'API стенда', icon: <IcoBank /> },
  checks: { x: 900, y: 590, title: '13 проверок', hint: 'перед подписью', icon: <IcoCheck /> },
  sign: { x: 540, y: 590, title: 'Подпись', hint: 'свайп + код телефона', icon: <IcoSign /> },
  submit: { x: 1200, y: 615, title: 'Отправка', hint: 'единственная запись', icon: <IcoSend /> },
};
const size = (k: NodeKey) => (NODES[k].big ? { w: CW, h: CH } : { w: k === 'bank' ? 240 : NW, h: NH });
/** Точка на краю карточки: r — правый, l — левый, t — верх, b — низ. */
const at = (k: NodeKey, side: 'r' | 'l' | 't' | 'b') => {
  const n = NODES[k];
  const { w, h } = size(k);
  return side === 'r' ? [n.x + w / 2, n.y] : side === 'l' ? [n.x - w / 2, n.y] : side === 't' ? [n.x, n.y - h / 2] : [n.x, n.y + h / 2];
};
const hor = (a: number[], b: number[]) => {
  const dx = (b[0] - a[0]) * 0.5;
  return `M${a[0]} ${a[1]} C${a[0] + dx} ${a[1]} ${b[0] - dx} ${b[1]} ${b[0]} ${b[1]}`;
};
const ver = (a: number[], b: number[]) => {
  const dy = (b[1] - a[1]) * 0.5;
  return `M${a[0]} ${a[1]} C${a[0]} ${a[1] + dy} ${b[0]} ${b[1] - dy} ${b[0]} ${b[1]}`;
};
const mix = (a: number[], b: number[]) => `M${a[0]} ${a[1]} C${a[0] + (b[0] - a[0]) * 0.6} ${a[1]} ${b[0]} ${a[1] + (b[1] - a[1]) * 0.4} ${b[0]} ${b[1]}`;
export const EDGES: Record<EdgeKey, string> = {
  'phone-core': hor(at('phone', 'r'), at('core', 'l')),
  'core-model': ver(at('core', 't'), at('model', 'b')),
  'core-orch': hor(at('core', 'r'), at('orch', 'l')),
  'orch-read': mix(at('orch', 'r'), at('read', 'b')),
  'read-bank': mix(at('read', 'r'), at('bank', 't')),
  'orch-checks': ver(at('orch', 'b'), at('checks', 't')),
  'checks-sign': hor(at('checks', 'l'), at('sign', 'r')),
  'phone-sign': mix(at('phone', 'b'), at('sign', 'l')),
  'sign-submit': (() => {
    const a = at('sign', 'b');
    const b = at('submit', 'b');
    return `M${a[0]} ${a[1]} C${a[0]} ${H - 20} ${b[0]} ${H - 20} ${b[0]} ${b[1]}`;
  })(),
  'submit-bank': mix(at('submit', 'r'), at('bank', 'b')),
};

export interface FlowHandle {
  /** импульс по связи; rev — в обратную сторону */
  pulse(edge: EdgeKey, rev?: boolean, kind?: Kind): void;
  /** карточка загорается и показывает строку с настоящими данными */
  light(node: NodeKey, note?: string, kind?: Kind): void;
}

interface Run {
  id: number;
  edge: EdgeKey;
  rev: boolean;
  kind: Kind;
}

export const Flow = forwardRef<FlowHandle, { busy: boolean }>(function Flow({ busy }, ref) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [lit, setLit] = useState<Partial<Record<NodeKey, { k: number; kind: Kind }>>>({});
  const [notes, setNotes] = useState<Partial<Record<NodeKey, string>>>({});
  const id = useRef(0);
  useImperativeHandle(ref, () => ({
    pulse(edge, rev = false, kind = 'read') {
      const r = { id: ++id.current, edge, rev, kind };
      setRuns((x) => [...x, r]);
      setTimeout(() => setRuns((x) => x.filter((y) => y.id !== r.id)), 1500);
    },
    light(node, note, kind = 'read') {
      setLit((l) => ({ ...l, [node]: { k: (l[node]?.k ?? 0) + 1, kind } }));
      if (note !== undefined) setNotes((n) => ({ ...n, [node]: note }));
    },
  }));
  // вся сцена масштабируется как картинка: по ширине и по высоте места
  const wrap = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.7);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setK(Math.min(e.contentRect.width / W, e.contentRect.height / H)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="flow" ref={wrap}>
      <div className="flow-stage" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${k})` }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="flow-svg" aria-hidden>
        {(Object.keys(EDGES) as EdgeKey[]).map((e) => (
          <path key={e} d={EDGES[e]} className={`edge ${e === 'sign-submit' || e === 'submit-bank' ? 'edge-write' : ''}`} />
        ))}
        {runs.map((r) => (
          <Signal key={r.id} run={r} />
        ))}
      </svg>
      {(Object.keys(NODES) as NodeKey[]).map((key) => {
        const n = NODES[key];
        const l = lit[key];
        return (
          <div key={key} className={`node ${n.big ? 'node-core' : ''} ${key === 'submit' ? 'node-write' : ''}`} style={{ left: n.x, top: n.y, width: size(key).w, height: size(key).h }}>
            {l ? <span key={l.k} className={`node-ring ring-${l.kind}`} /> : null}
            {n.big ? <FinOrb busy={busy} size={64} /> : <span className="node-ico">{n.icon}</span>}
            <div className="node-text">
              <div className="node-title">{n.title}</div>
              <div className="node-hint">{n.hint}</div>
              {notes[key] ? (
                <div key={notes[key]} className="node-note">
                  {notes[key]}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
});

/** Сигнал: кусок штриха со свечением едет по линии (stroke-dashoffset), за ним — мягкий хвост. */
function Signal({ run }: { run: Run }) {
  const start = (el: SVGPathElement | null, seg: number) => {
    if (!el || el.dataset.go) return;
    el.dataset.go = '1';
    const len = el.getTotalLength();
    el.style.strokeDasharray = `${seg} ${len + seg}`;
    const from = run.rev ? -len : seg;
    const to = run.rev ? seg : -len;
    el.animate([{ strokeDashoffset: from }, { strokeDashoffset: to }], { duration: 650 + len * 0.9, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
  };
  return (
    <g className={`signal sig-${run.kind}`}>
      <path ref={(el) => start(el, 90)} d={EDGES[run.edge]} className="sig-trail" />
      <path ref={(el) => start(el, 28)} d={EDGES[run.edge]} className="sig-core" />
    </g>
  );
}

export function FinOrb({ busy = false, size = 54 }: { busy?: boolean; size?: number }) {
  return (
    <span className={`fin ${busy ? 'fin-busy' : ''}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size}>
        <circle cx="50" cy="50" r="50" fill="#1F8F7E" />
        <rect className="fin-eye" x="36" y="33" width="10" height="28" rx="5" fill="#EEF0F5" />
        <rect className="fin-eye" x="54" y="33" width="10" height="28" rx="5" fill="#EEF0F5" />
      </svg>
    </span>
  );
}

// тонкие линейные значки 24×24
function Svg({ d }: { d: string[] }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {d.map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}
function IcoPhone() {
  return <Svg d={['M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M11 18h2']} />;
}
function IcoSpark() {
  // разбор фразы в поля: строка текста → скобки JSON
  return <Svg d={['M8 4H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h1', 'M16 4h1a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-1']} />;
}
function IcoPlan() {
  return <Svg d={['M5 6h14', 'M5 12h10', 'M5 18h6', 'M18 15l2 2-2 2']} />;
}
function IcoRead() {
  return <Svg d={['M4 7h16', 'M4 12h16', 'M4 17h10']} />;
}
function IcoBank() {
  return <Svg d={['M4 10h16', 'M12 4l8 4H4z', 'M6 10v7', 'M10 10v7', 'M14 10v7', 'M18 10v7', 'M4 20h16']} />;
}
function IcoCheck() {
  return <Svg d={['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z', 'M9 12l2 2 4-4']} />;
}
function IcoSign() {
  return <Svg d={['M4 17c3-1 4-6 6-6s1 5 3 5 2-3 4-3 2 2 3 2', 'M4 21h16']} />;
}
function IcoSend() {
  return <Svg d={['M4 12l16-8-6 16-2-6z', 'M12 14l8-10']} />;
}
