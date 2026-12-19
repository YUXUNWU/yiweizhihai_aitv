import type { AnimCode } from '../shared/dsl.ts';
import { drawCode } from './codeRunner.ts';

/** 在沙箱里执行模型生成的 draw(ctx, t, W, H) 绘制一帧。 */
export async function drawFrame(ctx: CanvasRenderingContext2D, anim: AnimCode, progress: number): Promise<void> {
  try {
    await drawCode(anim.code, ctx, progress, anim.width, anim.height);
  } catch (e) {
    drawError(ctx, anim, e instanceof Error ? e.message : String(e));
  }
}

function drawError(ctx: CanvasRenderingContext2D, anim: AnimCode, reason: string): void {
  const { width: W, height: H } = anim;
  const bg = anim.background;
  if (typeof bg === 'string') {
    ctx.fillStyle = bg;
  } else {
    const a = (bg.angle * Math.PI) / 180;
    const r = Math.max(W, H) / 2;
    const g = ctx.createLinearGradient(W / 2 - Math.cos(a) * r, H / 2 - Math.sin(a) * r, W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r);
    g.addColorStop(0, bg.from);
    g.addColorStop(1, bg.to);
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ff6b7a';
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('代码执行失败', W / 2, H / 2 - 10);
  ctx.fillStyle = '#ffffff';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText(reason.slice(0, 48), W / 2, H / 2 + 30);
  ctx.fillStyle = '#9aa6c7';
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillText('已显示兜底画面', W / 2, H / 2 + 62);
}

/** 播放器：异步逐帧绘制，避免沙箱执行阻塞主界面 */
export class Player {
  private raf = 0;
  private t0 = 0;
  private pausedAt = 0;
  private busy = false;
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
    await this.draw(p);
    this.onTick(p);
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
