import { useEffect, useState } from 'react';
import { Contour } from './blocks/Contour';
import { Faults } from './blocks/Faults';
import { Journal } from './blocks/Journal';
import { Keys } from './blocks/Keys';
import { Model } from './blocks/Model';
import { Qr } from './blocks/Qr';
import { api } from './lib/api';
import { formatDate } from './lib/format';
import { useAuditStream, useBankRequests, usePoll } from './lib/hooks';
import type { Health } from './lib/types';
import { StatusChip, ToastProvider } from './ui/ui';
import { Live } from './live/Live';

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

/** Адрес пульта для QR: шлюз на адресе Mac в локальной сети (PUBLIC_HOST), блок «Сбои». */
function faultsUrl(publicHost: string | undefined): string | null {
  if (!publicHost) return null;
  // в разработке пульт открыт через Vite, а телефону нужен шлюз — он раздаёт собранный пульт
  const port = import.meta.env.DEV ? (import.meta.env.VITE_GATEWAY_PORT as string | undefined) ?? '4020' : window.location.port;
  return `http://${publicHost}${port && port !== '80' ? `:${port}` : ''}/console/#faults`;
}

function StatusChips(props: { health: Health | null; gatewayOk: boolean }) {
  const h = props.health;
  const llm = h?.llm;
  return (
    <div className="chips" aria-label="Состояние стенда">
      <StatusChip label="Банк" value={!h ? '—' : h.bank === 'ok' ? 'работает' : 'не отвечает'} tone={!h ? 'neutral' : h.bank === 'ok' ? 'mint' : 'coral'} />
      <StatusChip label="Шлюз" value={props.gatewayOk ? 'работает' : 'нет связи'} tone={props.gatewayOk ? 'mint' : 'coral'} />
      <StatusChip
        label="Модель"
        value={!llm ? '—' : llm === 'ok' ? 'работает' : llm === 'disabled' ? 'выключена' : 'не отвечает'}
        tone={!llm ? 'neutral' : llm === 'ok' ? 'mint' : llm === 'disabled' ? 'amber' : 'coral'}
        title={h?.llmModel ?? undefined}
      />
      <StatusChip label="Интернет" value="нет" tone="neutral" title="Стенд работает без выхода в интернет: только 127.0.0.1 и локальная сеть" />
    </div>
  );
}

function Console() {
  const hash = useHash();
  const faultsOnly = hash === '#faults';

  const health = usePoll(api.health, 3000);
  const config = usePoll(api.config, 30000);
  const admin = usePoll(api.adminState, 3000);
  const bank = usePoll(api.bankState, faultsOnly ? 2000 : 1500);
  const requests = useBankRequests(bank.data?.counters.requests ?? null, !faultsOnly);
  const audit = useAuditStream(!faultsOnly);

  const gatewayOk = !health.error && !!health.data;
  const hData = gatewayOk ? health.data : null;
  const calcDate = hData?.calcDate ?? config.data?.calcDate ?? null;
  const publicHost = config.data?.publicHost ?? admin.data?.publicHost;
  const writes = Math.max(bank.data?.counters.writes ?? 0, requests.writesSeen);

  const refreshAll = () => {
    bank.refresh();
    admin.refresh();
    health.refresh();
  };
  const onReset = () => {
    requests.restart();
    refreshAll();
  };

  const marker = `Прототип · демо-данные${calcDate ? ` · расчётная дата ${formatDate(calcDate)}` : ''}`;

  useEffect(() => {
    document.title = faultsOnly ? 'Сбои · пульт жюри' : 'Пульт жюри';
  }, [faultsOnly]);

  if (faultsOnly) {
    return (
      <div className="app app-faults">
        <header className="top top-compact">
          <div className="brand">
            <h1>Пульт жюри</h1>
            <div className="marker">{marker}</div>
          </div>
          <StatusChips health={hData} gatewayOk={gatewayOk} />
        </header>
        <Faults bank={bank.data} admin={admin.data} health={hData} compact onReset={onReset} onChanged={refreshAll} />
        <a className="btn btn-ghost btn-wide" href="#">
          Открыть весь пульт
        </a>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>Пульт жюри</h1>
          <div className="marker">
            {marker} · <a href="#">← живая схема «Как думает Фин»</a>
          </div>
          <StatusChips health={hData} gatewayOk={gatewayOk} />
        </div>
        <Qr url={faultsUrl(publicHost)} />
      </header>
      <main className="grid">
        <div className="col col-main">
          <Contour rows={requests.rows} writes={writes} streamOk={requests.ok} execDelayMs={bank.data?.execDelayMs ?? null} />
          <Journal entries={audit.entries} stream={audit.state} replace={audit.replace} />
        </div>
        <div className="col col-side">
          <Faults bank={bank.data} admin={admin.data} health={hData} onReset={onReset} onChanged={refreshAll} />
          <Keys bank={bank.data} onChanged={refreshAll} />
          <Model admin={admin.data} health={hData} />
        </div>
      </main>
    </div>
  );
}

/** Пульт жюри: по умолчанию — живая схема «Как думает Фин»; технический пульт — #panel, сбои с телефона — #faults. */
export function App() {
  const hash = useHash();
  const technical = hash === '#panel' || hash === '#faults';
  useEffect(() => {
    if (!technical) document.title = 'Фин · как он работает';
  }, [technical]);
  return <ToastProvider>{technical ? <Console /> : <Live />}</ToastProvider>;
}
