import { openSealed } from './sealed.js';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, json TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS changes(collection TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS customers(uid TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS identities(provider TEXT NOT NULL CHECK(provider IN ('google','whatsapp')), subject TEXT NOT NULL,
  uid TEXT NOT NULL REFERENCES customers(uid) ON DELETE CASCADE, UNIQUE(provider, subject));
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('customer','seller')),
  uid TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS otps(phone_hash TEXT NOT NULL, code_hash TEXT NOT NULL, salt TEXT NOT NULL,
  expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS otps_phone ON otps(phone_hash, created_at);
CREATE TABLE IF NOT EXISTS oauth(state_hash TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, uid TEXT, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY, type TEXT NOT NULL, bytes BLOB NOT NULL);
`;
const SEED_NAMES = ['stock0', 'stock1', 'stock2', 'stock3', 'stock4', 'stock5', 'settings'];

export const DAY = 86_400_000;

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'store.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  db.exec(SCHEMA);

  const statements = new Map();
  const q = (sql) => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  };

  /** Runs a synchronous function in one write transaction. */
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  const purge = () => {
    const now = Date.now();
    q('DELETE FROM sessions WHERE expires_at < ?').run(now);
    q('DELETE FROM oauth WHERE expires_at < ?').run(now);
    // Kept for a day: they also count the daily send limit.
    q('DELETE FROM otps WHERE created_at < ?').run(now - DAY);
  };

  return { q, tx, purge, close: () => db.close() };
}

/** Document store: paths are "<collection>/<id>". */
export function openDocs({ q }) {
  const listeners = [];
  const version = () => q('SELECT coalesce(max(version), 0) AS v FROM changes').get().v;
  const touch = (docPath) => {
    const next = version() + 1;
    q('INSERT INTO changes VALUES(?, ?) ON CONFLICT(collection) DO UPDATE SET version = excluded.version')
      .run(docPath.split('/')[0], next);
    listeners.forEach((listener) => listener());
    return next;
  };
  const entry = (docPath) => {
    const row = q('SELECT json, version FROM docs WHERE path = ?').get(docPath);
    return row ? { data: JSON.parse(row.json), version: row.version } : null;
  };

  return {
    version,
    entry,
    get: (docPath) => entry(docPath)?.data ?? null,
    onWrite: (listener) => listeners.push(listener),
    // "0" is the character after "/", so this range is exactly the collection.
    list: (collection) =>
      q('SELECT path, json, version FROM docs WHERE path > ? AND path < ? ORDER BY path')
        .all(`${collection}/`, `${collection}0`)
        .map((row) => ({ id: row.path.slice(collection.length + 1), data: JSON.parse(row.json), version: row.version })),
    set(docPath, data) {
      q(`INSERT INTO docs VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET
         json = excluded.json, version = excluded.version, updated_at = excluded.updated_at`)
        .run(docPath, JSON.stringify(data), touch(docPath), Date.now());
    },
    delete(docPath) {
      if (q('DELETE FROM docs WHERE path = ?').run(docPath).changes) touch(docPath);
    },
    changedSince: (since) =>
      q('SELECT collection FROM changes WHERE version > ? ORDER BY collection').all(since).map((r) => r.collection),
  };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** First start: imports the stock and settings files while there is no stock yet.
 * With a key they come from the encrypted seed.enc, otherwise from plain JSON in seedDir. */
export function seed(docs, seedDir, seedKey) {
  if (docs.list('private').some((doc) => doc.id.startsWith('stock'))) return;
  const sealed = seedKey && openSealed(path.join(seedDir, '..', 'seed.enc'), seedKey);
  for (const name of SEED_NAMES) {
    const data = sealed ? sealed[name] : readJson(path.join(seedDir, `${name}.json`));
    if (data) docs.set(`private/${name}`, data);
  }
}
