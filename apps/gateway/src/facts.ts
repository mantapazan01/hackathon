/**
 * FactStore — факты хода (tz/08-agent-core.md, 3.1). Любое число, дата, счёт и название в ответе — факт отсюда.
 * Отображаемое значение формирует только packages/shared/src/format.ts.
 */
import type { Label } from '@app/shared';
import type { CallInfo } from './bank/http';

export type FactKind = 'money' | 'date' | 'datetime' | 'account' | 'text' | 'count' | 'days' | 'doc_ref' | 'rate';

export type FactSource =
  | { type: 'api'; callId: string; endpoint: string; requestId: string; jsonPath: string; receivedAt: string }
  | { type: 'calc'; formula: string; inputs: string[] }
  | { type: 'user'; messageId: string }
  | { type: 'config'; key: string };

export interface Fact {
  id: string;
  kind: FactKind;
  value: string | number;
  display: string;
  label: Label;
  title: string;
  source: FactSource;
}

export class MissingFactError extends Error {}

export class FactStore {
  private facts = new Map<string, Fact>();
  private n = 0;

  add(f: Omit<Fact, 'id'>): Fact {
    const id = `f${++this.n}`;
    const fact = { ...f, id };
    this.facts.set(id, fact);
    return fact;
  }

  api(call: CallInfo, jsonPath: string, kind: FactKind, value: string | number, display: string, title: string, label: Label = 'fact'): Fact {
    return this.add({
      kind,
      value,
      display,
      title,
      label,
      source: { type: 'api', callId: call.callId, endpoint: `${call.method} ${call.path}`, requestId: call.requestId, jsonPath, receivedAt: call.receivedAt },
    });
  }

  calc(formula: string, inputs: Fact[], kind: FactKind, value: string | number, display: string, title: string, label: Label = 'fact'): Fact {
    return this.add({ kind, value, display, title, label, source: { type: 'calc', formula, inputs: inputs.map((i) => i.id) } });
  }

  user(messageId: string, kind: FactKind, value: string | number, display: string, title: string): Fact {
    return this.add({ kind, value, display, title, label: 'fact', source: { type: 'user', messageId } });
  }

  config(key: string, kind: FactKind, value: string | number, display: string, title: string, label: Label = 'fact'): Fact {
    return this.add({ kind, value, display, title, label, source: { type: 'config', key } });
  }

  get(id: string): Fact {
    const f = this.facts.get(id);
    if (!f) throw new MissingFactError(id);
    return f;
  }

  all(): Fact[] {
    return [...this.facts.values()];
  }

  findByDisplay(display: string): Fact | undefined {
    const norm = (s: string) => s.replace(/[\s\u00a0]/g, '').replace(/BYN$/, '');
    return this.all().find((f) => norm(f.display) === norm(display));
  }
}

/** Ссылка на факт для слота шаблона. */
export function ref(f: Fact, label?: Label) {
  return { factId: f.id, display: f.display, label: label ?? undefined };
}
