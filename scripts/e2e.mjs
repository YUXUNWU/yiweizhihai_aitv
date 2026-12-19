// 端到端模拟：内存 Mock D1 + Mock R2 + Mock AI binding 跑 Worker 全部 API 路由
// 覆盖 生成(AI/mock/降级) / 深链读取 / 画廊 / WebM 上传与回放 / 参数校验 / CORS / 静态兜底 / 500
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
const rows = { scripts: [], videos: [] };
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
  if (sql.includes('SELECT * FROM scripts WHERE id')) return rows.scripts.filter((r) => r.id === args[0]).map((r) => ({ ...r }));
  if (sql.includes('FROM scripts ORDER BY created_at DESC LIMIT')) {
    return [...rows.scripts].sort((a, b) => b.created_at - a.created_at).slice(0, args[0])
      .map(({ dsl_json, neurons, ...r }) => ({ ...r }));
  }
  if (sql.includes('SELECT * FROM videos WHERE id')) return rows.videos.filter((r) => r.id === args[0]).map((r) => ({ ...r }));
  if (sql.includes('FROM videos ORDER BY created_at DESC LIMIT')) return [...rows.videos].sort((a, b) => b.created_at - a.created_at).slice(0, args[0]).map((r) => ({ ...r }));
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
  } else if (sql.includes('INSERT INTO videos')) {
    const [id, script_id, r2_key, size, duration_ms, created_at] = args;
    rows.videos.push({ id, script_id, r2_key, size, duration_ms, created_at });
  }
}
const db = { prepare(sql) { return new Stmt(sql); } };

/* ---------------- 内存 R2 ---------------- */
const objects = new Map();
let lastPutOptions = null;
const r2 = {
  async put(key, buf, opts) {
    lastPutOptions = opts;
    objects.set(key, new Uint8Array(buf));
    return {};
  },
  async get(key) {
    const b = objects.get(key);
    return b ? { body: b, size: b.byteLength } : null;
  },
};

/* ---------------- Mock AI binding ---------------- */
let aiMode = 'ok';
let aiCalls = 0;
const goodDSL = {
  title: '测试动画', duration: 4000, fps: 30, width: 720, height: 720,
  background: { from: '#0b1020', to: '#251a4a', angle: 135 }, caption: '测试',
  elements: [{ kind: 'circle', color: '#7c5cff', size: 40, x: 360, y: 360, glow: true, ease: 'easeInOut',
    keys: [{ t: 0, opacity: 0, scale: 0.3 }, { t: 0.5, opacity: 1, scale: 1.2 }, { t: 1, opacity: 0 }] }],
};
const ai = {
  async run(model, inputs) {
    aiCalls++;
    ok(model.startsWith('@cf/'), 'AI 调用使用官方模型 ID');
    ok(Array.isArray(inputs.messages) && inputs.messages.length === 2, 'AI 输入含 system + user messages');
    if (aiMode === 'throw') throw new Error('capacity 3040');
    if (aiMode === 'garbage') return { response: '抱歉，我无法生成 JSON' };
    return { response: '```json\n' + JSON.stringify(goodDSL) + '\n```', usage: { neurons: 42 } };
  },
};

let assetCalls = 0;
const assets = { async fetch() { assetCalls++; return new Response('<!doctype html><title>动画 DSL Studio</title>', { headers: { 'content-type': 'text/html' } }); } };

const env = { DB: db, VIDEOS: r2, AI: ai, ASSETS: assets, MOCK_AI: '0' };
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
eq(j.model, '@cf/zai-org/glm-4.7-flash', '模型名');
eq(j.neurons, 42, 'Neurons 用量被记录');
ok(/^[a-f0-9]{12}$/.test(j.id), '作品 id 为 12 位 hex');
eq(S.validateDSL(j.dsl).length, 0, 'AI 产物是合法 DSL');
eq(j.dsl.title, '测试动画', 'AI 产物标题保留');
eq(aiCalls, 1, 'AI 被调用一次');
eq(rows.scripts.length, 1, '脚本已入库');
eq(JSON.parse(rows.scripts[0].dsl_json).title, '测试动画', 'D1 存的是 DSL 原文');
eq(rows.scripts[0].source, 'ai', 'D1 记录来源');
eq(rows.scripts[0].neurons, 42, 'D1 记录 neurons');
const firstId = j.id;

/* ---------------- 深链读取 / 播放计数 ---------------- */
r = await call(`/api/script/${firstId}`); j = await r.json();
eq(j.id, firstId, '深链取回正确作品');
eq(S.validateDSL(j.dsl).length, 0, '深链 DSL 合法');
eq(j.play_count, 1, '首次读取播放数 1');
eq((await call(`/api/script/${firstId}`).then((x) => x.json())).play_count, 2, '再次读取播放数 2');
eq((await call('/api/script/deadbeef000').catch(() => ({ status: 404 }))).status, 404, '不存在作品 404');
eq((await call('/api/script/abc').catch(() => ({ status: 404 }))).status, 404, '非法 id 格式 404');

