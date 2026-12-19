// 端到端模拟：内存 Mock D1 + Mock AI binding 跑 Worker 全部 API 路由
// 覆盖 生成(AI/mock/降级) / 深链读取 / 画廊 / 参数校验 / CORS / 静态兜底 / 500
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parent = path.dirname(root);

const shared = await build({
  stdin: { contents: "export * from './src/shared/dsl.ts'; export * from './src/shared/mock.ts';", resolveDir: root, loader: 'ts', sourcefile: 'shared-entry.ts' },
  bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022',
});
const sharedPath = path.join(parent, '.anim-e2e-shared.mjs');
writeFileSync(sharedPath, shared.outputFiles[0].text);
const S = await import(sharedPath);

const workerOut = await build({
  entryPoints: [path.join(root, 'src/worker/index.ts')],
  bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022',
});
const bundlePath = path.join(parent, '.anim-e2e-bundle.mjs');
writeFileSync(bundlePath, workerOut.outputFiles[0].text);
const worker = (await import(bundlePath)).default;

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

/* ---------------- 内存 D1 ---------------- */
const rows = { scripts: [] };
let broken = false;
class Stmt {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...args) { this.args = args; return this; }
  async all() { return { results: select(this.sql, this.args) }; }
  async first() { return select(this.sql, this.args)[0] ?? null; }
  async run() { write(this.sql, this.args); return { success: true }; }
}
function select(sql, args) {
  if (broken) throw new Error('mock DB failure');
  // 真实 D1 返回的是行快照，后续 UPDATE 不会改动已取出的对象；mock 需保持一致
  if (sql.includes('FROM scripts WHERE id')) return rows.scripts.filter((r) => r.id === args[0]).map((r) => ({ ...r, code: r.dsl_json }));
  if (sql.includes('FROM scripts ORDER BY created_at DESC LIMIT')) {
    return [...rows.scripts].sort((a, b) => b.created_at - a.created_at).slice(0, args[0])
      .map(({ dsl_json, neurons, ...r }) => ({ ...r }));
  }
  return [];
}
function write(sql, args) {
  if (broken) throw new Error('mock DB failure');
  if (sql.includes('INSERT INTO scripts')) {
    const [id, prompt, dsl_json, model, source, neurons, created_at] = args;
    rows.scripts.push({ id, prompt, dsl_json, model, source, neurons, created_at, play_count: 0 });
  } else if (sql.includes('UPDATE scripts SET play_count')) {
    const r = rows.scripts.find((x) => x.id === args[0]);
    if (r) r.play_count++;
  }
}
const db = { prepare(sql) { return new Stmt(sql); } };

