import { toCanvas } from 'html-to-image';
import type { AnimCode } from '../shared/dsl.ts';

let host: HTMLDivElement | null = null;
let shadow: ShadowRoot | null = null;
let preparedKey = '';

function getHost(): { host: HTMLDivElement; shadow: ShadowRoot } {
  if (!host || !shadow) {
    host = document.createElement('div');
    host.id = 'anim-html-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:720px;pointer-events:none;z-index:-1;';
    shadow = host.attachShadow({ mode: 'open' });
    document.body.appendChild(host);
  }
  return { host, shadow };
}

function htmlToFragment(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const styles = Array.from(doc.querySelectorAll('style')).map((s) => s.outerHTML).join('');
  return `${styles}<div class="html-stage-wrap">${doc.body.innerHTML}</div>`;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 在隔离的舞台环境中执行模型脚本 / renderFrame：
 * - document.getElementById / querySelector / querySelectorAll 优先查询 ShadowRoot
 * - 禁用 requestAnimationFrame / setTimeout / setInterval，避免异步更新破坏逐帧确定性
 * - Math.random 替换为固定种子伪随机，同一帧可复现
 */
function runInStageContext<T>(root: ShadowRoot, seed: number, fn: () => T): T {
  const w = window as unknown as Record<string, any>;
  const origById = document.getElementById.bind(document);
  const origQS = document.querySelector.bind(document);
  const origQSA = document.querySelectorAll.bind(document);
  const origRAF = w.requestAnimationFrame;
  const origCAF = w.cancelAnimationFrame;
  const origST = w.setTimeout;
  const origSI = w.setInterval;
  const origRandom = Math.random;

  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  (document as unknown as Record<string, any>).getElementById = (id: string) =>
    root.getElementById(id) ?? origById(id);
  (document as unknown as Record<string, any>).querySelector = (sel: string) =>
    root.querySelector(sel) ?? origQS(sel);
  (document as unknown as Record<string, any>).querySelectorAll = (sel: string) => {
    const found = root.querySelectorAll(sel);
    return found.length ? found : origQSA(sel);
  };
  w.requestAnimationFrame = () => 0;
  w.cancelAnimationFrame = () => {};
  w.setTimeout = () => 0;
  w.setInterval = () => 0;
  Math.random = rng;

  try {
    return fn();
  } finally {
    (document as unknown as Record<string, any>).getElementById = origById;
    (document as unknown as Record<string, any>).querySelector = origQS;
    (document as unknown as Record<string, any>).querySelectorAll = origQSA;
    w.requestAnimationFrame = origRAF;
    w.cancelAnimationFrame = origCAF;
    w.setTimeout = origST;
    w.setInterval = origSI;
    Math.random = origRandom;
  }
}

/** 注入 HTML 并执行内联脚本一次（保留脚本内部状态，避免每帧重置与随机闪烁） */
function prepareStage(root: ShadowRoot, anim: AnimCode, key: string): void {
  preparedKey = key;
  root.innerHTML = htmlToFragment(anim.code);
  (window as unknown as { stage?: ShadowRoot }).stage = root;
  const scripts = Array.from(root.querySelectorAll('script'));
  if (!scripts.length) return;
  const seed = hashString(anim.code) ^ 0x9e3779b9;
  runInStageContext(root, seed, () => {
    for (const sc of scripts) {
      const code = sc.textContent ?? '';
      sc.remove();
      if (!code.trim()) continue;
      try {
        // 用 Function 执行内联脚本（Shadow DOM 中直接插入 script 节点行为不一致）
        new Function(code).call(window);
      } catch { /* 单个脚本错误不影响出帧 */ }
    }
  });
}

/** 把模型生成的 HTML 在 --t 时刻渲染到 Canvas。支持 CSS 变量与内联 JS renderFrame(t, frame)。 */
export async function drawFrame(ctx: CanvasRenderingContext2D, anim: AnimCode, progress: number): Promise<void> {
  try {
    const { host: h, shadow: s } = getHost();
    h.style.width = `${anim.width}px`;
    h.style.height = `${anim.height}px`;

    const key = `${anim.width}x${anim.height}:${anim.code}`;
    if (preparedKey !== key) prepareStage(s, anim, key);

    const totalFrames = Math.max(1, Math.round((anim.duration / 1000) * anim.fps));
    const frame = Math.round(progress * totalFrames);
    h.style.setProperty('--t', String(progress));
    h.style.setProperty('--frame', String(frame));

    runInStageContext(s, hashString(anim.code), () => {
      const render = (window as unknown as { renderFrame?: (t: number, frame: number) => void }).renderFrame;
      if (typeof render === 'function') {
        try { render(progress, frame); } catch { /* 脚本错误不影响出帧 */ }
      }
    });

    const canvas = await toCanvas(h, {
      width: anim.width,
      height: anim.height,
      pixelRatio: 1,
      cacheBust: true,
      skipFonts: true,
    });
    ctx.clearRect(0, 0, anim.width, anim.height);
    ctx.drawImage(canvas, 0, 0);
  } catch (e) {
    drawError(ctx, anim, e instanceof Error ? e.message : String(e));
  }
}

function drawError(ctx: CanvasRenderingContext2D, anim: AnimCode, reason: string): void {
  const { width: W, height: H } = anim;
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ff6b7a';
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('HTML 渲染失败', W / 2, H / 2 - 10);
  ctx.fillStyle = '#ffffff';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText(reason.slice(0, 48), W / 2, H / 2 + 30);
}

/** 播放器：HTML 渲染较重，限制到 12fps。 */
export class Player {
  private raf = 0;
  private t0 = 0;
  private pausedAt = 0;
  private busy = false;
  private lastDraw = 0;
  playing = false;

  constructor(
    private ctx: CanvasRenderingContext2D,
    private getAnim: () => AnimCode,
    private onTick: (p: number) => void,
  ) {}

  private async draw(p: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { await drawFrame(this.ctx, this.getAnim(), p); }
    finally { this.busy = false; }
  }

  private frame = async (now: number): Promise<void> => {
    if (!this.playing) return;
    const d = this.getAnim();
    const p = ((now - this.t0) % d.duration) / d.duration;
    if (now - this.lastDraw > 1000 / 12) {
      this.lastDraw = now;
      await this.draw(p);
      this.onTick(p);
    }
    if (this.playing) this.raf = requestAnimationFrame(this.frame);
  };

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.t0 = performance.now() - this.pausedAt;
    this.raf = requestAnimationFrame(this.frame);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.pausedAt = (performance.now() - this.t0) % this.getAnim().duration;
  }

  reset(): void {
    cancelAnimationFrame(this.raf);
    this.playing = false;
    this.pausedAt = 0;
    void this.draw(0);
    this.onTick(0);
  }

  seek(q: number): void {
    const p = Math.min(1, Math.max(0, q));
    this.pausedAt = p * this.getAnim().duration;
    void this.draw(p);
    this.onTick(p);
  }
}
