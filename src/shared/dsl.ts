/**
 * 动画 DSL —— 前后端唯一的契约。
 *
 * 设计要点：LLM 只产出声明式 JSON，绝不产出可执行代码。
 * 前端用 Canvas 2D 解释执行，天然免疫 eval / XSS 注入，且可校验、可入库、可复现。
 */

export const DSL_VERSION = 1 as const;

export const LIMITS = {
  durationMin: 1000,
  durationMax: 20000,
  canvasMin: 360,
  canvasMax: 1080,
  maxElements: 40,
  maxKeyframes: 12,
  maxTextLen: 80,
  maxTitleLen: 48,
  maxCaptionLen: 120,
  maxPromptLen: 400,
} as const;

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'bounce' | 'elastic';
export type ShapeKind = 'circle' | 'rect' | 'triangle' | 'star' | 'text' | 'line' | 'ring';

export const EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bounce', 'elastic'];
export const KINDS: ShapeKind[] = ['circle', 'rect', 'triangle', 'star', 'text', 'line', 'ring'];

export interface Keyframe {
  t: number;
  x?: number;
  y?: number;
  scale?: number;
  rotate?: number;
  opacity?: number;
  color?: string;
}

export interface AnimElement {
  id: string;
  kind: ShapeKind;
  text?: string;
  color: string;
  size: number;
  w?: number;
  h?: number;
  x: number;
  y: number;
  rotate: number;
  opacity: number;
  scale: number;
  glow: boolean;
  ease: Easing;
  keys: Keyframe[];
}

export interface Gradient { from: string; to: string; angle: number }

export interface AnimDSL {
  version: 1;
  title: string;
  duration: number;
  fps: number;
  width: number;
  height: number;
  background: string | Gradient;
  caption: string;
  elements: AnimElement[];
}

export interface Frame {
  x: number;
  y: number;
  scale: number;
  rotate: number;
  opacity: number;
  color: string;
}

export const DEFAULT_COLOR = '#7c5cff';
export const DEFAULT_BG = '#0b1020';

/* ------------------------------ 基础工具 ------------------------------ */

export function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isNaN(n)) return fallback; // 非数值 / undefined / NaN → 回退
  return Math.min(hi, Math.max(lo, n)); // ±Infinity 交给夹紧自然落到边界
}

export function safeColor(v: unknown, fallback: string = DEFAULT_COLOR): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(v.trim())
    ? v.trim()
    : fallback;
}

export function safeText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  // 去掉控制字符；文本只进 fillText / textContent，不进 innerHTML
  return v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
}

export function easingFn(name: Easing): (p: number) => number {
  switch (name) {
    case 'easeIn': return (p) => p * p;
    case 'easeOut': return (p) => 1 - (1 - p) * (1 - p);
    case 'easeInOut': return (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
    case 'bounce': return (p) => {
      const n = 7.5625, d = 2.75;
      if (p < 1 / d) return n * p * p;
      if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
      if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
      return n * (p -= 2.625 / d) * p + 0.984375;
    };
    case 'elastic': return (p) => (p === 0 || p === 1 ? p : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * (2 * Math.PI) / 3) + 1);
    default: return (p) => p;
  }
}

/* ------------------------------ 规整与校验 ------------------------------ */

/** 把任意 LLM 输出强制规整成合法 DSL。永不抛错，最差退化为单元素动画。 */
export function sanitizeDSL(raw: unknown, seedPrompt = ''): AnimDSL {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const width = Math.round(clamp(o.width, LIMITS.canvasMin, LIMITS.canvasMax, 720));
  const height = Math.round(clamp(o.height, LIMITS.canvasMin, LIMITS.canvasMax, 720));
  const duration = Math.round(clamp(o.duration, LIMITS.durationMin, LIMITS.durationMax, 5000));
  const fps = clamp(o.fps, 24, 60, 30) >= 45 ? 60 : clamp(o.fps, 24, 60, 30) >= 27 ? 30 : 24;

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

  const rawEls = Array.isArray(o.elements) ? o.elements.slice(0, LIMITS.maxElements) : [];
  const elements = rawEls.map((e, i) => sanitizeElement(e, i, duration, width, height));

  if (!elements.length) elements.push(fallbackElement(width, height));

  return {
    version: DSL_VERSION,
    title,
    duration,
    fps,
    width,
    height,
    background,
    caption,
    elements,
  };
}