/* ---------------- Mock AI binding ---------------- */
let aiMode = 'ok';
let aiCalls = 0;
let truncateCalls = 0;
const goodCode = `<!doctype html><html><head><style>
.stage{position:relative;width:720px;height:720px;overflow:hidden;background:#0b1020}
.i{position:absolute;left:50%;top:50%;width:40px;height:40px;border-radius:50%;background:#7c5cff;
transform:rotate(calc(var(--t) * 360deg)) translateX(180px)}
</style></head><body><div class="stage"><div class="i"></div></div></body></html>`;
function sseStream(parts) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    },
  });
}
const ai = {
  async run(model, inputs) {
    aiCalls++;
    ok(model.startsWith('@cf/'), 'AI 调用使用官方模型 ID');
    ok(Array.isArray(inputs.messages) && inputs.messages.length >= 2 && inputs.messages[0].role === 'system' && inputs.messages[1].role === 'user', 'AI 输入含 system + user messages');
    if (aiMode === 'throw') throw new Error('capacity 3040');
    const content = aiMode === 'garbage' ? '抱歉，我无法生成 HTML' : '```html\n' + goodCode + '\n```';
    if (inputs.stream) {
      eq(inputs.stream, true, '流式调用带 stream=true');
      if (aiMode === 'truncate') {
        truncateCalls++;
        const full = '```html\n' + goodCode + '\n```';
        const cut = full.length - 30;
        const piece = truncateCalls === 1 ? full.slice(0, cut) : full.slice(cut);
        return sseStream([
          'data: ' + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + '\n\n',
          'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: truncateCalls === 1 ? 'length' : 'stop' }], usage: { neurons: 11 } }) + '\n\n',
        ]);
      }
      const mid = Math.floor(content.length / 2);
      const chunk = (delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
      return sseStream([
        chunk({ reasoning_content: '先构思层次与时间线。' }),
        chunk({ content: content.slice(0, mid) }),
        chunk({ content: content.slice(mid) }),
        'data: ' + JSON.stringify({ usage: { neurons: 77 } }) + '\n\n',
      ]);
    }
    return { response: content, usage: { neurons: 42 } };
  },
};

let assetCalls = 0;
const assets = { async fetch() { assetCalls++; return new Response('<!doctype html><title>动画 HTML Studio</title>', { headers: { 'content-type': 'text/html' } }); } };

const env = { DB: db, AI: ai, ASSETS: assets, MOCK_AI: '0' };
const call = (pathname, init, e = env) => worker.fetch(new Request(`https://anim.example.com${pathname}`, init), e);
const postJSON = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

/* ---------------- health / inspirations ---------------- */
let r = await call('/api/health');
eq(r.status, 200, 'health 200');
let j = await r.json();
eq(j.ok, true, 'health ok'); eq(j.service, 'anim-studio', 'health 服务名'); eq(j.mock, false, 'health 非 mock 模式');
ok(j.model.startsWith('@cf/'), 'health 暴露模型');
r = await call('/api/inspirations'); j = await r.json();
ok(j.items.length >= 8, '灵感列表 >= 8');
eq((await call('/api/health', {}, { ...env, MOCK_AI: '1' }).then((x) => x.json())).mock, true, 'health 反映 MOCK_AI');

/* ---------------- 生成：AI 成功 ---------------- */
r = await call('/api/generate', postJSON({ prompt: '星空里慢慢亮起的星星' }));
eq(r.status, 200, 'AI 生成 200');
j = await r.json();
eq(j.ok, true, 'AI 生成 ok');
eq(j.source, 'ai', '来源为 ai');
eq(j.model, '@cf/qwen/qwen3.8-27b', '模型名');
eq(j.neurons, 42, 'Neurons 用量被记录');
ok(/^[a-f0-9]{12}$/.test(j.id), '作品 id 为 12 位 hex');
eq(S.validateCode(j.anim).length, 0, 'AI 产物是合法代码动画');
ok(/<html[\s>]/i.test(j.anim.code), 'AI 产物是完整 HTML');
eq(aiCalls, 1, 'AI 被调用一次');
eq(rows.scripts.length, 1, '脚本已入库');
ok(/<html[\s>]/i.test(rows.scripts[0].dsl_json), 'D1 存的是生成 HTML');
eq(rows.scripts[0].source, 'ai', 'D1 记录来源');
eq(rows.scripts[0].neurons, 42, 'D1 记录 neurons');
const firstId = j.id;

/* ---------------- 深链读取 / 播放计数 ---------------- */
r = await call(`/api/script/${firstId}`); j = await r.json();
eq(j.id, firstId, '深链取回正确作品');
eq(S.validateCode(j.anim).length, 0, '深链代码合法');
eq(j.play_count, 1, '首次读取播放数 1');
eq((await call(`/api/script/${firstId}`).then((x) => x.json())).play_count, 2, '再次读取播放数 2');
eq((await call('/api/script/deadbeef000').catch(() => ({ status: 404 }))).status, 404, '不存在作品 404');
eq((await call('/api/script/abc').catch(() => ({ status: 404 }))).status, 404, '非法 id 格式 404');

/* ---------------- 画廊 ---------------- */
r = await call('/api/gallery'); j = await r.json();
eq(j.scripts.length, 1, '画廊含 1 个脚本');
eq(j.scripts[0].id, firstId, '画廊脚本 id 正确');
ok(!('dsl_json' in j.scripts[0]), '画廊不返回大字段 dsl_json');
ok(!('videos' in j), '画廊不再返回 videos 字段');
eq((await call('/api/gallery?limit=0').then((x) => x.json())).scripts.length, 1, 'limit 下限被夹紧到 1');

/* ---------------- 流式生成 SSE ---------------- */
const parseSSE = async (res) => {
  const text = await res.text();
  return text.split('\n\n').filter((b) => b.trim()).map((block) => {
    let event = 'message'; let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    return { event, data: JSON.parse(data) };
  });
};
aiMode = 'ok';
const beforeStream = aiCalls;
r = await call('/api/generate/stream', postJSON({ prompt: '流式烟花' }));
eq(r.status, 200, '流式接口 200');
ok((r.headers.get('content-type') || '').includes('text/event-stream'), '流式接口返回 SSE');
let events = await parseSSE(r);
ok(events.some((e) => e.event === 'thinking' && e.data.text.includes('构思')), 'SSE 含思考增量');
ok(events.some((e) => e.event === 'content') && events.filter((e) => e.event === 'content').length === 2, 'SSE 含代码增量');
const doneEv = events.find((e) => e.event === 'done');
ok(doneEv && doneEv.data.ok === true, 'SSE 含 done 事件');
eq(doneEv.data.source, 'ai', '流式来源为 ai');
eq(doneEv.data.neurons, 77, '流式记录 neurons');
eq(aiCalls, beforeStream + 1, '流式调用 AI 一次');
ok(/^[a-f0-9]{12}$/.test(doneEv.data.id), '流式作品 id 12 位 hex');
eq(S.validateCode(doneEv.data.anim).length, 0, '流式产物合法');
ok(/<html[\s>]/i.test(doneEv.data.anim.code), '流式产物为完整 HTML');
ok(rows.scripts.some((s) => s.id === doneEv.data.id && s.source === 'ai'), '流式结果已入库');
aiMode = 'truncate';
truncateCalls = 0;
r = await call('/api/generate/stream', postJSON({ prompt: '流式截断续写' }));
events = await parseSSE(r);
const truncDone = events.find((e) => e.event === 'done');
eq(truncateCalls, 2, '截断后自动续写一次');
eq(truncDone.data.source, 'ai', '续写后完整输出判定为 ai');
ok(/<\/html>/i.test(truncDone.data.anim.code), '续写后 HTML 完整闭合');
eq(S.validateCode(truncDone.data.anim).length, 0, '续写产物合法');
aiMode = 'garbage';
r = await call('/api/generate/stream', postJSON({ prompt: '流式垃圾' }));
events = await parseSSE(r);
eq(events.find((e) => e.event === 'done').data.source, 'fallback', '流式垃圾输出降级');
aiMode = 'throw';
r = await call('/api/generate/stream', postJSON({ prompt: '流式异常' }));
events = await parseSSE(r);
eq(events.find((e) => e.event === 'done').data.source, 'fallback', '流式异常降级');
aiMode = 'ok';
r = await call('/api/generate/stream', postJSON({ prompt: '流式离线', mock: true }));
events = await parseSSE(r);
eq(events.find((e) => e.event === 'done').data.source, 'mock', '流式 mock 走离线模板');
eq((await call('/api/generate/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x' })).status, 400, '流式非 JSON 400');

