import type { Json, Run } from './model.js';
export type Reservation = { state: 'new' | 'pending' } | { state: 'done'; value: Json };
export interface RunStore {
  saveRun(run: Run): Promise<void>;
  getRun(id: string): Promise<Run | undefined>;
  listRuns(limit?: number): Promise<Run[]>;
  reserve(key: string): Promise<Reservation>;
  complete(key: string, value: Json): Promise<void>;
}
export class MemoryStore implements RunStore {
  private runs = new Map<string, Run>();
  private receipts = new Map<string, { state: 'pending' } | { state: 'done'; value: Json }>();
  async saveRun(run: Run) {
    this.runs.set(run.id, structuredClone(run));
  }
  async getRun(id: string) {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : undefined;
  }
  async listRuns(limit = 50) {
    return structuredClone([...this.runs.values()].reverse().slice(0, limit));
  }
  async reserve(key: string): Promise<Reservation> {
    const prior = this.receipts.get(key);
    if (prior) return structuredClone(prior);
    this.receipts.set(key, { state: 'pending' });
    return { state: 'new' };
  }
  async complete(key: string, value: Json) {
    this.receipts.set(key, { state: 'done', value: structuredClone(value) });
  }
}
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
      .join(',') +
    '}'
  );
}
export async function digest(value: unknown): Promise<string> {
  const data = new TextEncoder().encode(canonical(value));
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
