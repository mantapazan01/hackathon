/**
 * Ключ подписи устройства — Ed25519 (tweetnacl), только на клиенте (tz/20 правило 6, INV-9).
 * Телефон — expo-secure-store; веб — localStorage с пометкой «демо». Шлюз ключ не видит.
 * Открытый ключ регистрируется НАПРЯМУЮ в банке, только в окне привязки.
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import nacl from 'tweetnacl';
import { fromBase64, toBase64 } from '@app/shared';

nacl.setPRNG((x: Uint8Array, n: number) => {
  const b = Crypto.getRandomBytes(n);
  for (let i = 0; i < n; i++) x[i] = b[i];
});

export interface DeviceKey {
  clientId: string;
  publicKey: string;
  secretKey: Uint8Array;
  serial: string | null;
  deviceLabel: string;
  registeredAt: string | null;
}

interface Stored {
  publicKey: string;
  secretKey: string;
  serial: string | null;
  deviceLabel: string;
  registeredAt: string | null;
}

const keyName = (clientId: string) => `signing-key-${clientId}`;

async function read(name: string): Promise<string | null> {
  if (Platform.OS === 'web') return typeof localStorage === 'undefined' ? null : localStorage.getItem(`demo:${name}`);
  return SecureStore.getItemAsync(name);
}
async function write(name: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    // Демо: в веб-клиенте ключ лежит в localStorage — это прототип, не защищённое хранилище
    localStorage.setItem(`demo:${name}`, value);
    return;
  }
  await SecureStore.setItemAsync(name, value);
}

export function deviceLabel(): string {
  if (Platform.OS === 'web') return 'Веб-клиент (демо)';
  return Platform.OS === 'ios' ? 'iPhone · Expo Go' : 'Android · Expo Go';
}

export async function loadOrCreateKey(clientId: string): Promise<DeviceKey> {
  const raw = await read(keyName(clientId));
  if (raw) {
    const s = JSON.parse(raw) as Stored;
    return { clientId, publicKey: s.publicKey, secretKey: fromBase64(s.secretKey), serial: s.serial, deviceLabel: s.deviceLabel, registeredAt: s.registeredAt };
  }
  const kp = nacl.sign.keyPair();
  const k: DeviceKey = { clientId, publicKey: toBase64(kp.publicKey), secretKey: kp.secretKey, serial: null, deviceLabel: deviceLabel(), registeredAt: null };
  await save(k);
  return k;
}

export async function save(k: DeviceKey): Promise<void> {
  const s: Stored = { publicKey: k.publicKey, secretKey: toBase64(k.secretKey), serial: k.serial, deviceLabel: k.deviceLabel, registeredAt: k.registeredAt };
  await write(keyName(k.clientId), JSON.stringify(s));
}

export type RegisterResult = { ok: true; key: DeviceKey } | { ok: false; reason: 'enroll_closed' | 'network' | 'error'; message: string };

/** Регистрация открытого ключа напрямую в mock-банке (единственный вызов клиента мимо шлюза, tz/09 раздел 2). */
export async function registerKey(bankDirectUrl: string, k: DeviceKey): Promise<RegisterResult> {
  try {
    const r = await fetch(`${bankDirectUrl}/__demo/clients/${k.clientId}/signing-keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: k.publicKey, deviceLabel: k.deviceLabel }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.status === 403) return { ok: false, reason: 'enroll_closed', message: 'Откройте окно привязки на пульте' };
    if (!r.ok) return { ok: false, reason: 'error', message: body?.message ?? 'Банк не принял ключ' };
    const next = { ...k, serial: body.certificateSerial as string, registeredAt: (body.registeredAt as string) ?? new Date().toISOString() };
    await save(next);
    return { ok: true, key: next };
  } catch {
    return { ok: false, reason: 'network', message: 'Не удалось связаться со стендом' };
  }
}
