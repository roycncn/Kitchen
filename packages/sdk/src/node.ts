/** Node-only persistence and LLM adapters. Never import this entrypoint into browser bundles. */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Run, Json } from './model.js';
import type { Reservation, RunStore } from './store.js';
export { HttpStructuredModel } from './provider.js';
export class SqliteStore implements RunStore {
  private db: DatabaseSync;
  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, body TEXT NOT NULL, created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY, state TEXT NOT NULL, body TEXT);',
    );
  }
  async saveRun(run: Run) {
    this.db
      .prepare('INSERT INTO runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
      .run(run.id, JSON.stringify(run), run.startedAt);
  }
  async getRun(id: string): Promise<Run | undefined> {
    const r = this.db.prepare('SELECT body FROM runs WHERE id=?').get(id);
    return r ? JSON.parse(String(r.body)) : undefined;
  }
  async listRuns(limit = 50): Promise<Run[]> {
    return this.db
      .prepare('SELECT body FROM runs ORDER BY created DESC LIMIT ?')
      .all(Math.min(100, Math.max(1, limit)))
      .map((r) => JSON.parse(String(r.body)));
  }
  async reserve(key: string): Promise<Reservation> {
    const inserted = this.db
      .prepare("INSERT OR IGNORE INTO receipts(key,state) VALUES(?,'pending')")
      .run(key);
    if (inserted.changes) return { state: 'new' };
    const row = this.db.prepare('SELECT state,body FROM receipts WHERE key=?').get(key)!;
    return row.state === 'done'
      ? { state: 'done', value: JSON.parse(String(row.body)) }
      : { state: 'pending' };
  }
  async complete(key: string, value: Json) {
    this.db
      .prepare("UPDATE receipts SET state='done',body=? WHERE key=?")
      .run(JSON.stringify(value), key);
  }
  close() {
    this.db.close();
  }
}
export { jevDecision, jevArgs } from './jev.js';
