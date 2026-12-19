import { INSPIRATIONS } from '../shared/mock.ts';
import { generateDSL, MODEL } from './ai.ts';
import { getScript, getVideo, incPlay, listScripts, listVideos, saveScript, saveVideo } from './db.ts';
import type { Env } from './env.ts';

const MAX_VIDEO_BYTES = 20 * 1024 * 1024; // 免费层友好上限，防滥用
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-script-id, x-duration-ms, x-mock-ai',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

function err(message: string, status = 400): Response {
  return json({ ok: false, error: message }, status);
}

function newId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, service: 'anim-studio', model: MODEL, mock: env.MOCK_AI === '1', ts: Date.now() });
  }

  if (path === '/api/inspirations' && method === 'GET') {
    return json({ ok: true, items: INSPIRATIONS });
  }

  // 生成动画 DSL
  if (path === '/api/generate' && method === 'POST') {
    let body: { prompt?: string; mock?: boolean } = {};
    try { body = await request.json() as typeof body; } catch { return err('请求体必须是 JSON'); }
    const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 400) : '';
    const forceMock = env.MOCK_AI === '1' || body.mock === true || request.headers.get('x-mock-ai') === '1';
    const gen = await generateDSL(prompt, { ai: env.AI, forceMock });
    const id = newId();
    await saveScript(env.DB, {
      id, prompt, dsl: gen.dsl, model: gen.model, source: gen.source, neurons: gen.neurons,
    });
    return json({ ok: true, id, dsl: gen.dsl, source: gen.source, model: gen.model, neurons: gen.neurons, note: gen.note });
  }

  // 读取单条作品（深链 ?s=<id> 用）
  const scriptMatch = path.match(/^\/api\/script\/([a-z0-9]{6,24})$/i);
  if (scriptMatch && method === 'GET') {
    const row = await getScript(env.DB, scriptMatch[1]);
    if (!row) return err('作品不存在', 404);
    await incPlay(env.DB, row.id);
    return json({
      ok: true,
      id: row.id, prompt: row.prompt, model: row.model, source: row.source,
      created_at: row.created_at, play_count: row.play_count + 1,
      dsl: JSON.parse(row.dsl_json),
    });
  }

  // 画廊：最近脚本 + 最近成片
  if (path === '/api/gallery' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') ?? 20);
    const [scripts, videos] = await Promise.all([listScripts(env.DB, limit), listVideos(env.DB, limit)]);
    return json({ ok: true, scripts, videos: videos.map((v) => ({ ...v, url: `/api/video/${v.id}` })) });
  }

  // 上传浏览器录制的 WebM 成片到 R2
  if (path === '/api/export' && method === 'POST') {
    const scriptId = request.headers.get('x-script-id') ?? '';
    const durationMs = Math.min(20000, Math.max(0, Number(request.headers.get('x-duration-ms') ?? 0)));
    if (!/^[a-z0-9]{6,24}$/i.test(scriptId)) return err('缺少合法的 x-script-id');
    const script = await getScript(env.DB, scriptId);
    if (!script) return err('对应作品不存在', 404);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return err('视频数据为空');
    if (buf.byteLength > MAX_VIDEO_BYTES) return err('视频超过 20MB 上限', 413);
    const id = newId();
    const key = `videos/${id}.webm`;
    await env.VIDEOS.put(key, buf, { httpMetadata: { contentType: 'video/webm' } });
    await saveVideo(env.DB, { id, script_id: scriptId, r2_key: key, size: buf.byteLength, duration_ms: durationMs });
    return json({ ok: true, id, url: `/api/video/${id}`, size: buf.byteLength });
  }

  // 成片元信息
  const metaMatch = path.match(/^\/api\/video\/([a-z0-9]{6,24})\/meta$/i);
  if (metaMatch && method === 'GET') {
    const row = await getVideo(env.DB, metaMatch[1]);
    if (!row) return err('成片不存在', 404);
    return json({ ok: true, ...row, url: `/api/video/${row.id}` });
  }

  // 成片流（R2 直出）
  const videoMatch = path.match(/^\/api\/video\/([a-z0-9]{6,24})$/i);
  if (videoMatch && method === 'GET') {
    const row = await getVideo(env.DB, videoMatch[1]);
    if (!row) return err('成片不存在', 404);
    const obj = await env.VIDEOS.get(row.r2_key);
    if (!obj) return err('对象已丢失', 404);
    return new Response(obj.body as ReadableStream, {
      headers: {
        'content-type': 'video/webm',
        'content-length': String(obj.size),
        'cache-control': 'public, max-age=86400',
        ...CORS,
      },
    });
  }

  return err('接口不存在', 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, url);
      // 静态资源由 Cloudflare 边缘直返（assets binding），SPA fallback 交给 not_found_handling
      return env.ASSETS.fetch(request);
    } catch (e) {
      return err(e instanceof Error ? e.message : '服务器内部错误', 500);
    }
  },
};
