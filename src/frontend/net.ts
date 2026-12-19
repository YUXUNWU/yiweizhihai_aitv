import type { AnimDSL } from '../shared/dsl.ts';

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data as { ok?: boolean }).ok === false) {
    throw new Error((data as { error?: string }).error ?? `请求失败 ${res.status}`);
  }
  return data as T;
}

export interface GenResp {
  ok: true; id: string; dsl: AnimDSL; source: string; model: string; neurons: number; note: string;
}

export interface ScriptResp {
  ok: true; id: string; prompt: string; model: string; source: string;
  created_at: number; play_count: number; dsl: AnimDSL;
}

export interface GalleryResp {
  ok: true;
  scripts: { id: string; prompt: string; model: string; source: string; created_at: number; play_count: number }[];
  videos: { id: string; script_id: string; size: number; duration_ms: number; created_at: number; url: string }[];
}

export const health = () => api<{ ok: boolean; service: string; model: string; mock: boolean }>('/api/health');
export const inspirations = () => api<{ ok: true; items: string[] }>('/api/inspirations');
export const generate = (prompt: string, mock = false) => api<GenResp>('/api/generate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt, mock }),
});
export const getScript = (id: string) => api<ScriptResp>(`/api/script/${encodeURIComponent(id)}`);
export const gallery = (limit = 20) => api<GalleryResp>(`/api/gallery?limit=${limit}`);

export async function uploadVideo(blob: Blob, scriptId: string, durationMs: number): Promise<{ id: string; url: string; size: number }> {
  const res = await fetch('/api/export', {
    method: 'POST',
    headers: { 'content-type': 'video/webm', 'x-script-id': scriptId, 'x-duration-ms': String(durationMs) },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `上传失败 ${res.status}`);
  return data as { id: string; url: string; size: number };
}
