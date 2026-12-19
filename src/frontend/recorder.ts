import type { AnimDSL } from '../shared/dsl.ts';
import { drawFrame } from './renderer.ts';

/** 取一个当前浏览器真正支持的 WebM MIME */
export function supportedMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

/**
 * 重新以确定性时间轴驱动 Canvas 并录制，导出与屏幕播放互不干扰。
 * 录制只在浏览器端发生，不吃 Workers AI / Worker 请求额度。
 */
export function recordAnimation(
  canvas: HTMLCanvasElement,
  dsl: AnimDSL,
  onProgress: (p: number) => void = () => {},
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const mime = supportedMime();
    if (!mime) { reject(new Error('当前浏览器不支持 MediaRecorder 录制，建议用安卓 Chrome 或桌面 Chrome')); return; }
    const ctx = canvas.getContext('2d');
    if (!ctx) { reject(new Error('无法获取 2D 上下文')); return; }

    let stream: MediaStream;
    try { stream = canvas.captureStream(dsl.fps); }
    catch { reject(new Error('canvas.captureStream 不可用')); return; }

    let rec: MediaRecorder;
    try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 }); }
    catch (e) { reject(e); return; }

    const chunks: BlobPart[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onerror = () => reject(new Error('录制过程出错'));
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: 'video/webm' }));
    };

    drawFrame(ctx, dsl, 0);
    rec.start(200);
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dsl.duration);
      drawFrame(ctx, dsl, p);
      onProgress(p);
      if (p < 1) requestAnimationFrame(step);
      else setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 120);
    };
    requestAnimationFrame(step);
  });
}
