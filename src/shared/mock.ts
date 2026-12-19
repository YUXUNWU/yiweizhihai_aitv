/**
 * 离线模板生成器。
 * 用途：① 本地 wrangler dev 不开 remote AI、不消耗 Neurons；② Workers AI 额度耗尽/模型报错时兜底；
 *      ③ 测试与演示。输出同样经过 sanitizeDSL，保证与 AI 产物同构。
 */
import { LIMITS, sanitizeDSL, type AnimDSL, type Keyframe } from './dsl.ts';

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
  { id: 'rain', label: '雨夜', hint: '雨丝穿过霓虹', keywords: ['雨', '雨夜', '水滴', 'rain', '水滴', '涟漪'], from: '#0a1024', to: '#16324a', palette: ['#7fd4ff', '#4f9bff', '#b6e7ff', '#ffffff'] },
  { id: 'wave', label: '波浪', hint: '光点随波起伏', keywords: ['波浪', '海', '水波', '流', 'wave', 'ocean', '正弦'], from: '#04121c', to: '#0b4a5a', palette: ['#4ff0d0', '#8affe0', '#23b8c8', '#ffffff'] },
  { id: 'heart', label: '心跳', hint: '呼吸般的缩放', keywords: ['心', '心跳', '爱', '呼吸', 'heart', 'pulse', '脉动'], from: '#1b0713', to: '#5a1234', palette: ['#ff6b9d', '#ff9ec4', '#ffd1e0', '#ffffff'] },
  { id: 'firework', label: '绽放', hint: '粒子向外炸开', keywords: ['烟花', '绽放', '爆炸', '粒子', 'firework', 'burst', '庆祝'], from: '#0b0718', to: '#3a1250', palette: ['#ffd166', '#ff7b6b', '#8affc1', '#7fb2ff'] },
  { id: 'code', label: '代码流', hint: '矩阵脉冲闪烁', keywords: ['代码', '编程', '程序', '电路', '矩阵', 'code', 'matrix', '数据'], from: '#04120d', to: '#0a3a25', palette: ['#5cff9d', '#b6ffcf', '#2fd47a', '#ffffff'] },
  { id: 'sun', label: '日出', hint: '光环层层扩散', keywords: ['太阳', '日出', '光', '圈', '扩散', 'sun', 'ring', '光环'], from: '#1a0b06', to: '#7a2f10', palette: ['#ffd36b', '#ff9a4d', '#ffe9b0', '#ffffff'] },
  { id: 'geo', label: '几何', hint: '默认：几何体旋转编排', keywords: [], from: '#0b1020', to: '#251a4a', palette: ['#7c5cff', '#4fe0ff', '#ff77c8', '#ffd166'] },
];

/** 由提示词匹配主题；无匹配落默认几何主题 */
export function pickTheme(prompt: string): Theme {
  const p = (prompt || '').toLowerCase();
  for (const t of THEMES) {
    if (t.id === 'geo') continue;
    if (t.keywords.some((k) => p.includes(k.toLowerCase()))) return t;
  }
  return THEMES[THEMES.length - 1];
}

