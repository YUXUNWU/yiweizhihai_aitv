import type { AnimCode } from '../shared/dsl.ts';
import { drawFrame } from './renderer.ts';

/** 把 HTML 动画逐帧渲染并录制成 WebM。纯本地，不上传。 */
export async function recordHtmlVideo(anim: AnimCode, onProgress?: (p: number) => void): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = anim.width;
  canvas.height = anim.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D');

  const fps = 12;
  const frames = Math.max(12, Math.round((anim.duration / 1000) * fps));
  const stream = canvas.captureStream(fps);
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) throw new Error('当前浏览器不支持 MediaRecorder WebM 录制');

  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });

  await drawFrame(ctx, anim, 0);
  recorder.start();
  for (let i = 0; i < frames; i++) {
    const p = i / (frames - 1);
    await drawFrame(ctx, anim, p);
    onProgress?.(p);
    await new Promise((r) => setTimeout(r, 1000 / fps));
  }
  recorder.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  return new Blob(chunks, { type: 'video/webm' });
}
