import { fromHex, sha1, toHex, utf8Encode } from './bytes';

/** Пространство имён проекта для UUID v5 (константа, выбрана один раз). */
export const APP_NAMESPACE = '6f1c2a7e-3b9d-5e41-8a26-0c4d7e9b1f35';

function uuidToBytes(u: string): Uint8Array {
  return fromHex(u.replace(/-/g, ''));
}

function bytesToUuid(b: Uint8Array): string {
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** UUID v5 (RFC 9562): SHA-1(namespace ‖ name). */
export function uuidv5(name: string, namespace: string): string {
  const ns = uuidToBytes(namespace);
  const nm = utf8Encode(name);
  const buf = new Uint8Array(ns.length + nm.length);
  buf.set(ns);
  buf.set(nm, ns.length);
  const h = sha1(buf).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  return bytesToUuid(h);
}

/**
 * Ключ идемпотентности по ТЗ: `uuidv5(draftId, "create")`, `uuidv5(cardId, "sign")` (tz/09-safety.md, раздел 2–3).
 * Второй аргумент ТЗ — не UUID, поэтому пространство имён выводится из него детерминированно:
 * ns = uuidv5(purpose, APP_NAMESPACE).
 */
export function idempotencyKey(id: string, purpose: 'create' | 'sign'): string {
  return uuidv5(id, uuidv5(purpose, APP_NAMESPACE));
}

export const createKeyFor = (draftId: string) => idempotencyKey(draftId, 'create');
export const signKeyFor = (cardId: string) => idempotencyKey(cardId, 'sign');

export function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
