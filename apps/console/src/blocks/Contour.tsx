import { isWrite } from '../lib/hooks';
import { formatInt, formatSeconds, plural, shortPath, timeOf } from '../lib/format';
import type { BankRequest } from '../lib/types';
import { Panel } from '../ui/ui';

function statusTone(s: number): string {
  if (s === 0 || s >= 500) return 'coral';
  if (s >= 400) return 'amber';
  return 'ok';
}

function RequestRow({ r }: { r: BankRequest }) {
  const write = isWrite(r.method);
  const { path, query } = shortPath(r.path);
  return (
    <li className={`req-row ${write ? 'is-write' : ''}`} title={r.path}>
      <span className="req-time">{timeOf(r.ts)}</span>
      <span className={`method method-${write ? 'write' : 'read'}`}>{r.method}</span>
      <span className="req-path">
        {path}
        {query ? <span className="req-query">?{query}</span> : null}
      </span>
      <span className={`req-status st-${statusTone(r.status)}`}>{r.status}</span>
      <span className="req-ms">{r.latencyMs === null ? '' : `${formatInt(r.latencyMs)} мс`}</span>
    </li>
  );
}

/** Блок «Контур» (tz/04, раздел 4): живой поток запросов шлюза к банку и счётчик записей. */
export function Contour(props: { rows: BankRequest[]; writes: number; streamOk: boolean; execDelayMs: number | null }) {
  const { rows, writes } = props;
  const reads = rows.filter((r) => !isWrite(r.method)).length;
  return (
    <Panel
      id="contour"
      title="Контур"
      className="contour"
      aside={<span className={`stream-state ${props.streamOk ? '' : 'is-off'}`}>{props.streamOk ? 'запросы шлюза к банку · вживую' : 'нет связи со шлюзом'}</span>}
    >
      <div className="contour-top">
        <div className="readonly">
          <svg className="readonly-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <div>
            <div className="readonly-title">До подтверждения: только чтение</div>
            <div className="readonly-sub">POST и PATCH уходят в банк только после подписи</div>
          </div>
        </div>
        <div className={`writes ${writes > 0 ? 'has-writes' : ''}`} aria-live="polite">
          <span className="writes-num">{formatInt(writes)}</span>
          <span className="writes-label">
            {plural(writes, 'запись', 'записи', 'записей')} в банк
            <br />
            <span className="writes-sub">
              {formatInt(reads)} {plural(reads, 'чтение', 'чтения', 'чтений')} в ленте
            </span>
          </span>
        </div>
      </div>
      <div className="req-head" aria-hidden="true">
        <span>Время</span>
        <span>Метод</span>
        <span>Путь</span>
        <span>Статус</span>
        <span className="req-ms">Ответ</span>
      </div>
      {rows.length ? (
        <ol className="req-list scroll">
          {rows.map((r) => (
            <RequestRow key={r.id} r={r} />
          ))}
        </ol>
      ) : (
        <div className="empty">Запросов к банку пока нет. Выберите клиента в веб-клиенте — здесь появятся вызовы GET.</div>
      )}
      {props.execDelayMs ? (
        <div className="panel-foot">Исполнение платежа ускорено для демо: через {formatSeconds(props.execDelayMs)} после приёма банком</div>
      ) : null}
    </Panel>
  );
}
