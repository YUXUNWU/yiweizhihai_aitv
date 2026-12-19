import type { AnimCode } from '../shared/dsl.ts';

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data as { ok?: boolean }).ok === false) {
    throw new Error((data as { error?: string }).error ?? `请求失败 ${res.status}`);
  }
  return data as T;
}

export interface GenResp {
  ok: true; id: string; anim: AnimCode; source: string; model: string; neurons: number; note: string; prompt?: string;
}

export interface ScriptResp {
  ok: true; id: string; prompt: string; model: string; source: string;
  created_at: number; play_count: number; anim: AnimCode;
}

export interface GalleryResp {
  ok: true;
  scripts: { id: string; prompt: string; model: string; source: string; created_at: number; play_count: number }[];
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

export interface StreamHandlers {
  onThinking?: (text: string) => void;
  onContent?: (text: string) => void;
}

/** 流式生成：读取 SSE，实时回调思考与代码增量，返回最终结果 */
export async function generateStream(prompt: string, mock: boolean, handlers: StreamHandlers = {}): Promise<GenResp> {
  const res = await fetch('/api/generate/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, mock }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? `请求失败 ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let result: GenResp | null = null;
  let errorMsg = '';

  const dispatch = (block: string) => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    let j: Record<string, unknown>;
    try { j = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    if (event === 'thinking') handlers.onThinking?.(String(j.text ?? ''));
    else if (event === 'content') handlers.onContent?.(String(j.text ?? ''));
    else if (event === 'done') {
      if (j.ok) result = j as unknown as GenResp;
      else errorMsg = String(j.error ?? '生成失败');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx = -1;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      dispatch(block);
    }
  }
  buf += decoder.decode();
  if (buf.trim()) dispatch(buf);

  const final = result as GenResp | null;
  if (!final) throw new Error(errorMsg || '流式响应中断');
  return final;
}
