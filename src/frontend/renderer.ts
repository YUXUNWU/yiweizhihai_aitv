import { toCanvas } from 'html-to-image';
import type { AnimCode } from '../shared/dsl.ts';

let host: HTMLDivElement | null = null;
let shadow: ShadowRoot | null = null;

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

/** 把模型生成的 HTML 在 --t 时刻渲染到 Canvas。支持 CSS 变量与内联 JS renderFrame(t, frame)。 */
export async function drawFrame(ctx: CanvasRenderingContext2D, anim: AnimCode, progress: number): Promise<void> {
  try {
    const { host: h, shadow: s } = getHost();
    h.style.width = `${anim.width}px`;
    h.style.height = `${anim.height}px`;
    s.innerHTML = htmlToFragment(anim.code);
    // 执行内联脚本（供 Remotion 风格的 JS 帧函数使用），并提供全局 stage（ShadowRoot）
    (window as unknown as { stage?: ShadowRoot }).stage = s;
    for (const old of Array.from(s.querySelectorAll('script'))) {
      const ns = document.createElement('script');
      const type = old.getAttribute('type');
      if (type) ns.setAttribute('type', type);
      ns.textContent = old.textContent ?? '';
      old.replaceWith(ns);
    }
    const totalFrames = Math.max(1, Math.round((anim.duration / 1000) * anim.fps));
    const frame = Math.round(progress * totalFrames);
    h.style.setProperty('--t', String(progress));
    h.style.setProperty('--frame', String(frame));
    const render = (window as unknown as { renderFrame?: (t: number, frame: number) => void }).renderFrame;
    if (typeof render === 'function') {
      try { render(progress, frame); } catch { /* 脚本错误不影响出帧 */ }
    }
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
