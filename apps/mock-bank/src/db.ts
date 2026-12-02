/**
 * Хранилище mock-банка (tz/07-data.md, раздел 5). При старте и сбросе база пересоздаётся из data/bank-{DATASET}/.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatasetSchema, type Dataset, wireToKopecks, docField, bankDateToIso } from '@app/shared';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE clients(id INTEGER PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE accounts(client_id INTEGER NOT NULL, account TEXT NOT NULL, balance_kopecks INTEGER NOT NULL, PRIMARY KEY(client_id, account));
CREATE TABLE counterparties(rowid INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL, counterparty_id TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE documents(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL, doc_date TEXT NOT NULL, status_id INTEGER NOT NULL,
  json TEXT NOT NULL, created_by_agent INTEGER NOT NULL DEFAULT 0, create_key TEXT, accepted_at TEXT);
CREATE TABLE idempotency(key TEXT NOT NULL, endpoint TEXT NOT NULL, body_digest TEXT NOT NULL, response_json TEXT NOT NULL, status INTEGER NOT NULL, PRIMARY KEY(key, endpoint));
CREATE TABLE signing_keys(serial TEXT NOT NULL, client_id INTEGER NOT NULL, public_key TEXT NOT NULL, device_label TEXT NOT NULL, registered_at TEXT NOT NULL, PRIMARY KEY(serial, client_id));
CREATE TABLE enroll(id INTEGER PRIMARY KEY CHECK (id = 1), open_until TEXT);
CREATE TABLE requests(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, method TEXT NOT NULL, path TEXT NOT NULL, status INTEGER NOT NULL, request_id TEXT, client_id INTEGER, latency_ms INTEGER);
CREATE TABLE faults(id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, mode TEXT NOT NULL, remaining INTEGER NOT NULL, payload TEXT);
CREATE TABLE bank_events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, type TEXT NOT NULL, client_id INTEGER, payload TEXT NOT NULL);
CREATE INDEX documents_client ON documents(client_id, doc_date);
`;

export function datasetDir(root: string, dataset: string): string {
  return resolve(root, 'data', `bank-${dataset}`);
}

export function readDataset(dir: string): Dataset {
  const read = (n: string) => JSON.parse(readFileSync(resolve(dir, n), 'utf8'));
  return DatasetSchema.parse({
    clients: read('clients.json'),
    balances: read('balances.json'),
    counterparties: read('counterparties.json'),
    client_counterparties: read('client_counterparties.json'),
    documents: read('documents.json'),
  });
}

export function openDb(file: string | ':memory:'): DB {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(file + suffix)) rmSync(file + suffix);
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}

/** Залить набор данных в пустую базу. Данные организаторов не чиним (ADR-8): что есть, то и отдаём. */
export function loadDataset(db: DB, ds: Dataset): void {
  const tx = db.transaction(() => {
    const insClient = db.prepare('INSERT INTO clients(id, json) VALUES (?, ?)');
    for (const c of ds.clients) insClient.run(c.id, JSON.stringify(c));

    const insAcc = db.prepare('INSERT OR REPLACE INTO accounts(client_id, account, balance_kopecks) VALUES (?, ?, ?)');
    for (const b of ds.balances) insAcc.run(b.clientId, b.account, Math.round(b.balance * 100));

    // Справочник клиента — по таблице связей; повторы counterparty_id отдаются все; связи на отсутствующие записи пропускаются.
    const insCp = db.prepare('INSERT INTO counterparties(client_id, counterparty_id, json) VALUES (?, ?, ?)');
    for (const link of ds.client_counterparties) {
      const recs = ds.counterparties.filter((c) => c.counterparty_id === link.counterparty_id);
      for (const r of recs) {
        insCp.run(
          link.client_id,
          r.counterparty_id,
          JSON.stringify({
            counterpartyId: r.counterparty_id,
            name: r.name,
            unp: r.unp,
            account: r.account,
            bankName: r.bank_name,
            bic: r.bic,
            countryCode: r.country_code,
          }),
        );
      }
    }

    const insDoc = db.prepare(
      'INSERT INTO documents(id, client_id, doc_date, status_id, json, created_by_agent, create_key, accepted_at) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL)',
    );
    for (const group of ds.documents) {
      for (const d of group.documents) {
        const iso = bankDateToIso(docField(d, 'COMMON_COLUMNS_DOC_DATE')) ?? '1970-01-01';
        insDoc.run(d.id, group.clientId, iso, d.status.id, JSON.stringify(d));
      }
    }
    db.prepare('INSERT INTO enroll(id, open_until) VALUES (1, NULL)').run();
  });
  tx();
}

export function datasetCounters(ds: Dataset) {
  return {
    clients: ds.clients.length,
    balances: ds.balances.length,
    counterparties: ds.counterparties.length,
    links: ds.client_counterparties.length,
    documents: ds.documents.reduce((a, g) => a + g.documents.length, 0),
  };
}

export { wireToKopecks };
