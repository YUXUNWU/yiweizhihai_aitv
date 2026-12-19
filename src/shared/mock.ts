/**
 * 离线代码模板生成器。
 * 用途：① 本地 wrangler dev 不开 remote AI；② Workers AI 报错/额度耗尽时兜底；③ 测试与演示。
 * 输出的是和 AI 产物同构的 AnimCode：一段纯函数 draw(ctx, t, W, H)。
 */
import { LIMITS, sanitizeCode, type AnimCode } from './dsl.ts';

export interface Theme {
  id: string;
  label: string;
  hint: string;
  keywords: string[];
  from: string;
  to: string;
  palette: string[];
}

export const THEMES: Theme[] = [
  { id: 'star', label: '星空', hint: '繁星渐次亮起', keywords: ['星', '星空', '宇宙', '银河', 'star', 'space', '夜空'], from: '#070b1e', to: '#1b2a6b', palette: ['#ffffff', '#8fb7ff', '#c9a7ff', '#7c5cff'] },
  { id: 'rain', label: '雨夜', hint: '雨丝穿过霓虹', keywords: ['雨', '雨夜', '水滴', 'rain', '涟漪'], from: '#0a1024', to: '#16324a', palette: ['#7fd4ff', '#4f9bff', '#b6e7ff', '#ffffff'] },
  { id: 'wave', label: '波浪', hint: '光点随波起伏', keywords: ['波浪', '海', '水波', '流', 'wave', 'ocean', '正弦'], from: '#04121c', to: '#0b4a5a', palette: ['#4ff0d0', '#8affe0', '#23b8c8', '#ffffff'] },
  { id: 'heart', label: '心跳', hint: '呼吸般的缩放', keywords: ['心', '心跳', '爱', '呼吸', 'heart', 'pulse', '脉动'], from: '#1b0713', to: '#5a1234', palette: ['#ff6b9d', '#ff9ec4', '#ffd1e0', '#ffffff'] },
  { id: 'firework', label: '绽放', hint: '粒子向外炸开', keywords: ['烟花', '绽放', '爆炸', '粒子', 'firework', 'burst', '庆祝'], from: '#0b0718', to: '#3a1250', palette: ['#ffd166', '#ff7b6b', '#8affc1', '#7fb2ff'] },
  { id: 'code', label: '代码流', hint: '矩阵脉冲闪烁', keywords: ['代码', '编程', '程序', '电路', '矩阵', 'code', 'matrix', '数据'], from: '#04120d', to: '#0a3a25', palette: ['#5cff9d', '#b6ffcf', '#2fd47a', '#ffffff'] },
  { id: 'sun', label: '日出', hint: '光环层层扩散', keywords: ['太阳', '日出', '光', '圈', '扩散', 'sun', 'ring', '光环'], from: '#1a0b06', to: '#7a2f10', palette: ['#ffd36b', '#ff9a4d', '#ffe9b0', '#ffffff'] },
  { id: 'geo', label: '几何', hint: '默认：几何体旋转编排', keywords: [], from: '#0b1020', to: '#251a4a', palette: ['#7c5cff', '#4fe0ff', '#ff77c8', '#ffd166'] },
];

export function pickTheme(prompt: string): Theme {
  const p = (prompt || '').toLowerCase();
  for (const t of THEMES) {
    if (t.id === 'geo') continue;
    if (t.keywords.some((k) => p.includes(k.toLowerCase()))) return t;
  }
  return THEMES[THEMES.length - 1];
}

