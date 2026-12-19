import type { D1Database } from '@cloudflare/workers-types';
import type { AnimDSL } from '../shared/dsl.ts';

export interface ScriptRow {
  id: string;
  prompt: string;
  dsl_json: string;
  model: string;
  source: string;
  neurons: number;
  created_at: number;
  play_count: number;
}

export interface VideoRow {
  id: string;
  script_id: string;
  r2_key: string;
  size: number;
  duration_ms: number;
  created_at: number;
}

export async function saveScript(db: D1Database, row: {
  id: string; prompt: string; dsl: AnimDSL; model: string; source: string; neurons: number;
}): Promise<void> {
  await db.prepare(
    'INSERT INTO scripts (id, prompt, dsl_json, model, source, neurons, created_at, play_count) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
  ).bind(row.id, row.prompt, JSON.stringify(row.dsl), row.model, row.source, row.neurons, Date.now()).run();
}

export async function getScript(db: D1Database, id: string): Promise<ScriptRow | null> {
  return db.prepare('SELECT * FROM scripts WHERE id = ?').bind(id).first<ScriptRow>();
}

export async function listScripts(db: D1Database, limit = 20): Promise<ScriptRow[]> {
  const { results } = await db.prepare(
    'SELECT id, prompt, model, source, created_at, play_count FROM scripts ORDER BY created_at DESC LIMIT ?'
  ).bind(Math.min(50, Math.max(1, limit))).all<Omit<ScriptRow, 'dsl_json' | 'neurons'>>();
  return results as ScriptRow[];
}

export async function incPlay(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE scripts SET play_count = play_count + 1 WHERE id = ?').bind(id).run();
}

export async function saveVideo(db: D1Database, row: {
  id: string; script_id: string; r2_key: string; size: number; duration_ms: number;
}): Promise<void> {
  await db.prepare(
    'INSERT INTO videos (id, script_id, r2_key, size, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(row.id, row.script_id, row.r2_key, row.size, row.duration_ms, Date.now()).run();
}

export async function getVideo(db: D1Database, id: string): Promise<VideoRow | null> {
  return db.prepare('SELECT * FROM videos WHERE id = ?').bind(id).first<VideoRow>();
}

export async function listVideos(db: D1Database, limit = 20): Promise<VideoRow[]> {
  const { results } = await db.prepare(
    'SELECT * FROM videos ORDER BY created_at DESC LIMIT ?'
  ).bind(Math.min(50, Math.max(1, limit))).all<VideoRow>();
  return results;
}
