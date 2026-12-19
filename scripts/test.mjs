// 共享层单测：不联网、不依赖 Cloudflare，直接把 TS 打成临时 ESM 后跑断言
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = await build({
  stdin: {
    contents: "export * from './src/shared/dsl.ts'; export * from './src/shared/mock.ts';",
    resolveDir: root, loader: 'ts', sourcefile: 'shared-entry.ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022',
});
const bundlePath = path.join(path.dirname(root), '.anim-shared-bundle.mjs');
writeFileSync(bundlePath, out.outputFiles[0].text);
const S = await import(bundlePath);

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };
const near = (a, b, m, eps = 1e-6) => ok(Math.abs(a - b) < eps, `${m} (${a} ≈ ${b})`);

/* ---------- 基础工具 ---------- */
eq(S.clamp(5, 0, 10, 1), 5, 'clamp 正常值');
eq(S.clamp(99, 0, 10, 1), 10, 'clamp 上界');
eq(S.clamp(-99, 0, 10, 1), 0, 'clamp 下界');
eq(S.clamp(NaN, 0, 10, 7), 7, 'clamp NaN 回退');
eq(S.clamp(Infinity, 0, 10, 7), 10, 'clamp Infinity 视为上界');
eq(S.clamp('4.2', 0, 10, 7), 4.2, 'clamp 数字字符串');
eq(S.clamp(undefined, 0, 10, 7), 7, 'clamp undefined 回退');
eq(S.safeColor('#abc'), '#abc', '三位 hex');
eq(S.safeColor('#A1B2C3'), '#A1B2C3', '六位 hex');
eq(S.safeColor('red', '#000'), '#000', '颜色名被拒');
eq(S.safeColor('javascript:alert(1)', '#000'), '#000', '伪协议被拒');
eq(S.safeText('a\u0000b\u001fc', 10), 'abc', '控制字符被清除');
eq(S.safeText('一二三四五六', 3), '一二三', '文本截断');
for (const e of S.EASINGS) {
  const f = S.easingFn(e);
  near(f(0), 0, `${e} 起点`, 1e-9);
  near(f(1), 1, `${e} 终点`, 1e-9);
  for (let i = 1; i <= 20; i++) ok(Number.isFinite(f(i / 20)), `${e} 在 ${i}/20 处有限`);
}
eq(S.frameTime({ duration: 5000 }, 0.5), 2500, 'frameTime 中点');
eq(S.frameTime({ duration: 5000 }, 9), 5000, 'frameTime 上界');

/* ---------- sanitizeDSL 对任意垃圾输入的健壮性 ---------- */
const evilInputs = [
  null, undefined, 0, '', 'javascript:alert(1)', [], {},
  { elements: 'not-array' },
  { duration: NaN, width: -1, height: 1e9, fps: 999 },
  { duration: 999999, elements: Array.from({ length: 500 }, () => ({ kind: 'nope', keys: null })) },
  { background: { from: 'red', to: 42, angle: 9999 }, elements: [{ kind: 'text', text: '<img src=x onerror=alert(1)>'.repeat(20), keys: [{ t: 5, x: 1e12 }] }] },
  { elements: [{ keys: [{ t: 0.5 }, { t: 0.5 }, { t: -3 }, { t: 99 }] }] },
  { elements: [{ color: '#fff;background:url(x)', scale: -99, opacity: 99, rotate: 1e9 }] },
];
for (const [i, raw] of evilInputs.entries()) {
  let d;
  ok((() => { try { d = S.sanitizeDSL(raw, '测试'); return true; } catch { return false; } })(), `垃圾输入 ${i} 不抛错`);
  eq(S.validateDSL(d).length, 0, `垃圾输入 ${i} 规整后合法`);
  ok(d.elements.length >= 1 && d.elements.length <= S.LIMITS.maxElements, `垃圾输入 ${i} 元素数受控`);
  ok(d.duration >= S.LIMITS.durationMin && d.duration <= S.LIMITS.durationMax, `垃圾输入 ${i} 时长受控`);
  ok(d.width >= S.LIMITS.canvasMin && d.width <= S.LIMITS.canvasMax, `垃圾输入 ${i} 宽度受控`);
  ok(d.height >= S.LIMITS.canvasMin && d.height <= S.LIMITS.canvasMax, `垃圾输入 ${i} 高度受控`);
  ok([24, 30, 60].includes(d.fps), `垃圾输入 ${i} fps 合法`);
  for (const e of d.elements) {
    ok(S.KINDS.includes(e.kind), `垃圾输入 ${i} kind 合法`);
    ok(S.EASINGS.includes(e.ease), `垃圾输入 ${i} ease 合法`);
    eq(e.keys[0].t, 0, `垃圾输入 ${i} 关键帧起点 0`);
    eq(e.keys[e.keys.length - 1].t, 1, `垃圾输入 ${i} 关键帧终点 1`);
    ok(e.keys.length <= S.LIMITS.maxKeyframes + 2, `垃圾输入 ${i} 关键帧数受控`);
    ok(e.opacity >= 0 && e.opacity <= 1, `垃圾输入 ${i} opacity 受控`);
    ok(e.scale > 0, `垃圾输入 ${i} scale 正数`);
    ok(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(e.color), `垃圾输入 ${i} 颜色合法`);
    eq(S.safeText(e.text ?? '', S.LIMITS.maxTextLen), e.text ?? '', `垃圾输入 ${i} 文本已净化`);
  }
}
eq(S.validateDSL(null).length > 0, true, 'validateDSL 能拒绝 null');
eq(S.validateDSL(S.sanitizeDSL({ elements: [] })).length, 0, '空元素被自动补兜底元素');