/** 字符串 → 32 位种子，保证同一句提示词每次得到同一支动画 */
export function hashPrompt(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let x = seed || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

const at = (...pairs: [number, Partial<Keyframe>][]): Keyframe[] =>
  pairs.map(([t, rest]) => ({ t, ...rest }));

/** 生成一支完整动画。纯函数、确定性、不联网。 */
export function mockDSL(prompt: string): AnimDSL {
  const text = (prompt || '').trim().slice(0, LIMITS.maxPromptLen);
  const theme = pickTheme(text);
  const r = rng(hashPrompt(text || theme.id));
  const W = 720, H = 720, D = 5000;
  const duration = 4000 + Math.floor(r() * 3000);
  const palette = theme.palette;
  const color = () => palette[Math.floor(r() * palette.length)];
  const els: Record<string, unknown>[] = [];

  const count = theme.id === 'geo' ? 9 : 22;

  for (let i = 0; i < count; i++) {
    const u = i / count;
    const cx = W * (0.12 + r() * 0.76);
    const cy = H * (0.12 + r() * 0.76);
    const size = 8 + r() * 34;
    const c = color();
    const delay = Math.min(0.85, u * 0.55 + r() * 0.12);

    if (theme.id === 'rain') {
      els.push({
        kind: 'line', color: c, size: 2 + r() * 3, w: 2 + r() * 3, h: 30 + r() * 70,
        x: cx, y: -60 - r() * 300, glow: true, ease: 'linear',
        keys: at([0, { y: -100 - r() * 300, opacity: 0 }], [delay, { opacity: 0.9 }], [1, { y: H + 120, opacity: 0 }]),
      });
    } else if (theme.id === 'firework') {
      const ang = (i / count) * Math.PI * 2;
      const dist = 160 + r() * 190;
      els.push({
        kind: 'circle', color: c, size: 5 + r() * 9, x: W / 2, y: H / 2, glow: true, ease: 'easeOut',
        keys: at([0, { scale: 0.1, opacity: 0 }], [0.12, { opacity: 1 }], [0.75, { x: W / 2 + Math.cos(ang) * dist, y: H / 2 + Math.sin(ang) * dist, scale: 1.6 }], [1, { opacity: 0, scale: 0.3 }]),
      });
    } else if (theme.id === 'wave') {
      els.push({
        kind: 'circle', color: c, size: 6 + r() * 12, x: u * W, y: H / 2, glow: true, ease: 'easeInOut',
        keys: at([0, { y: H / 2, opacity: 0 }], [delay, { opacity: 1 }], [0.6, { y: H / 2 - (90 + r() * 90) }], [1, { y: H / 2, opacity: 0 }]),
      });
    } else if (theme.id === 'heart') {
      els.push({
        kind: 'ring', color: c, size: 40 + i * 18, x: W / 2, y: H / 2, glow: true, ease: 'easeInOut',
        keys: at([0, { scale: 0.82, opacity: 0 }], [0.25 + delay * 0.2, { scale: 1.06, opacity: 0.9 }], [0.62, { scale: 0.88 }], [1, { scale: 1.12, opacity: 0 }]),
      });
    } else if (theme.id === 'sun') {
      els.push({
        kind: 'ring', color: c, size: 30 + i * 12, x: W / 2, y: H / 2, glow: true, ease: 'easeOut',
        keys: at([0, { scale: 0.2, opacity: 0 }], [delay, { opacity: 0.85 }], [1, { scale: 1.9, opacity: 0 }]),
      });
    } else if (theme.id === 'code') {
      const gx = (i % 6), gy = Math.floor(i / 6);
      els.push({
        kind: 'rect', color: c, size: 18, w: 26 + r() * 24, h: 26 + r() * 24,
        x: W * 0.2 + gx * 66, y: H * 0.2 + gy * 66, glow: r() > 0.5, ease: 'easeInOut',
        keys: at([0, { opacity: 0, scale: 0.6 }], [delay, { opacity: 1, scale: 1 }], [0.7, { opacity: 0.35 }], [1, { opacity: 0, scale: 0.8 }]),
      });
    } else if (theme.id === 'star') {
      els.push({
        kind: 'star', color: c, size: 5 + r() * 14, x: cx, y: cy, glow: true, ease: 'easeInOut',
        keys: at([0, { opacity: 0, scale: 0.3 }], [delay, { opacity: 1, scale: 1 }], [0.75, { rotate: 180, scale: 0.7 }], [1, { opacity: 0, scale: 0.3 }]),
      });
    } else {
      const kind = (['circle', 'rect', 'triangle', 'star', 'ring'] as const)[i % 5];
      const ang = (i / count) * Math.PI * 2;
      els.push({
        kind, color: c, size: 18 + r() * 30,
        x: W / 2 + Math.cos(ang) * 170, y: H / 2 + Math.sin(ang) * 170,
        glow: i % 2 === 0, ease: (['easeInOut', 'elastic', 'bounce'] as const)[i % 3],
        keys: at([0, { opacity: 0, scale: 0.3, rotate: 0 }], [delay, { opacity: 1, scale: 1 }], [0.7, { rotate: 180 + ang * 40 }], [1, { opacity: 0, scale: 0.4, rotate: 360 }]),
      });
    }
  }

  // 标题文字层：文本只进 Canvas fillText，不产生任何 HTML 注入面
  const label = text.replace(/[「」"'\n]/g, '').slice(0, 16) || theme.label;
  els.push({
    kind: 'text', text: label, color: '#ffffff', size: 34,
    x: W / 2, y: H - 78, ease: 'easeOut', glow: false,
    keys: at([0, { opacity: 0, y: H - 50 }], [0.2, { opacity: 0.92, y: H - 78 }], [0.85, { opacity: 0.92 }], [1, { opacity: 0, y: H - 100 }]),
  });

  return sanitizeDSL({
    version: 1,
    title: `${theme.label} · ${label}`.slice(0, LIMITS.maxTitleLen),
    duration,
    fps: 30,
    width: W,
    height: H,
    background: { from: theme.from, to: theme.to, angle: 135 },
    caption: `${theme.hint} · 模板生成（未调用 Workers AI）`,
    elements: els,
  }, text);
}

/** 温度/心情 → 建议提示词，前端"灵感"按钮用 */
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
