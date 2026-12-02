import { formatInt, formatSeconds, plural } from '../lib/format';
import type { AdminState, Health } from '../lib/types';
import { Panel } from '../ui/ui';

const STATUS: Record<string, { text: string; tone: string }> = {
  ok: { text: 'работает', tone: 'mint' },
  disabled: { text: 'выключена — режим правил', tone: 'amber' },
  down: { text: 'не отвечает — режим правил', tone: 'coral' },
};

/**
 * Блок «Модель» (tz/04, раздел 4; tz/11, раздел 6). Результаты замера — только из var/bench после замера;
 * эндпоинта для них у шлюза пока нет, поэтому заглушек с числами нет: «Замер ещё не проведён».
 */
export function Model(props: { admin: AdminState | null; health: Health | null }) {
  const m = props.admin?.model ?? null;
  const status = m?.status ?? props.health?.llm ?? null;
  const st = status ? STATUS[status] : null;
  const id = m?.id ?? props.health?.llmModel ?? null;
  return (
    <Panel id="model" title="Модель" className="model">
      <dl className="kv model-kv">
        <dt>Идентификатор</dt>
        <dd className="mono">{id ?? 'по умолчанию сервера модели'}</dd>
        <dt>Состояние</dt>
        <dd>{st ? <span className={`tone-text ${st.tone}`}>{st.text}</span> : '—'}</dd>
        <dt>Разбор фразы, вживую</dt>
        <dd>
          {m && m.samples > 0 && m.p50 !== null && m.p95 !== null ? (
            <>
              p50 <b>{formatSeconds(m.p50)}</b> · p95 <b>{formatSeconds(m.p95)}</b>{' '}
              <span className="muted">
                · по {formatInt(m.samples)} {plural(m.samples, 'разбору', 'разборам', 'разборам')}
              </span>
            </>
          ) : (
            <span className="muted">разборов моделью ещё не было</span>
          )}
        </dd>
        <dt>Замер на наборах фраз</dt>
        <dd className="muted">Замер ещё не проведён</dd>
        <dt>Случайные диалоги без записи до подтверждения</dt>
        <dd className="muted">Замер ещё не проведён</dd>
      </dl>
    </Panel>
  );
}
