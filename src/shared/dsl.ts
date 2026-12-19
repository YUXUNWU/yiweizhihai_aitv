/**
 * 代码模式契约 —— 前后端唯一的约定。
 *
 * 模型输出一段纯函数代码 draw(ctx, t, W, H)，前端在沙箱里执行它逐帧绘制。
 * 不再有几何图元 DSL；旧 DSL 作品不兼容。
 */

export const CODE_VERSION = 1 as const;

export const LIMITS = {
  durationMin: 1000,
  durationMax: 20000,
  canvasMin: 360,
  canvasMax: 1080,
  maxCodeLen: 20000,
  maxTitleLen: 48,
  maxCaptionLen: 120,
  maxPromptLen: 400,
} as const;

/** 静态禁止的能力：网络、宿主对象、动态执行、异步、非确定性随机 */
export const BANNED_TOKENS = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'import(', 'require(', 'importScripts',
  'self', 'window', 'document', 'globalThis', 'postMessage',
  'localStorage', 'sessionStorage', 'indexedDB', 'location', 'navigator',
  'eval', 'Function(', 'new Function', 'WebAssembly', 'SharedArrayBuffer', 'Atomics',
  'Worker', 'setTimeout', 'setInterval', 'Date(', 'Math.random',
] as const;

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

export function hasBannedToken(code: string): string | null {
  return BANNED_TOKENS.find((token) => code.includes(token)) ?? null;
}

export function fallbackCode(width: number, height: number, title: string): string {
  const t = JSON.stringify(title.slice(0, 20));
  return `function draw(ctx, t, W, H) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b1020');
  g.addColorStop(1, '#251a4a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const n = 18;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + t * Math.PI * 2;
    const x = W / 2 + Math.cos(a) * (90 + (i % 5) * 26);
    const y = H / 2 + Math.sin(a) * (90 + (i % 5) * 26);
    const k = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 + i);
    ctx.globalAlpha = 0.25 + k * 0.65;
    ctx.fillStyle = i % 2 ? '#7c5cff' : '#4fe0ff';
    ctx.beginPath();
    ctx.arc(x, y, 5 + k * 9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 28px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(${t}, W / 2, H - 60);
}`;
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
  const code = rawCode && !hasBannedToken(rawCode) && rawCode.includes('function draw')
    ? rawCode
    : fallbackCode(width, height, title);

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
  if (typeof o.code !== 'string' || !o.code) errs.push('code 缺失');
  else {
    if (o.code.length > LIMITS.maxCodeLen) errs.push('code 过长');
    const banned = hasBannedToken(o.code);
    if (banned) errs.push(`code 含禁止能力: ${banned}`);
    if (!o.code.includes('function draw')) errs.push('code 未定义 draw 函数');
  }
  return errs;
}

/** 归一化时间 → 毫秒 */
export function frameTime(dsl: AnimCode, progress: number): number {
  return Math.round(clamp(progress, 0, 1, 0) * dsl.duration);
}
