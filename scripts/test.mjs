import assert from 'node:assert/strict';
import {
  LIMITS, sanitizeCode, validateCode, hasBannedToken, fallbackCode, frameTime,
} from '../src/shared/dsl.ts';
import { mockCode, pickTheme, hashPrompt, INSPIRATIONS, THEMES } from '../src/shared/mock.ts';

let n = 0;
const eq = (a, b, msg) => { n++; assert.deepStrictEqual(a, b, msg); };
const ok = (v, msg) => { n++; assert.ok(v, msg); };

/* ---------- 模板代码全部合法 ---------- */
for (const p of INSPIRATIONS) {
  const a = mockCode(p);
  eq(validateCode(a).length, 0, `模板 ${p} 合法`);
  ok(a.code.includes('function draw'), `模板 ${p} 定义 draw`);
  ok(a.code.length <= LIMITS.maxCodeLen, `模板 ${p} 长度合规`);
  eq(a.version, 1, `模板 ${p} 版本`);
}

/* ---------- 确定性与主题 ---------- */
eq(mockCode('烟花在夜空绽放').code, mockCode('烟花在夜空绽放').code, '相同提示词代码确定');
ok(mockCode('烟花在夜空绽放').code !== mockCode('霓虹雨夜').code, '不同提示词代码不同');
eq(pickTheme('海面波浪').id, 'wave', '波浪主题识别');
eq(pickTheme('霓虹雨夜').id, 'rain', '雨夜主题识别');
eq(pickTheme('代码矩阵').id, 'code', '代码主题识别');
eq(pickTheme('随便什么').id, 'geo', '默认几何主题');
eq(hashPrompt('abc'), hashPrompt('abc'), 'hash 确定');
ok(hashPrompt('abc') !== hashPrompt('abd'), 'hash 灵敏');
eq(THEMES.length, 8, '8 个主题');

/* ---------- sanitize ---------- */
const safe = sanitizeCode({
  version: 1, title: '测试', duration: 999999, fps: 999, width: 99999, height: -5,
  background: { from: 'zzz', to: '#abc', angle: 999 },
  caption: '',
  code: 'function draw(ctx,t,W,H){ctx.fillRect(0,0,W,H);}',
}, '种子');
eq(safe.duration, LIMITS.durationMax, 'duration 被夹紧');
eq(safe.width, LIMITS.canvasMax, 'width 被夹紧');
eq(safe.height, LIMITS.canvasMin, 'height 被夹紧');
eq(safe.fps, 60, 'fps 被夹紧');
eq(safe.background.from, '#0b1020', '非法颜色回退');
eq(validateCode(safe).length, 0, '规整结果合法');
eq(frameTime(safe, 0.5), LIMITS.durationMax / 2, 'frameTime');

const bad = sanitizeCode({ version: 1, title: 'x', code: 'function draw(){ fetch("/x") }' }, 'x');
ok(bad.code.includes('function draw') && !bad.code.includes('fetch'), '含禁止能力的代码被替换为兜底');
eq(validateCode(bad).length, 0, '兜底代码合法');
const noDraw = sanitizeCode({ version: 1, title: 'x', code: 'var x=1;' }, 'x');
ok(noDraw.code.includes('function draw'), '无 draw 函数被替换为兜底');
ok(fallbackCode(720, 720, 't').includes('function draw'), 'fallbackCode 可用');

/* ---------- 静态禁止能力 ---------- */
for (const token of ['fetch(', 'Math.random', 'document', 'eval', 'new Function(', 'setTimeout']) {
  ok(hasBannedToken(`function draw(ctx,t,W,H){ ${token} }`), `禁止 ${token}`);
}
eq(hasBannedToken('function draw(ctx,t,W,H){ ctx.fillRect(0,0,W,H); }'), null, '正常代码放行');

/* ---------- validate ---------- */
const good = mockCode('星空');
eq(validateCode(good).length, 0, '合法代码');
const badVer = { ...good, version: 2 };
ok(validateCode(badVer).some((x) => x.includes('version')), '拒绝错误版本');
const badCode = { ...good, code: 'var x = 1;' };
ok(validateCode(badCode).some((x) => x.includes('draw')), '拒绝无 draw');
const badToken = { ...good, code: 'function draw(ctx,t,W,H){ fetch("/x") }' };
ok(validateCode(badToken).some((x) => x.includes('fetch')), '拒绝禁止能力');
const badFps = { ...good, fps: 25 };
ok(validateCode(badFps).some((x) => x.includes('fps')), '拒绝非法 fps');

console.log(`[test] 共享层断言全部通过：${n} 项`);
