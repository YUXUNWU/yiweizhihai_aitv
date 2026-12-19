import type { D1Database } from '@cloudflare/workers-types';

export interface ScriptRow {
  id: string;
  prompt: string;
  code: string;
  model: string;
  source: string;
  neurons: number;
  created_at: number;
  play_count: number;
}

export async function saveScript(db: D1Database, row: {
  id: string; prompt: string; code: string; model: string; source: string; neurons: number;
}): Promise<void> {
  await db.prepare(
    'INSERT INTO scripts (id, prompt, dsl_json, model, source, neurons, created_at, play_count) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
  ).bind(row.id, row.prompt, row.code, row.model, row.source, row.neurons, Date.now()).run();
}

export async function getScript(db: D1Database, id: string): Promise<ScriptRow | null> {
  return db.prepare(
    'SELECT id, prompt, dsl_json AS code, model, source, neurons, created_at, play_count FROM scripts WHERE id = ?'
  ).bind(id).first<ScriptRow>();
}

export async function listScripts(db: D1Database, limit = 20): Promise<ScriptRow[]> {
  const { results } = await db.prepare(
    'SELECT id, prompt, model, source, created_at, play_count FROM scripts ORDER BY created_at DESC LIMIT ?'
  ).bind(Math.min(50, Math.max(1, limit))).all<Omit<ScriptRow, 'code' | 'neurons'>>();
  return results as ScriptRow[];
}

export async function incPlay(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE scripts SET play_count = play_count + 1 WHERE id = ?').bind(id).run();
}
