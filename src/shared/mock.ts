/** 离线 HTML 模板生成器：断网 / AI 失败时的兜底动画。 */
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
  { id: 'star', label: '星空', hint: '繁星渐次亮起', keywords: ['星', '星空', '宇宙', '银河', 'star', 'space'], from: '#070b1e', to: '#1b2a6b', palette: ['#ffffff', '#8fb7ff', '#c9a7ff', '#7c5cff'] },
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

const BODIES: Record<string, { html: string; css: string }> = {
  star: {
    html: Array.from({ length: 42 }, (_, i) => `<i style="--i:${i};--x:${(i * 137) % 700 + 10}px;--y:${(i * 271) % 640 + 20}px;--d:${(i % 9) * 0.11}s"></i>`).join(''),
    css: `i{position:absolute;left:var(--x);top:var(--y);width:3px;height:3px;border-radius:50%;background:#fff;box-shadow:0 0 8px #8fb7ff;opacity:calc(.25 + .75 * abs(sin((var(--t) * 6.283) + var(--d) * 20)))}`,
  },
  rain: {
    html: Array.from({ length: 36 }, (_, i) => `<i style="--i:${i};--x:${(i * 97) % 720}px;--d:${(i % 7) * 0.13}"></i>`).join(''),
    css: `i{position:absolute;left:var(--x);top:calc((var(--t) + var(--d)) % 1 * 900px - 120px);width:2px;height:46px;background:linear-gradient(#7fd4ff,transparent);transform:rotate(14deg);opacity:.8}`,
  },
  wave: {
    html: Array.from({ length: 40 }, (_, i) => `<i style="--i:${i};--x:${i * 18}px;--o:${(i % 5) * 0.4}"></i>`).join(''),
    css: `i{position:absolute;left:var(--x);top:calc(360px + sin((var(--t) * 6.283) + var(--i) * .35) * 110px);width:10px;height:10px;border-radius:50%;background:#4ff0d0;box-shadow:0 0 14px #4ff0d0;opacity:calc(.4 + .5 * abs(sin((var(--t) * 6.283) + var(--i))))}`,
  },
  heart: {
    html: Array.from({ length: 7 }, (_, i) => `<i style="--i:${i}"></i>`).join(''),
    css: `i{position:absolute;left:50%;top:50%;width:calc(90px + var(--i) * 58px);height:calc(90px + var(--i) * 58px);margin:calc((90px + var(--i) * 58px) / -2);border:3px solid #ff6b9d;border-radius:50%;transform:scale(calc(.85 + .22 * sin(var(--t) * 6.283 - var(--i) * .4)));opacity:calc(.15 + .7 / (var(--i) + 1))}`,
  },
  firework: {
    html: Array.from({ length: 48 }, (_, i) => `<i style="--i:${i};--a:${(i / 48) * 360}deg;--r:${140 + (i % 7) * 28}px"></i>`).join(''),
    css: `i{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:#ffd166;box-shadow:0 0 10px #ff7b6b;transform:rotate(var(--a)) translateX(calc(var(--r) * var(--t))) scale(calc(1 - var(--t)));opacity:calc(1 - var(--t))}`,
  },
  code: {
    html: Array.from({ length: 36 }, (_, i) => `<i style="--i:${i};--c:${i % 6};--r:${Math.floor(i / 6)}"></i>`).join(''),
    css: `i{position:absolute;left:calc(80px + var(--c) * 96px);top:calc(80px + var(--r) * 96px);width:56px;height:56px;background:#5cff9d;opacity:calc(.1 + .8 * abs(sin((var(--t) * 6.283) + var(--i) * .6)));box-shadow:0 0 18px #2fd47a}`,
  },
  sun: {
    html: Array.from({ length: 9 }, (_, i) => `<i style="--i:${i}"></i>`).join(''),
    css: `i{position:absolute;left:50%;top:50%;width:80px;height:80px;margin:-40px;border:4px solid #ffd36b;border-radius:50%;transform:scale(calc(1 + ((var(--t) + var(--i) / 9) % 1) * 7));opacity:calc(1 - ((var(--t) + var(--i) / 9) % 1))}`,
  },
  geo: {
    html: Array.from({ length: 14 }, (_, i) => `<i style="--i:${i};--a:${(i / 14) * 360}deg"></i>`).join(''),
    css: `i{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px;background:#7c5cff;transform:rotate(var(--a)) translateX(190px) rotate(calc(var(--t) * 720deg));opacity:calc(.5 + .5 * abs(sin((var(--t) * 6.283) + var(--i)))}`,
  },
};

export function mockCode(prompt: string): AnimCode {
  const text = (prompt || '').trim().slice(0, LIMITS.maxPromptLen);
  const theme = pickTheme(text);
  const seed = hashPrompt(text || theme.id);
  const duration = 4000 + (seed % 3000);
  const label = text.replace(/[「」"'\n]/g, '').slice(0, 16) || theme.label;
  const body = BODIES[theme.id] ?? BODIES.geo;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
  .stage{position:relative;width:720px;height:720px;overflow:hidden;background:linear-gradient(135deg,${theme.from},${theme.to})}
  ${body.css}
  .cap{position:absolute;left:0;right:0;bottom:54px;text-align:center;color:#fff;font:600 30px system-ui,sans-serif;text-shadow:0 2px 18px #000}
  </style></head><body><div class="stage">${body.html}<div class="cap">${label}</div></div></body></html>`;

  return sanitizeCode({
    version: 1,
    title: `${theme.label} · ${label}`.slice(0, LIMITS.maxTitleLen),
    duration,
    fps: 30,
    width: 720,
    height: 720,
    background: { from: theme.from, to: theme.to, angle: 135 },
    caption: `${theme.hint} · 模板生成（未调用 Workers AI）`,
    code: html,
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
