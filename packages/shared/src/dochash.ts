/**
 * Нормализация и хэш документа — буквально по tz/09-safety.md, раздел 2. Одна реализация
 * для клиента, шлюза и банка (INV-3, PT-2).
 *
 *   поля = 14 реквизитов, которые задаёт агент + COMMON_COLUMNS_CUSTOMER_UNP
 *   значение: Unicode NFC; удалить символы категорий Cc, Cf; U+00A0 → пробел; обрезать края; схлопнуть пробелы
 *   строка = "v2\n" + clientId + "\n" + createKey + "\n" + по полям, отсортированным по enumName: enumName "=" значение "\n"
 *   docHash = SHA-256(UTF-8(строка)), 64 hex
 *   отпечаток = первые 8 знаков docHash заглавными, группами по 4
 *   подпись = Ed25519(закрытый ключ, байты docHash), Base64
 */
import nacl from 'tweetnacl';
import { fromBase64, fromHex, sha256, sha256Hex, toBase64, toHex } from './bytes';
import { formatFingerprint } from './format';

/** 15 изменяемых реквизитов документа (tz/06-api.md, 2.5, B6). */
export const EDITABLE_FIELDS = [
  'PAYMENT_TYPE',
  'PAYMENT_URGENCY',
  'CHARGES_TYPE',
  'COMMON_COLUMNS_DOC_DATE',
  'COMMON_COLUMNS_DOC_NUMBER',
  'COMMON_COLUMNS_CUSTOMER_ACCOUNT',
  'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE',
  'COMMON_COLUMNS_AMOUNT',
  'PAYMENT_PURPOSE',
  'COMMON_COLUMNS_CONTRAGENT',
  'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER',
  'COMMON_COLUMNS_CONTRAGENT_ACCOUNT',
  'CONTRAGENT_BANK_NAME',
  'COMMON_COLUMNS_CONTRAGENT_BANK_BIC',
  'COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE',
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

/** Только чтение: попытка изменить в PATCH → 400. */
export const READONLY_FIELDS = [
  'COMMON_COLUMNS_CUSTOMER_UNP',
  'COMMON_COLUMNS_DATE_RECEIVED',
  'COMMON_COLUMNS_DATE_EXECUTION',
  'COMMON_COLUMNS_DOC_REFERENCE',
] as const;

/** 14 реквизитов, которые передаёт агент: все изменяемые, кроме номера документа (его назначает банк). */
export const AGENT_FIELDS = EDITABLE_FIELDS.filter((f) => f !== 'COMMON_COLUMNS_DOC_NUMBER') as Exclude<
  EditableField,
  'COMMON_COLUMNS_DOC_NUMBER'
>[];
export type AgentField = (typeof AGENT_FIELDS)[number];

/** Поля, входящие в хэш: 14 реквизитов агента + УНП плательщика. */
export const HASH_FIELDS = [...AGENT_FIELDS, 'COMMON_COLUMNS_CUSTOMER_UNP'] as const;
export type HashField = (typeof HASH_FIELDS)[number];

export interface EnumValue {
  enumName: string;
  value: string;
}

/**
 * Категории Cc и Cf перечислены явно (а не через \p{Cc}), чтобы результат не зависел от движка регулярных
 * выражений (Hermes, V8). Cf — по Unicode 15.
 */
const CC_CF_RE = new RegExp(
  '[' +
    '\\u0000-\\u001F\\u007F-\\u009F' + // Cc
    '\\u00AD\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890\\u0891\\u08E2\\u180E' +
    '\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF\\uFFF9-\\uFFFB' +
    ']|\\uD804[\\uDCBD\\uDCCD]|\\uD80D[\\uDC30-\\uDC3F]|\\uD82F[\\uDCA0-\\uDCA3]|\\uD834[\\uDD73-\\uDD7A]|\\uDB40[\\uDC01\\uDC20-\\uDC7F]',
  'g',
);

const CC_CF_TEST = new RegExp(CC_CF_RE.source);

/** Есть ли в строке невидимые символы и символы смены направления текста (Cc, Cf) — их нельзя показывать на подпись. */
export function hasHiddenChars(v: string): boolean {
  return CC_CF_TEST.test(v);
}

export function normalizeValue(v: string): string {
  return v
    .normalize('NFC')
    .replace(CC_CF_RE, '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/ {2,}/g, ' ');
}

/** Канонная строка документа (до хэширования). */
export function canonicalDocString(clientId: string | number, createKey: string, fields: EnumValue[]): string {
  const byName = new Map<string, string>();
  for (const f of fields) {
    if ((HASH_FIELDS as readonly string[]).includes(f.enumName)) byName.set(f.enumName, f.value ?? '');
  }
  const names = [...HASH_FIELDS].sort();
  let s = `v2\n${String(clientId)}\n${createKey}\n`;
  for (const n of names) s += `${n}=${normalizeValue(byName.get(n) ?? '')}\n`;
  return s;
}

export function computeDocHash(clientId: string | number, createKey: string, fields: EnumValue[]): string {
  return sha256Hex(canonicalDocString(clientId, createKey, fields));
}

export function fingerprintOf(docHash: string): string {
  return formatFingerprint(docHash);
}

// ---------- Ed25519 ----------

/** Подпись байтов docHash (32 байта) закрытым ключом устройства → Base64. Вызывается только из confirmAndSign() клиента. */
export function signDocHash(secretKey: Uint8Array, docHash: string): string {
  return toBase64(nacl.sign.detached(fromHex(docHash), secretKey));
}

export function verifyDocHashSignature(publicKeyB64: string, docHash: string, signatureB64: string): boolean {
  try {
    const pk = fromBase64(publicKeyB64);
    const sig = fromBase64(signatureB64);
    if (pk.length !== 32 || sig.length !== 64 || !/^[0-9a-f]{64}$/.test(docHash)) return false;
    return nacl.sign.detached.verify(fromHex(docHash), sig, pk);
  } catch {
    return false;
  }
}

/** certificateSerial — 16 hex-знаков: первые 8 байт SHA-256 открытого ключа (tz/09-safety.md, раздел 2). */
export function certificateSerialOf(publicKeyB64: string): string {
  return toHex(sha256(fromBase64(publicKeyB64))).slice(0, 16).toUpperCase();
}
