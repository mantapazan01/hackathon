/**
 * confirmAndSign() — ЕДИНСТВЕННОЕ место клиента, где вызывается подпись (INV-2; линтер запрещает signDocHash в других файлах).
 * tz/09-safety.md, раздел 3:
 *   1. пересчитать docHash из card.hashFields и card.createKey, сравнить с card.docHash — не совпало → не подписывать
 *   2. если есть предупреждения — все должны быть отмечены
 *   3. signature = Ed25519(secretKey, docHash)
 *   4. POST /v1/sessions/{sid}/confirmations/{cardId}/sign
 * Вызывается только с экрана подписи ПОСЛЕ свайпа и подтверждения устройства (tz/20 O-3, правило 8).
 */
import { signDocHash, verifyCardForSigning, type ConfirmationCard } from '@app/shared';
import type { DeviceKey } from '../keys/keys';
import { api } from '../net/gateway';

export type ConfirmOutcome =
  | { ok: true; docNumber: string | null }
  | { ok: false; reason: 'hash_mismatch' | 'warnings' | 'device' | 'gateway' | 'failed'; message: string; stage?: string; bankState?: string };

export async function confirmAndSign(p: {
  sessionId: string;
  card: ConfirmationCard;
  key: DeviceKey;
  ackWarnings: string[];
  method: 'button' | 'text_yes';
  deviceConfirmed: boolean;
}): Promise<ConfirmOutcome> {
  if (!p.deviceConfirmed) return { ok: false, reason: 'device', message: 'Подтверждение устройства не пройдено' };
  // 1. подписано то, что показано (INV-3): показанные реквизиты = подписываемые, хэш пересчитан на клиенте
  const check = verifyCardForSigning(p.card);
  if (!check.ok) return { ok: false, reason: 'hash_mismatch', message: 'Реквизиты на карточке не совпадают с подписываемым документом. Подпись не поставлена.' };
  const recomputed = p.card.docHash;
  // 2. все предупреждения отмечены
  const missing = p.card.warnings.filter((w) => !p.ackWarnings.includes(w.ruleId));
  if (missing.length) return { ok: false, reason: 'warnings', message: 'Сначала ответьте на вопросы перед подписью' };
  if (!p.key.serial) return { ok: false, reason: 'device', message: 'Ключ устройства не зарегистрирован' };
  // 3. подпись байтов хэша ключом устройства
  const signature = signDocHash(p.key.secretKey, recomputed);
  // 4. отправка
  try {
    const r = await api.sign(p.sessionId, p.card.cardId, { docHash: recomputed, signature, certificateSerial: p.key.serial, method: p.method, ackWarnings: p.ackWarnings });
    if (r.outcome === 'signed') return { ok: true, docNumber: r.docNumber ?? null };
    return { ok: false, reason: 'failed', message: 'Банк не принял отправку', stage: r.stage, bankState: r.bankState };
  } catch (e) {
    return { ok: false, reason: 'gateway', message: (e as Error).message };
  }
}