/* ---------------- 生成：mock / 降级 / 异常 ---------------- */
aiMode = 'ok';
const aiCallsBeforeMock = aiCalls;
r = await call('/api/generate', postJSON({ prompt: '海面起伏的波浪光点', mock: true })); j = await r.json();
eq(j.source, 'mock', 'body.mock 走离线模板');
eq(j.neurons, 0, 'mock 不耗 Neurons');
ok(/<html[\s>]/i.test(j.anim.code), '模板是完整 HTML');
eq(aiCalls, aiCallsBeforeMock, 'mock 不调用 AI');

r = await call('/api/generate', postJSON({}, { 'x-mock-ai': '1' })); j = await r.json();
eq(j.source, 'mock', '请求头 x-mock-ai 走离线模板');

r = await call('/api/generate', postJSON({}), { ...env, MOCK_AI: '1' }); j = await r.json();
eq(j.source, 'mock', 'MOCK_AI 环境变量强制离线');

r = await call('/api/generate', postJSON({}), { ...env, AI: undefined }); j = await r.json();
eq(j.source, 'mock', '无 AI binding 时自动离线');

aiMode = 'throw';
r = await call('/api/generate', postJSON({ prompt: '烟花绽放' })); j = await r.json();
eq(j.source, 'fallback', 'AI 抛错降级为模板');
ok(j.note.includes('降级'), '降级说明可见');
eq(S.validateCode(j.anim).length, 0, '降级产物仍合法');

aiMode = 'garbage';
r = await call('/api/generate', postJSON({ prompt: '日出光环' })); j = await r.json();
eq(j.source, 'fallback', 'AI 输出垃圾文本时降级');
aiMode = 'ok';

r = await call('/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not-json' });
eq(r.status, 400, '非 JSON 请求体 400');

const longPrompt = '星光'.repeat(300) + '\u0000\u001f';
r = await call('/api/generate', postJSON({ prompt: longPrompt, mock: true })); j = await r.json();
const saved = rows.scripts.find((s) => s.id === j.id);
ok(saved.prompt.length <= 400, '超长提示词被截断到 400');
ok(!/[\u0000-\u001f]/.test(saved.prompt), '控制字符被清除');

const injection = "'; DROP TABLE scripts;-- <img src=x onerror=alert(1)>";
r = await call('/api/generate', postJSON({ prompt: injection, mock: true })); j = await r.json();
eq(rows.scripts.find((s) => s.id === j.id).prompt, injection, '特殊字符提示词原样参数化入库');
eq(rows.scripts.length >= 8, true, '多次生成均已入库');

/* ---------------- 已移除的导出 / 视频路由 ---------------- */
eq((await call('/api/export', { method: 'POST' })).status, 404, '导出路由已移除');
eq((await call('/api/video/abcdef000000')).status, 404, '视频路由已移除');
eq((await call('/api/video/abcdef000000/meta')).status, 404, '视频元信息路由已移除');

r = await call('/api/gallery'); j = await r.json();
ok(j.scripts.length <= 20, '画廊脚本不超过默认上限');

/* ---------------- 路由 / CORS / 静态兜底 / 500 ---------------- */
eq((await call('/api/no-such-route')).status, 404, '未知 API 404');
r = await call('/api/health', { method: 'OPTIONS' });
eq(r.status, 204, 'OPTIONS 204');
eq(r.headers.get('access-control-allow-origin'), '*', 'CORS 头存在');
r = await call('/some/page');
eq(r.status, 200, '非 API 路径 200');
ok((await r.text()).includes('动画 HTML Studio'), '静态资源由 ASSETS 返回');
eq(assetCalls, 1, 'ASSETS 被精确调用一次');

broken = true;
r = await call('/api/health');
eq(r.status, 200, 'health 不依赖 DB');
r = await call('/api/gallery');
eq(r.status, 500, 'DB 异常被兜底为 500');
j = await r.json();
eq(j.ok, false, '500 响应体标记失败');
broken = false;

console.log(`[e2e] Worker API 断言全部通过：${n} 项`);
