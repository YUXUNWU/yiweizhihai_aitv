import { INSPIRATIONS } from '../shared/mock.ts';
import { generateAnimation, streamAnimation, MODEL } from './ai.ts';
import { getScript, incPlay, listScripts, saveScript } from './db.ts';
import type { Env } from './env.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-mock-ai',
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

  // 生成动画代码
  if (path === '/api/generate' && method === 'POST') {
    let body: { prompt?: string; mock?: boolean } = {};
    try { body = await request.json() as typeof body; } catch { return err('请求体必须是 JSON'); }
    const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 400) : '';
    const forceMock = env.MOCK_AI === '1' || body.mock === true || request.headers.get('x-mock-ai') === '1';
    const gen = await generateAnimation(prompt, { ai: env.AI, forceMock });
    const id = newId();
    await saveScript(env.DB, {
      id, prompt, code: gen.anim.code, model: gen.model, source: gen.source, neurons: gen.neurons,
    });
    return json({ ok: true, id, anim: gen.anim, source: gen.source, model: gen.model, neurons: gen.neurons, note: gen.note });
  }

  // 流式生成（SSE）：绕开 Cloudflare 代理 100s 首字节超时
  if (path === '/api/generate/stream' && method === 'POST') {
    let body: { prompt?: string; mock?: boolean } = {};
    try { body = await request.json() as typeof body; } catch { return err('请求体必须是 JSON'); }
    const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 400) : '';
    const forceMock = env.MOCK_AI === '1' || body.mock === true || request.headers.get('x-mock-ai') === '1';
    const stream = await streamAnimation(prompt, {
      ai: env.AI, forceMock,
      onDone: async (gen, p) => {
        const id = newId();
        await saveScript(env.DB, {
          id, prompt: p, code: gen.anim.code, model: gen.model, source: gen.source, neurons: gen.neurons,
        });
        return id;
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
        ...CORS,
      },
    });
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
      anim: {
        version: 1,
        title: row.prompt.slice(0, 48),
        duration: 6000,
        fps: 30,
        width: 720,
        height: 720,
        background: { from: '#070b1e', to: '#251a4a', angle: 135 },
        caption: row.prompt.slice(0, 120),
        code: row.code,
      },
    });
  }

  // 画廊：最近脚本
  if (path === '/api/gallery' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') ?? 20);
    const scripts = await listScripts(env.DB, limit);
    return json({ ok: true, scripts });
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
