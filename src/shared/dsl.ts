/**
 * HTML 视频契约 —— 前后端唯一约定。
 *
 * 模型输出一份自包含 HTML 动画：内联 CSS / SVG / JS 均可。
 * 前端把 HTML 逐帧渲染到 Canvas，并用 MediaRecorder 录制成 WebM。
 */

export const CODE_VERSION = 1 as const;

export const LIMITS = {
  durationMin: 1000,
  durationMax: 20000,
  canvasMin: 360,
  canvasMax: 1080,
  maxCodeLen: 200000,
  maxTitleLen: 48,
  maxCaptionLen: 120,
  maxPromptLen: 400,
} as const;

export interface Gradient { from: string; to: string; angle: number }

export interface AnimCode {
  version: 1;
  title: string;
  duration: number;
  fps: 24 | 30 | 60;
  width: number;
  height: number;
  background: string | Gradient;
  caption: string;
  code: string;
}

export const DEFAULT_COLOR = '#7c5cff';
export const DEFAULT_BG = '#0b1020';

export function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isNaN(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

export function safeColor(v: unknown, fallback: string = DEFAULT_COLOR): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(v.trim())
    ? v.trim()
    : fallback;
}

export function safeText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
}

export function fallbackHtml(width: number, height: number, title: string): string {
  const t = JSON.stringify(title.slice(0, 20));
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
  .stage{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:#0b1020}
  .orb{position:absolute;left:50%;top:50%;width:120px;height:120px;margin:-60px;border-radius:50%;
    background:radial-gradient(circle at 35% 35%,#8affe0,#4fe0ff 45%,#7c5cff 100%);
    box-shadow:0 0 60px #4fe0ff;transform:rotate(calc(var(--t,0) * 360deg)) translateX(180px) scale(calc(0.7 + var(--t,0) * 0.6))}
  .cap{position:absolute;left:0;right:0;bottom:54px;text-align:center;color:#fff;font:600 30px system-ui,sans-serif}
  </style></head><body><div class="stage"><div class="orb"></div><div class="cap">${t}</div></div></body></html>`;
}

/** 把任意模型输出强制规整成合法 AnimCode。永不抛错。 */
export function sanitizeCode(raw: unknown, seedPrompt = ''): AnimCode {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const width = Math.round(clamp(o.width, LIMITS.canvasMin, LIMITS.canvasMax, 720));
  const height = Math.round(clamp(o.height, LIMITS.canvasMin, LIMITS.canvasMax, 720));
  const duration = Math.round(clamp(o.duration, LIMITS.durationMin, LIMITS.durationMax, 6000));
  const fpsRaw = clamp(o.fps, 24, 60, 30);
  const fps: 24 | 30 | 60 = fpsRaw >= 45 ? 60 : fpsRaw >= 27 ? 30 : 24;

  let background: string | Gradient = DEFAULT_BG;
  const bg = o.background;
  if (typeof bg === 'string') background = safeColor(bg, DEFAULT_BG);
  else if (bg && typeof bg === 'object') {
    const g = bg as Record<string, unknown>;
    background = {
      from: safeColor(g.from, DEFAULT_BG),
      to: safeColor(g.to, '#1b2450'),
      angle: clamp(g.angle, 0, 360, 135),
    };
  }

  const title = safeText(o.title, LIMITS.maxTitleLen) || safeText(seedPrompt, LIMITS.maxTitleLen) || '未命名动画';
  const caption = safeText(o.caption, LIMITS.maxCaptionLen);
  const rawCode = typeof o.code === 'string' ? o.code.trim().slice(0, LIMITS.maxCodeLen) : '';
  const code = rawCode && /<html[\s>]/i.test(rawCode) ? rawCode : fallbackHtml(width, height, title);

  return {
    version: CODE_VERSION,
    title,
    duration,
    fps,
    width,
    height,
    background,
    caption,
    code,
  };
}

/** 严格校验：空数组代表合法。 */
export function validateCode(d: unknown): string[] {
  const errs: string[] = [];
  if (!d || typeof d !== 'object') return ['动画不是对象'];
  const o = d as AnimCode;
  if (o.version !== CODE_VERSION) errs.push('version 不为 1');
  if (typeof o.title !== 'string' || !o.title) errs.push('title 缺失');
  if (!Number.isFinite(o.duration) || o.duration < LIMITS.durationMin || o.duration > LIMITS.durationMax) errs.push('duration 越界');
  if (![24, 30, 60].includes(o.fps)) errs.push('fps 非法');
  if (!Number.isFinite(o.width) || o.width < LIMITS.canvasMin || o.width > LIMITS.canvasMax) errs.push('width 越界');
  if (!Number.isFinite(o.height) || o.height < LIMITS.canvasMin || o.height > LIMITS.canvasMax) errs.push('height 越界');
  if (typeof o.code !== 'string' || !o.code) errs.push('html 缺失');
  else {
    if (o.code.length > LIMITS.maxCodeLen) errs.push('html 过长');
    if (!/<html[\s>]/i.test(o.code)) errs.push('html 格式非法');
  }
  return errs;
}

/** 归一化时间 → 毫秒 */
export function frameTime(dsl: AnimCode, progress: number): number {
  return Math.round(clamp(progress, 0, 1, 0) * dsl.duration);
}