export function hashPrompt(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const BODIES: Record<string, string> = {
  star: `for (var i = 0; i < 34; i++) {
    var x = 40 + r() * (W - 80), y = 40 + r() * (H - 120);
    var k = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 2 + i * 0.7));
    ctx.globalAlpha = k;
    ctx.fillStyle = palette[i % palette.length];
    ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(x, y, 1.5 + r() * 3.5, 0, Math.PI * 2); ctx.fill();
  }`,
  rain: `for (var i = 0; i < 46; i++) {
    var x = 30 + r() * (W - 60);
    var y = ((r() + t * (0.7 + r() * 0.6)) % 1) * (H + 180) - 90;
    ctx.globalAlpha = 0.35 + r() * 0.5;
    ctx.strokeStyle = palette[i % palette.length];
    ctx.lineWidth = 1 + r() * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 8, y + 34); ctx.stroke();
  }`,
  wave: `for (var i = 0; i < 44; i++) {
    var x = 20 + (i / 44) * (W - 40);
    var y = H / 2 + Math.sin(i * 0.32 + t * Math.PI * 2) * (60 + r() * 70);
    ctx.globalAlpha = 0.4 + 0.5 * Math.abs(Math.sin(t * Math.PI + i));
    ctx.fillStyle = palette[i % palette.length];
    ctx.beginPath(); ctx.arc(x, y, 3 + r() * 7, 0, Math.PI * 2); ctx.fill();
  }`,
  heart: `for (var i = 0; i < 9; i++) {
    var k = 0.75 + 0.28 * Math.sin(t * Math.PI * 2 - i * 0.28);
    ctx.globalAlpha = 0.2 + 0.6 * (1 - i / 9);
    ctx.strokeStyle = palette[i % palette.length];
    ctx.lineWidth = 2 + (i % 3);
    ctx.beginPath(); ctx.arc(W / 2, H / 2, (45 + i * 26) * k, 0, Math.PI * 2); ctx.stroke();
  }`,
  firework: `for (var i = 0; i < 56; i++) {
    var a = (i / 56) * Math.PI * 2 + r() * 0.2;
    var d = Math.pow(t, 0.72) * (170 + r() * 190);
    var x = W / 2 + Math.cos(a) * d, y = H / 2 + Math.sin(a) * d;
    ctx.globalAlpha = Math.max(0, 1 - t) * (0.5 + r() * 0.5);
    ctx.fillStyle = palette[i % palette.length];
    ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(x, y, 2 + r() * 4, 0, Math.PI * 2); ctx.fill();
  }`,
  code: `for (var i = 0; i < 36; i++) {
    var gx = i % 6, gy = Math.floor(i / 6);
    var k = Math.abs(Math.sin(t * Math.PI * 2 + i * 0.53));
    ctx.globalAlpha = 0.12 + k * 0.7;
    ctx.fillStyle = palette[i % palette.length];
    ctx.fillRect(90 + gx * 92, 90 + gy * 92, 52 + k * 20, 52 + k * 20);
  }`,
  sun: `for (var i = 0; i < 11; i++) {
    var p = (t + i / 11) % 1;
    ctx.globalAlpha = (1 - p) * 0.75;
    ctx.strokeStyle = palette[i % palette.length];
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(W / 2, H / 2, 30 + p * 300, 0, Math.PI * 2); ctx.stroke();
  }`,
  geo: `for (var i = 0; i < 13; i++) {
    var a = (i / 13) * Math.PI * 2 + t * Math.PI * 2;
    var x = W / 2 + Math.cos(a) * 170, y = H / 2 + Math.sin(a) * 170;
    ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t * Math.PI * 2 + i));
    ctx.fillStyle = palette[i % palette.length];
    ctx.save(); ctx.translate(x, y); ctx.rotate(a * 2);
    if (i % 3 === 0) ctx.fillRect(-14, -14, 28, 28);
    else { ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }`,
};

/** 生成一支完整动画代码。纯函数、确定性、不联网。 */
export function mockCode(prompt: string): AnimCode {
  const text = (prompt || '').trim().slice(0, LIMITS.maxPromptLen);
  const theme = pickTheme(text);
  const seed = hashPrompt(text || theme.id);
  const duration = 4000 + (seed % 3000);
  const label = text.replace(/[「」"'\n]/g, '').slice(0, 16) || theme.label;
  const body = BODIES[theme.id] ?? BODIES.geo;
  const code = `function draw(ctx, t, W, H) {
  var r = seedRandom(${seed});
  var palette = ${JSON.stringify(theme.palette)};
  var g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '${theme.from}');
  g.addColorStop(1, '${theme.to}');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  ${body}
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(${JSON.stringify(label)}, W / 2, H - 58);
}
function seedRandom(s) {
  return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}`;

  return sanitizeCode({
    version: 1,
    title: `${theme.label} · ${label}`.slice(0, LIMITS.maxTitleLen),
    duration,
    fps: 30,
    width: 720,
    height: 720,
    background: { from: theme.from, to: theme.to, angle: 135 },
    caption: `${theme.hint} · 模板生成（未调用 Workers AI）`,
    code,
  }, text);
}

export const INSPIRATIONS = [
  '星空里慢慢亮起的星星',
  '霓虹雨夜的雨丝',
  '代码矩阵脉冲闪烁',
  '烟花在夜空绽放',
  '海面起伏的波浪光点',
  '心跳一样的呼吸圆环',
  '日出时层层扩散的光环',
  '几何体旋转起舞',
];
