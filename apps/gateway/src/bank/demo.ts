/**
 * Служебные эндпоинты банка, которые нужны шлюзу: список демо-клиентов, демо-токен, ЧТЕНИЕ ключей устройств.
 * Регистрации ключа здесь нет и быть не может: её делает только клиент, напрямую в банке (INV-9, AT-21 (в)).
 */
import type { DemoClient, SigningKey } from '@app/shared';

export async function demoClients(bankUrl: string): Promise<DemoClient[]> {
  const r = await fetch(`${bankUrl}/__demo/clients`);
  if (!r.ok) throw new Error(`bank ${r.status}`);
  return (await r.json()) as DemoClient[];
}

export async function demoToken(bankUrl: string, clientId: string): Promise<string> {
  const r = await fetch(`${bankUrl}/__demo/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId }),
  });
  if (!r.ok) throw new Error(`bank token ${r.status}`);
  return ((await r.json()) as { token: string }).token;
}

export async function listSigningKeys(bankUrl: string, clientId: string): Promise<SigningKey[]> {
  // единственное разрешённое обращение шлюза к ключам — ЧТЕНИЕ (GET), с таймаутом (аудит №8)
  // eslint-disable-next-line no-restricted-syntax -- INV-9: чтение списка ключей для проверки подписи
  const r = await fetch(`${bankUrl}/__demo/clients/${clientId}/signing-keys`, { method: 'GET', signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`bank keys ${r.status}`);
  return (await r.json()) as SigningKey[];
}

export async function bankHealth(bankUrl: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch(`${bankUrl}/healthz`, { signal: ctrl.signal });
    clearTimeout(t);
    return r.ok;
  } catch {
    return false;
  }
}

export async function bankAdmin<T = unknown>(bankUrl: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; data: T }> {
  // только /__admin банка: никаких «..», закодированных слэшей и обратных слэшей (аудит №1)
  if (/\.\.|%2e|%2f|%5c|\\/i.test(path)) throw new Error('bad admin path');
  const url = new URL(`${bankUrl}/__admin${path}`);
  if (!url.pathname.startsWith('/__admin/')) throw new Error('bad admin path');
  const r = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, data: (text ? JSON.parse(text) : null) as T };
}
