import { api } from '../lib/api';
import { formatCountdown, formatInt, plural, timeOf } from '../lib/format';
import { useNow, usePoll } from '../lib/hooks';
import type { BankState } from '../lib/types';
import { Panel, Switch, useAction } from '../ui/ui';

const ENROLL_SEC = 600;

/** Блок «Ключи устройств» (tz/04, раздел 4; tz/14, ранбук п. 5–6): окно привязки и список ключей. */
export function Keys(props: { bank: BankState | null; onChanged: () => void }) {
  const { busy, run } = useAction();
  const keys = usePoll(api.keys, 4000);
  const now = useNow(1000);
  const enroll = props.bank?.enroll ?? null;
  const left = enroll?.open && enroll.until ? Date.parse(enroll.until) - now : 0;
  const open = !!enroll?.open && left > 0;
  const list = [...(keys.data ?? [])].sort((a, b) => b.registeredAt.localeCompare(a.registeredAt));

  return (
    <Panel
      id="keys"
      title="Ключи устройств"
      className="keys"
      aside={<span className="badge">{list.length ? `${formatInt(list.length)} ${plural(list.length, 'ключ', 'ключа', 'ключей')}` : 'ключей нет'}</span>}
    >
      <Switch
        on={open}
        label={open ? 'Окно привязки открыто' : 'Окно привязки закрыто'}
        hint={open && enroll?.until ? `до ${timeOf(enroll.until)} · осталось ${formatCountdown(left)}` : `открыть на ${ENROLL_SEC / 60} минут`}
        busy={!enroll || busy === 'enroll'}
        onToggle={() =>
          void run('enroll', () => api.setEnroll(!open, ENROLL_SEC), (r) => (r.open ? 'Окно привязки открыто на 10 минут' : 'Окно привязки закрыто')).then(props.onChanged)
        }
      />
      {list.length ? (
        <ul className="key-list scroll">
          {list.map((k) => (
            <li key={`${k.clientId}:${k.certificateSerial}`} className="key-row">
              <span className="mono key-serial">{k.certificateSerial}</span>
              <span className="key-label">{k.deviceLabel}</span>
              <span className="key-meta">
                клиент {k.clientId} · {timeOf(k.registeredAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty small">{keys.error ? `Не удалось получить ключи: ${keys.error}` : 'Ни одно устройство ещё не привязало ключ. Откройте окно привязки и войдите в веб-клиент.'}</div>
      )}
    </Panel>
  );
}
