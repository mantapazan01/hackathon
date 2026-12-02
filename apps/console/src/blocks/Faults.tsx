import { useState } from 'react';
import { api } from '../lib/api';
import { formatTtl } from '../lib/format';
import type { AdminState, BankState, Fault, FaultMode, FaultTarget, Health } from '../lib/types';
import { Modal, Panel, Switch, useAction } from '../ui/ui';

const TARGETS: Array<{ target: FaultTarget; label: string }> = [
  { target: 'documents.list', label: 'Документы' },
  { target: 'balance', label: 'Баланс' },
  { target: 'counterparties', label: 'Контрагенты' },
  { target: '*', label: 'Всё' },
];
const MODES: Array<{ mode: FaultMode; label: string }> = [
  { mode: 'http500', label: 'Ошибка 500' },
  { mode: 'timeout', label: 'Таймаут' },
  { mode: 'empty', label: 'Пустой ответ' },
];
const REJECT_REASON = 'Отказ банка: счёт получателя закрыт';
const SILENCE_MS = 20000;
const DEFAULT_TTL_MS = 300000;

const TARGET_LABEL: Record<FaultTarget, string> = {
  clients: 'Клиент',
  counterparties: 'Контрагенты',
  balance: 'Баланс',
  'documents.list': 'Документы',
  'documents.create': 'Создание документа',
  'documents.patch': 'Заполнение документа',
  'documents.sign': 'Подпись документа',
  '*': 'Всё',
};
const MODE_LABEL: Record<FaultMode, string> = {
  http500: 'Ошибка 500',
  http502: 'Ошибка 502',
  http504: 'Ошибка 504',
  timeout: 'Таймаут',
  empty: 'Пустой ответ',
  slow: 'Медленный ответ',
  reject: 'Отказ банка',
};

export function faultLabel(f: Fault): string {
  return f.mode === 'reject' ? MODE_LABEL.reject : `${MODE_LABEL[f.mode] ?? f.mode} → ${TARGET_LABEL[f.target] ?? f.target}`;
}