function fallbackElement(width: number, height: number): AnimElement {
  return {
    id: 'e0', kind: 'circle', color: DEFAULT_COLOR, size: Math.min(width, height) * 0.12,
    x: width / 2, y: height / 2, rotate: 0, opacity: 1, scale: 1, glow: true,
    ease: 'easeInOut',
    keys: [
      { t: 0, scale: 0.4, opacity: 0 },
      { t: 0.5, scale: 1.3, opacity: 1 },
      { t: 1, scale: 0.4, opacity: 0 },
    ],
  };
}

function sanitizeElement(raw: unknown, index: number, duration: number, width: number, height: number): AnimElement {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kind = KINDS.includes(o.kind as ShapeKind) ? (o.kind as ShapeKind) : 'circle';
  const ease = EASINGS.includes(o.ease as Easing) ? (o.ease as Easing) : 'easeInOut';
  const base: AnimElement = {
    id: `e${index}`,
    kind,
    color: safeColor(o.color, DEFAULT_COLOR),
    size: clamp(o.size, 4, Math.max(width, height), Math.min(width, height) * 0.1),
    x: clamp(o.x, -width, width * 2, width / 2),
    y: clamp(o.y, -height, height * 2, height / 2),
    rotate: clamp(o.rotate, -1440, 1440, 0),
    opacity: clamp(o.opacity, 0, 1, 1),
    scale: clamp(o.scale, 0.01, 8, 1),
    glow: Boolean(o.glow),
    ease,
    keys: [],
  };
  if (kind === 'text') base.text = safeText(o.text, LIMITS.maxTextLen) || '·';
  if (kind === 'rect' || kind === 'line') {
    base.w = clamp(o.w, 2, width * 2, base.size);
    base.h = clamp(o.h, 2, height * 2, base.size);
  }

  const rawKeys = Array.isArray(o.keys) ? o.keys.slice(0, LIMITS.maxKeyframes) : [];
  const seen = new Set<number>();
  const keys: Keyframe[] = [];
  for (const k of rawKeys) {
    if (!k || typeof k !== 'object') continue;
    const ko = k as Record<string, unknown>;
    // t 接受 0..1 归一化时间或 0..duration 毫秒，统一成 0..1
    let t = typeof ko.t === 'number' && Number.isFinite(ko.t) ? ko.t : 0;
    if (t > 1) t = t / duration;
    t = Math.min(1, Math.max(0, t));
    const key = Math.round(t * 1000) / 1000;
    if (seen.has(key)) continue;
    seen.add(key);
    const kf: Keyframe = { t: key };
    if (ko.x !== undefined) kf.x = clamp(ko.x, -width, width * 2, base.x);
    if (ko.y !== undefined) kf.y = clamp(ko.y, -height, height * 2, base.y);
    if (ko.scale !== undefined) kf.scale = clamp(ko.scale, 0.01, 8, base.scale);
    if (ko.rotate !== undefined) kf.rotate = clamp(ko.rotate, -1440, 1440, base.rotate);
    if (ko.opacity !== undefined) kf.opacity = clamp(ko.opacity, 0, 1, base.opacity);
    if (ko.color !== undefined) kf.color = safeColor(ko.color, base.color);
    keys.push(kf);
  }
  keys.sort((a, b) => a.t - b.t);
  if (!keys.length) keys.push({ t: 0 }, { t: 1 });
  if (keys[0].t > 0) keys.unshift({ t: 0 });
  if (keys[keys.length - 1].t < 1) keys.push({ t: 1 });
  base.keys = keys;
  return base;
}

