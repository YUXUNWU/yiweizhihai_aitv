import { sampleElement, type AnimDSL, type AnimElement, type Frame } from '../shared/dsl.ts';

/** 把 DSL 在归一化时间 progress 上画到 2D 上下文。纯解释执行，不 eval 任何代码。 */
export function drawFrame(ctx: CanvasRenderingContext2D, dsl: AnimDSL, progress: number): void {
  const { width: W, height: H } = dsl;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  paintBackground(ctx, dsl);
  for (const el of dsl.elements) {
    const f = sampleElement(el, progress);
    if (f.opacity <= 0.001 || f.scale <= 0.001) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, f.opacity));
    ctx.translate(f.x, f.y);
    ctx.rotate((f.rotate * Math.PI) / 180);
    ctx.scale(f.scale, f.scale);
    ctx.fillStyle = f.color;
    ctx.strokeStyle = f.color;
    if (el.glow) {
      ctx.shadowColor = f.color;
      ctx.shadowBlur = Math.min(60, el.size * 0.9);
    }
    paintShape(ctx, el, f);
    ctx.restore();
  }
  ctx.restore();
}

function paintBackground(ctx: CanvasRenderingContext2D, dsl: AnimDSL): void {
  const bg = dsl.background;
  if (typeof bg === 'string') {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, dsl.width, dsl.height);
    return;
  }
  const a = (bg.angle * Math.PI) / 180;
  const r = Math.max(dsl.width, dsl.height) / 2;
  const cx = dsl.width / 2, cy = dsl.height / 2;
  const g = ctx.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  g.addColorStop(0, bg.from);
  g.addColorStop(1, bg.to);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, dsl.width, dsl.height);
}

function paintShape(ctx: CanvasRenderingContext2D, el: AnimElement, f: Frame): void {
  const s = el.size;
  switch (el.kind) {
    case 'circle':
      ctx.beginPath(); ctx.arc(0, 0, s, 0, Math.PI * 2); ctx.fill();
      break;
    case 'ring':
      ctx.lineWidth = Math.max(2, s * 0.12);
      ctx.beginPath(); ctx.arc(0, 0, s, 0, Math.PI * 2); ctx.stroke();
      break;
    case 'rect': {
      const w = (el.w ?? s) / 2, h = (el.h ?? s) / 2;
      ctx.fillRect(-w, -h, w * 2, h * 2);
      break;
    }
    case 'line': {
      const w = (el.w ?? s * 0.12) / 2, h = (el.h ?? s * 3) / 2;
      ctx.fillRect(-w, -h, w * 2, h * 2);
      break;
    }
    case 'triangle':
      ctx.beginPath();
      ctx.moveTo(0, -s); ctx.lineTo(s * 0.87, s * 0.5); ctx.lineTo(-s * 0.87, s * 0.5);
      ctx.closePath(); ctx.fill();
      break;
    case 'star':
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI / 5) * i - Math.PI / 2;
        const rr = i % 2 === 0 ? s : s * 0.42;
        const x = Math.cos(ang) * rr, y = Math.sin(ang) * rr;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      break;
    case 'text':
      ctx.font = `600 ${Math.max(10, s)}px "WenQuanYi Micro Hei", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(el.text ?? '', 0, 0);
      break;
  }
}

/** 播放器：rAF 驱动，支持循环、暂停、seek */
export class Player {
  private raf = 0;
  private start = 0;
  private offset = 0;
  playing = false;
  loop = true;

  constructor(
    private ctx: CanvasRenderingContext2D,
    private getDsl: () => AnimDSL,
    private onTick: (p: number) => void = () => {},
  ) {}

  private frame = (now: number) => {
    if (!this.playing) return;
    const dsl = this.getDsl();
    const elapsed = now - this.start + this.offset;
    let p = elapsed / dsl.duration;
    if (p >= 1) {
      if (this.loop) { this.start = now; this.offset = 0; p = 0; }
      else { this.playing = false; p = 1; this.onTick(1); this.draw(1); return; }
    }
    this.draw(p);
    this.onTick(p);
    this.raf = requestAnimationFrame(this.frame);
  };

  private draw(p: number) { drawFrame(this.ctx, this.getDsl(), p); }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.start = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  pause(): void {
    if (!this.playing) return;
    this.offset += performance.now() - this.start;
    this.playing = false;
    cancelAnimationFrame(this.raf);
  }

  reset(): void {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.offset = 0;
    this.draw(0);
    this.onTick(0);
  }

  seek(p: number): void {
    const q = Math.min(1, Math.max(0, p));
    this.offset = q * this.getDsl().duration;
    if (this.playing) this.start = performance.now();
    this.draw(q);
    this.onTick(q);
  }
}