/** Блок «Сбои (пульт жюри)» (tz/04, раздел 4; tz/14, шаги 8, 13, 16). */
export function Faults(props: {
  bank: BankState | null;
  admin: AdminState | null;
  health: Health | null;
  compact?: boolean;
  onReset: () => void;
  onChanged: () => void;
}) {
  const { busy, run } = useAction();
  const [confirmReset, setConfirmReset] = useState(false);
  const faults = props.bank?.faults ?? [];
  const find = (target: FaultTarget, mode: FaultMode) => faults.find((f) => f.target === target && f.mode === mode);
  const reject = faults.find((f) => f.mode === 'reject');
  const ttl = props.admin?.confirmTtlMs ?? null;
  const llm = props.health?.llm ?? props.admin?.health.llm ?? null;
  const noBank = !props.bank;
  // сбои, которых не видно на кнопках (другие цели и режимы, включённые не с этого пульта)
  const inGrid = (f: Fault) => f.mode === 'reject' || (TARGETS.some((t) => t.target === f.target) && MODES.some((m) => m.mode === f.mode));
  const other = faults.filter((f) => !inGrid(f));

  const toggle = async (target: FaultTarget, mode: FaultMode, label: string, payload?: Record<string, unknown>) => {
    const active = find(target, mode);
    await run(
      `${target}:${mode}`,
      (): Promise<unknown> => (active ? api.removeFault(active.id) : api.addFault(target, mode, payload)),
      active ? `Сбой выключен: ${label}` : `Сбой включён: ${label}`,
    );
    props.onChanged();
  };

  return (
    <Panel
      id="faults"
      title="Сбои (пульт жюри)"
      className={`faults ${props.compact ? 'is-compact' : ''}`}
      aside={
        faults.length ? (
          <span className="badge badge-coral">
            {faults.length === 1 ? '1 сбой активен' : `активных сбоев: ${faults.length}`}
          </span>
        ) : (
          <span className="badge">сбоев нет</span>
        )
      }
    >
      <div className="scroll faults-body">
        <div className="fault-grid" role="group" aria-label="Сбои банка по целям">
          {TARGETS.map(({ target, label: tLabel }) => (
            <div className="fault-row" key={target}>
              <span className="fault-target">{tLabel}</span>
              {MODES.map(({ mode, label: mLabel }) => {
                const na = mode === 'empty' && target === 'balance';
                const active = find(target, mode);
                const label = `${mLabel} → ${tLabel}`;
                if (na) {
                  return (
                    <span key={mode} className="fault-btn is-na" title="Баланс — не список: пустой ответ к нему не применяется">
                      —
                    </span>
                  );
                }
                return (
                  <button
                    key={mode}
                    type="button"
                    className={`fault-btn ${active ? 'is-active' : ''}`}
                    aria-pressed={!!active}
                    aria-label={label}
                    disabled={noBank || busy === `${target}:${mode}`}
                    onClick={() => void toggle(target, mode, label)}
                  >
                    {active ? <span className="pulse" aria-hidden="true" /> : null}
                    {mLabel}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <button
          type="button"
          className={`fault-btn fault-reject ${reject ? 'is-active' : ''}`}
          aria-pressed={!!reject}
          disabled={noBank || busy === 'documents.sign:reject'}
          onClick={() => void toggle('documents.sign', 'reject', 'Отказ банка', { reason: REJECT_REASON })}
        >
          {reject ? <span className="pulse" aria-hidden="true" /> : null}
          <span className="fault-reject-title">Отказ банка</span>
          <span className="fault-reject-sub">следующий подписанный платёж банк отклонит: «{REJECT_REASON.replace('Отказ банка: ', '')}»</span>
        </button>

        <div className="fault-active">
          {other.length ? (
            <ul className="fault-list">
              {other.map((f) => (
                <li key={f.id} className="fault-item">
                  <span className="pulse" aria-hidden="true" />
                  <span>
                    {faultLabel(f)}
                    <span className="muted"> · {f.remaining === -1 ? 'пока не выключат' : `ещё ${f.remaining}`}</span>
                  </span>
                  <button type="button" className="icon-btn" aria-label={`Выключить: ${faultLabel(f)}`} disabled={busy === `rm:${f.id}`} onClick={() => void run(`rm:${f.id}`, () => api.removeFault(f.id), `Сбой выключен: ${faultLabel(f)}`).then(props.onChanged)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            className="btn btn-outline"
            disabled={!faults.length || busy === 'clear'}
            onClick={() => void run('clear', api.clearFaults, 'Все сбои выключены').then(props.onChanged)}
          >
            Выключить сбои
          </button>
        </div>

        <div className="fault-switches">
          <Switch
            on={ttl === SILENCE_MS}
            label="Молчание 20 секунд"
            hint={ttl === null ? 'срок карточки неизвестен' : `срок карточки: ${formatTtl(ttl)}`}
            busy={!props.admin || busy === 'ttl'}
            onToggle={() =>
              void run('ttl', () => api.setTtl(ttl === SILENCE_MS ? DEFAULT_TTL_MS : SILENCE_MS), (r) => `Срок карточки: ${formatTtl(r.confirmTtlMs)}`).then(props.onChanged)
            }
          />
          <Switch
            on={llm === 'disabled'}
            label="Выключить модель"
            hint={llm === 'disabled' ? 'сейчас: режим правил' : llm === 'ok' ? 'сейчас: модель работает' : llm === 'down' ? 'сейчас: модель не отвечает' : 'состояние неизвестно'}
            busy={llm === null || busy === 'llm'}
            onToggle={() =>
              void run('llm', () => api.setLlm(llm === 'disabled'), (h) => (h.llm === 'disabled' ? 'Модель выключена: режим правил' : 'Модель включена')).then(props.onChanged)
            }
          />
        </div>

        <button type="button" className="btn btn-danger btn-wide" disabled={busy === 'reset'} onClick={() => setConfirmReset(true)}>
          Сбросить демо
        </button>
      </div>

      {confirmReset ? (
        <Modal
          title="Сбросить демо?"
          onClose={() => setConfirmReset(false)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmReset(false)}>
                Отмена
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy === 'reset'}
                onClick={() =>
                  void run('reset', api.reset, 'Демо сброшено').then((r) => {
                    setConfirmReset(false);
                    if (r) props.onReset();
                  })
                }
              >
                {busy === 'reset' ? 'Сбрасываю…' : 'Сбросить'}
              </button>
            </>
          }
        >
          Банк вернётся к исходным данным, сбои выключатся, открытые карточки закроются, журнал уйдёт в архив и начнётся заново.
        </Modal>
      ) : null}
    </Panel>
  );
}
