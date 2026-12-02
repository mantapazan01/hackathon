/** Хранилище шлюза var/gateway.db (tz/07-data.md, раздел 5; tz/10-audit-log.md, раздел 1). */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, client_id TEXT NOT NULL, created_at TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
  token TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(session_id TEXT NOT NULL, client_msg_id TEXT NOT NULL, turn_id TEXT NOT NULL, PRIMARY KEY(session_id, client_msg_id));
CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY, session_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, status TEXT,
  intent TEXT, user_text TEXT, kind TEXT);
CREATE TABLE IF NOT EXISTS events(session_id TEXT NOT NULL, id INTEGER NOT NULL, type TEXT NOT NULL, turn_id TEXT, data TEXT NOT NULL, PRIMARY KEY(session_id, id));
CREATE TABLE IF NOT EXISTS facts(turn_id TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(turn_id, id));
CREATE TABLE IF NOT EXISTS drafts(draft_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, create_key TEXT NOT NULL, state TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cards(card_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, draft_id TEXT NOT NULL, doc_hash TEXT NOT NULL, state TEXT NOT NULL,
  expires_at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL,
  calc_date  TEXT NOT NULL,
  session_id TEXT NOT NULL,
  turn_id    TEXT,
  actor      TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_turn ON audit_log(turn_id);
CREATE INDEX IF NOT EXISTS audit_session ON audit_log(session_id);
`;

export function openGatewayDb(file: string | ':memory:', fresh = false): DB {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
    if (fresh) for (const s of ['', '-wal', '-shm']) if (existsSync(file + s)) rmSync(file + s);
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}