/* ---------------- 画廊 ---------------- */
r = await call('/api/gallery'); j = await r.json();
eq(j.scripts.length, 1, '画廊含 1 个脚本');
eq(j.scripts[0].id, firstId, '画廊脚本 id 正确');
ok(!('dsl_json' in j.scripts[0]), '画廊不返回大字段 dsl_json');
eq(j.videos.length, 0, '画廊初始无成片');
eq((await call('/api/gallery?limit=0').then((x) => x.json())).scripts.length, 1, 'limit 下限被夹紧到 1');

/* ---------------- 生成：mock / 降级 / 异常 ---------------- */
aiMode = 'ok';
r = await call('/api/generate', postJSON({ prompt: '海面起伏的波浪光点', mock: true })); j = await r.json();
eq(j.source, 'mock', 'body.mock 走离线模板');
eq(j.neurons, 0, 'mock 不耗 Neurons');
ok(j.dsl.elements.length > 10, '模板生成群体动画元素');
eq(aiCalls, 1, 'mock 不调用 AI');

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
eq(S.validateDSL(j.dsl).length, 0, '降级产物仍合法');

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

/* ---------------- WebM 上传与回放 ---------------- */
const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5]); // 伪 EBML 头
r = await call('/api/export', {
  method: 'POST',
  headers: { 'content-type': 'video/webm', 'x-script-id': firstId, 'x-duration-ms': '99999' },
  body: bytes,
});
eq(r.status, 200, '导出上传 200');
j = await r.json();
eq(j.ok, true, '导出 ok');
eq(j.size, bytes.length, '导出尺寸正确');
ok(j.url.startsWith('/api/video/'), '导出返回播放 URL');
eq(rows.videos.length, 1, '成片元数据入库');
eq(rows.videos[0].script_id, firstId, '成片关联脚本');
eq(rows.videos[0].duration_ms, 20000, 'duration 被夹紧到 20000');
ok(rows.videos[0].r2_key.startsWith('videos/'), 'R2 key 目录规范');
eq(lastPutOptions.httpMetadata.contentType, 'video/webm', 'R2 对象 content-type');
eq(objects.get(rows.videos[0].r2_key).byteLength, bytes.length, 'R2 中确有对象');
const videoId = j.id;

r = await call(`/api/video/${videoId}`);
eq(r.status, 200, '成片流 200');
eq(r.headers.get('content-type'), 'video/webm', '成片 mime');
eq(r.headers.get('content-length'), String(bytes.length), '成片 content-length');
eq(new Uint8Array(await r.arrayBuffer()).join(','), bytes.join(','), '成片字节一致');
r = await call(`/api/video/${videoId}/meta`); j = await r.json();
eq(j.id, videoId, '成片元信息 id');
eq(j.size, bytes.length, '成片元信息尺寸');
ok(j.url.includes(videoId), '成片元信息含 url');
eq((await call('/api/video/nonexistent1')).status, 404, '不存在成片 404');
eq((await call('/api/video/nonexistent1/meta')).status, 404, '不存在成片 meta 404');

r = await call('/api/gallery'); j = await r.json();
eq(j.videos.length, 1, '画廊返回成片');
ok(j.videos[0].url.includes(videoId), '画廊成片带播放 url');
ok(j.scripts.length <= 20, '画廊脚本不超过默认上限');

/* ---------------- 导出参数校验 ---------------- */
eq((await call('/api/export', { method: 'POST', body: bytes })).status, 400, '缺 x-script-id 400');
eq((await call('/api/export', { method: 'POST', headers: { 'x-script-id': 'zzzzzzzzzzzz' }, body: bytes })).status, 404, '不存在脚本 404');
eq((await call('/api/export', { method: 'POST', headers: { 'x-script-id': firstId }, body: new Uint8Array(0) })).status, 400, '空 body 400');
eq((await call('/api/export', { method: 'POST', headers: { 'x-script-id': firstId }, body: new Uint8Array(20 * 1024 * 1024 + 1) })).status, 413, '超 20MB 413');
eq(rows.videos.length, 1, '失败上传不写入成片记录');

/* ---------------- 路由 / CORS / 静态兜底 / 500 ---------------- */
eq((await call('/api/no-such-route')).status, 404, '未知 API 404');
r = await call('/api/health', { method: 'OPTIONS' });
eq(r.status, 204, 'OPTIONS 204');
eq(r.headers.get('access-control-allow-origin'), '*', 'CORS 头存在');
r = await call('/some/page');
eq(r.status, 200, '非 API 路径 200');
ok((await r.text()).includes('动画 DSL Studio'), '静态资源由 ASSETS 返回');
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
