import assert from 'node:assert/strict';
import { LIMITS, sanitizeCode, validateCode, fallbackHtml, frameTime } from '../src/shared/dsl.ts';
import { mockCode, pickTheme, hashPrompt, INSPIRATIONS, THEMES } from '../src/shared/mock.ts';

let n = 0;
const eq = (a, b, msg) => { n++; assert.deepStrictEqual(a, b, msg); };
const ok = (v, msg) => { n++; assert.ok(v, msg); };

for (const p of INSPIRATIONS) {
  const a = mockCode(p);
  eq(validateCode(a).length, 0, `模板 ${p} 合法`);
  ok(/<html[\s>]/i.test(a.code), `模板 ${p} 是完整 HTML`);
  ok(a.code.length <= LIMITS.maxCodeLen, `模板 ${p} 长度合规`);
  eq(a.version, 1, `模板 ${p} 版本`);
}

eq(mockCode('烟花在夜空绽放').code, mockCode('烟花在夜空绽放').code, '相同提示词 HTML 确定');
ok(mockCode('烟花在夜空绽放').code !== mockCode('霓虹雨夜').code, '不同提示词 HTML 不同');
eq(pickTheme('海面波浪').id, 'wave', '波浪主题识别');
eq(pickTheme('霓虹雨夜').id, 'rain', '雨夜主题识别');
eq(pickTheme('代码矩阵').id, 'code', '代码主题识别');
eq(pickTheme('随便什么').id, 'geo', '默认几何主题');
eq(hashPrompt('abc'), hashPrompt('abc'), 'hash 确定');
ok(hashPrompt('abc') !== hashPrompt('abd'), 'hash 灵敏');
eq(THEMES.length, 8, '8 个主题');

const safe = sanitizeCode({
  version: 1, title: '测试', duration: 999999, fps: 999, width: 99999, height: -5,
  background: { from: 'zzz', to: '#abc', angle: 999 }, caption: '',
  code: '<!doctype html><html><body><div class="stage"></div></body></html>',
}, '种子');
eq(safe.duration, LIMITS.durationMax, 'duration 被夹紧');
eq(safe.width, LIMITS.canvasMax, 'width 被夹紧');
eq(safe.height, LIMITS.canvasMin, 'height 被夹紧');
eq(safe.fps, 60, 'fps 被夹紧');
eq(safe.background.from, '#0b1020', '非法颜色回退');
eq(validateCode(safe).length, 0, '规整结果合法');
eq(frameTime(safe, 0.5), LIMITS.durationMax / 2, 'frameTime');

const bad = sanitizeCode({ version: 1, title: 'x', code: '<div>不是完整 HTML</div>' }, 'x');
ok(/<html[\s>]/i.test(bad.code), '非完整 HTML 被替换为兜底');
eq(validateCode(bad).length, 0, '兜底 HTML 合法');
ok(fallbackHtml(720, 720, 't').includes('<html'), 'fallbackHtml 可用');

const good = mockCode('星空');
eq(validateCode(good).length, 0, '合法作品');
const badVer = { ...good, version: 2 };
ok(validateCode(badVer).some((x) => x.includes('version')), '拒绝错误版本');
const badFps = { ...good, fps: 25 };
ok(validateCode(badFps).some((x) => x.includes('fps')), '拒绝非法 fps');
const badHtml = { ...good, code: 'var x=1;' };
ok(validateCode(badHtml).some((x) => x.includes('html')), '拒绝非 HTML');

console.log(`[test] 共享层断言全部通过：${n} 项`);