/** 严格校验：返回错误列表，空数组代表合法。用于测试与入库前复核。 */
export function validateDSL(d: unknown): string[] {
  const errs: string[] = [];
  if (!d || typeof d !== 'object') return ['DSL 不是对象'];
  const o = d as AnimDSL;
  if (o.version !== DSL_VERSION) errs.push('version 不为 1');
  if (typeof o.title !== 'string' || !o.title) errs.push('title 缺失');
  if (!Number.isFinite(o.duration) || o.duration < LIMITS.durationMin || o.duration > LIMITS.durationMax) errs.push('duration 越界');
  if (![24, 30, 60].includes(o.fps)) errs.push('fps 非法');
  if (!Number.isFinite(o.width) || o.width < LIMITS.canvasMin || o.width > LIMITS.canvasMax) errs.push('width 越界');
  if (!Number.isFinite(o.height) || o.height < LIMITS.canvasMin || o.height > LIMITS.canvasMax) errs.push('height 越界');
  if (!Array.isArray(o.elements) || !o.elements.length || o.elements.length > LIMITS.maxElements) errs.push('elements 数量非法');
  const ids = new Set<string>();
  for (const e of (o.elements ?? [])) {
    if (ids.has(e.id)) errs.push(`元素 id 重复: ${e.id}`);
    ids.add(e.id);
    if (!KINDS.includes(e.kind)) errs.push(`元素 ${e.id} kind 非法`);
    if (!EASINGS.includes(e.ease)) errs.push(`元素 ${e.id} ease 非法`);
    if (e.keys.length > LIMITS.maxKeyframes) errs.push(`元素 ${e.id} 关键帧过多`);
    if (e.keys[0]?.t !== 0 || e.keys[e.keys.length - 1]?.t !== 1) errs.push(`元素 ${e.id} 关键帧未覆盖 0..1`);
    for (let i = 1; i < e.keys.length; i++) if (e.keys[i].t <= e.keys[i - 1].t) errs.push(`元素 ${e.id} 关键帧时间非递增`);
    if (e.opacity < 0 || e.opacity > 1) errs.push(`元素 ${e.id} opacity 越界`);
  }
  return errs;
}

/* ------------------------------ 关键帧插值 ------------------------------ */

interface ResolvedFrame extends Frame { t: number }

function resolveFrames(el: AnimElement): ResolvedFrame[] {
  const baseline: Frame = {
    x: el.x, y: el.y, scale: el.scale, rotate: el.rotate, opacity: el.opacity, color: el.color,
  };
  let prev: Frame = { ...baseline };
  return el.keys.map((k) => {
    const next: Frame = {
      x: k.x ?? prev.x,
      y: k.y ?? prev.y,
      scale: k.scale ?? prev.scale,
      rotate: k.rotate ?? prev.rotate,
      opacity: k.opacity ?? prev.opacity,
      color: k.color ?? prev.color,
    };
    prev = next;
    return { t: k.t, ...next };
  });
}

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

/** 取元素在归一化时间 t（0..1）上的属性。纯函数，可在 Node 中单测。 */
export function sampleElement(el: AnimElement, t: number): Frame {
  const frames = resolveFrames(el);
  const p = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  if (p <= frames[0].t) return strip(frames[0]);
  const last = frames[frames.length - 1];
  if (p >= last.t) return strip(last);
  let i = 0;
  while (i < frames.length - 1 && frames[i + 1].t < p) i++;
  const a = frames[i], b = frames[i + 1];
  const span = b.t - a.t;
  const local = span <= 0 ? 0 : (p - a.t) / span;
  const e = easingFn(el.ease)(local);
  // bounce / elastic 会过冲，坐标与旋转保留过冲感，但 alpha 与 scale 必须夹紧
  return bound({
    x: lerp(a.x, b.x, e),
    y: lerp(a.y, b.y, e),
    scale: lerp(a.scale, b.scale, e),
    rotate: lerp(a.rotate, b.rotate, e),
    opacity: lerp(a.opacity, b.opacity, e),
    color: e < 0.5 ? a.color : b.color,
  });
}

function bound(f: Frame): Frame {
  return { ...f, scale: Math.max(0.001, f.scale), opacity: Math.min(1, Math.max(0, f.opacity)) };
}

function strip(f: ResolvedFrame): Frame {
  return bound({ x: f.x, y: f.y, scale: f.scale, rotate: f.rotate, opacity: f.opacity, color: f.color });
}

/** 归一化时间 → 毫秒 */
export function frameTime(dsl: AnimDSL, progress: number): number {
  return Math.round(clamp(progress, 0, 1, 0) * dsl.duration);
}
