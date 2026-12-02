/** Ответы шлюза, которые читает пульт (tz/06-api.md, разделы 4–5; tz/10-audit-log.md). */

export type LlmStatus = 'ok' | 'down' | 'disabled';

export interface Health {
  gateway: 'ok';
  bank: 'ok' | 'down';
  llm: LlmStatus;
  llmModel: string | null;
  dataset: string;
  calcDate: string;
}

export interface GatewayConfig {
  bankDirectUrl: string;
  calcDate: string;
  dataset: string;
  publicHost: string;
}

export interface AdminState {
  health: Health;
  confirmTtlMs: number;
  sessions: Array<{ id: string; client_id: string; created_at: string }>;
  model: { id: string | null; status: LlmStatus; p50: number | null; p95: number | null; samples: number };
  publicHost: string;
}

export interface BankRequest {
  id: number;
  ts: string;
  method: string;
  path: string;
  status: number;
  requestId: string | null;
  clientId: number | null;
  latencyMs: number | null;
}

export type FaultTarget =
  | 'clients'
  | 'counterparties'
  | 'balance'
  | 'documents.list'
  | 'documents.create'
  | 'documents.patch'
  | 'documents.sign'
  | '*';
export type FaultMode = 'http500' | 'http502' | 'http504' | 'timeout' | 'empty' | 'slow' | 'reject';

export interface Fault {
  id: number;
  target: FaultTarget;
  mode: FaultMode;
  remaining: number;
  payload: { reason?: string; ms?: number } | null;
}

export interface BankState {
  calcDate: string;
  dataset: string;
  execDelayMs: number;
  enroll: { open: boolean; until: string | null };
  faults: Fault[];
  counters: { clients: number; documents: number; documentsByAgent: number; requests: number; writes: number; keys: number };
}

export type Actor = 'user' | 'agent' | 'bank' | 'device' | 'system' | 'jury';

export interface AuditEntry {
  seq: number;
  ts: string;
  calcDate: string;
  sessionId: string;
  turnId: string | null;
  actor: Actor;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export type VerifyResult = { ok: true; count: number } | { ok: false; brokenAtSeq: number; expected: string; actual: string };

export interface ConsentResult {
  ok: boolean;
  certificateSerial: string;
  deviceLabel: string | null;
  docHash: string;
  seq: number;
}

export interface DeviceKey {
  clientId: string;
  certificateSerial: string;
  publicKey: string;
  deviceLabel: string;
  registeredAt: string;
}