/* ---------- 关键帧插值 ---------- */
const el = {
  id: 'x', kind: 'circle', color: '#ff0000', size: 20,
  x: 100, y: 100, rotate: 0, opacity: 1, scale: 1, glow: false, ease: 'linear',
  keys: [{ t: 0, x: 0, opacity: 0 }, { t: 0.5, x: 100, opacity: 1, color: '#00ff00' }, { t: 1, x: 200, opacity: 0 }],
};
eq(S.sampleElement(el, 0).x, 0, '插值起点');
eq(S.sampleElement(el, 1).x, 200, '插值终点');
near(S.sampleElement(el, 0.25).x, 50, '插值中点前半');
near(S.sampleElement(el, 0.75).x, 150, '插值中点后半');
near(S.sampleElement(el, 0.25).opacity, 0.5, 'opacity 插值');
eq(S.sampleElement(el, 0.5).color, '#00ff00', '颜色按半程切换');
eq(S.sampleElement(el, 0).color, '#ff0000', '颜色起始取基线');
ok(S.sampleElement(el, -5).x === 0 && S.sampleElement(el, 5).x === 200, '越界时间被夹紧');
near(S.sampleElement(el, NaN).x, 0, 'NaN 时间退化为 0');
const eased = { ...el, ease: 'easeIn' };
ok(S.sampleElement(eased, 0.25).x < S.sampleElement(el, 0.25).x, 'easeIn 前半慢于 linear');
const inherit = { ...el, keys: [{ t: 0, x: 10 }, { t: 1, y: 90 }] };
eq(S.sampleElement(inherit, 1).x, 10, '缺失属性从前一帧继承');
near(S.sampleElement(inherit, 0.5).y, 95, 'y 从基线插值到关键帧');

/* ---------- 模板生成器 ---------- */
eq(S.THEMES.length, 8, '主题数');
ok(S.INSPIRATIONS.length >= 8, '灵感提示不少于 8 条');
for (const t of S.THEMES) {
  ok(t.id && t.label && t.hint, `${t.id} 主题字段齐全`);
  ok(/^#[0-9a-fA-F]{6}$/.test(t.from) && /^#[0-9a-fA-F]{6}$/.test(t.to), `${t.id} 渐变颜色合法`);
  ok(t.palette.length >= 3 && t.palette.every((c) => /^#[0-9a-fA-F]{6}$/.test(c)), `${t.id} 调色板合法`);
}
for (const t of S.THEMES) {
  const kw = t.keywords[0] ?? '几何体旋转起舞';
  eq(S.pickTheme(kw).id, t.id, `关键词「${kw}」命中 ${t.id}`);
}
eq(S.pickTheme('随便一句无关的话').id, 'geo', '无匹配落默认主题');
eq(S.hashPrompt('abc'), S.hashPrompt('abc'), 'hashPrompt 确定性');
ok(S.hashPrompt('abc') !== S.hashPrompt('abd'), 'hashPrompt 区分不同输入');

const prompts = [...S.INSPIRATIONS, '', '雨夜里的霓虹', 'STAR 星空', '代码流', '<script>alert(1)</script>', '😀🌊 emoji 波浪'];
for (const p of prompts) {
  const d = S.mockDSL(p);
  eq(S.validateDSL(d).length, 0, `模板「${p}」生成合法 DSL`);
  eq(d.version, 1, `模板「${p}」版本`);
  ok(d.elements.length >= 2 && d.elements.length <= S.LIMITS.maxElements, `模板「${p}」元素数合理`);
  ok(d.duration >= 4000 && d.duration <= S.LIMITS.durationMax, `模板「${p}」时长合理`);
  ok(typeof d.background === 'object' && d.background !== null, `模板「${p}」渐变背景`);
  ok(d.title.length <= S.LIMITS.maxTitleLen, `模板「${p}」标题长度`);
  ok(d.caption.length <= S.LIMITS.maxCaptionLen, `模板「${p}」说明长度`);
  ok(d.elements.some((e) => e.kind === 'text'), `模板「${p}」含标题文字层`);
  const ids = new Set(d.elements.map((e) => e.id));
  eq(ids.size, d.elements.length, `模板「${p}」元素 id 唯一`);
  for (const e of d.elements) {
    for (const k of e.keys) ok(k.t >= 0 && k.t <= 1, `模板「${p}」关键帧 t 归一化`);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const f = S.sampleElement(e, t);
      ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.scale) && Number.isFinite(f.opacity), `模板「${p}」${e.id} 在 ${t} 插值有限`);
      ok(f.scale > 0 && f.opacity >= 0 && f.opacity <= 1, `模板「${p}」${e.id} 在 ${t} 插值受控`);
    }
  }
}
const a = S.mockDSL('星空里慢慢亮起的星星'), b = S.mockDSL('星空里慢慢亮起的星星');
eq(JSON.stringify(a), JSON.stringify(b), '同一提示词生成完全一致的动画');
ok(JSON.stringify(a) !== JSON.stringify(S.mockDSL('霓虹雨夜的雨丝')), '不同提示词动画不同');

console.log(`[test] 共享层断言全部通过：${n} 项`);
