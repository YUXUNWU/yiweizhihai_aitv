import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { AnimCode } from '../shared/dsl.ts';
import { drawFrame } from './renderer.ts';

export interface VideoResult {
  blob: Blob;
  mime: string;
  ext: 'mp4' | 'webm';
}

const FPS = 15;

function frameCount(anim: AnimCode): number {
  return Math.max(FPS, Math.round((anim.duration / 1000) * FPS));
}

/** 首选：WebCodecs H.264 + mp4-muxer，逐帧离线渲染出真 MP4。 */
async function encodeMp4(anim: AnimCode, ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, onProgress?: (p: number) => void): Promise<Blob | null> {
  const VE = (globalThis as unknown as { VideoEncoder?: typeof VideoEncoder }).VideoEncoder;
  const VF = (globalThis as unknown as { VideoFrame?: typeof VideoFrame }).VideoFrame;
  if (typeof VE !== 'function' || typeof VF !== 'function') return null;

  const codecs = ['avc1.42001f', 'avc1.4d0028', 'avc1.640028', 'avc1.42E01E'];
  const width = anim.width;
  const height = anim.height;
  if (width % 2 || height % 2) return null;

  let chosen: string | null = null;
  for (const codec of codecs) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec, width, height, bitrate: 3_000_000, framerate: FPS, avc: { format: 'avc' },
      });
      if (support.supported) { chosen = codec; break; }
    } catch { /* try next */ }
  }
  if (!chosen) return null;

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: FPS },
    fastStart: 'in-memory',
  });
  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encodeError = e instanceof Error ? e : new Error(String(e)); },
  });
  encoder.configure({
    codec: chosen, width, height, bitrate: 3_000_000, framerate: FPS, latencyMode: 'quality', avc: { format: 'avc' },
  });

  const frames = frameCount(anim);
  const frameDur = Math.round(1_000_000 / FPS);
  for (let i = 0; i < frames; i++) {
    if (encodeError) throw encodeError;
    const p = frames > 1 ? i / (frames - 1) : 0;
    await drawFrame(ctx, anim, p);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1_000_000 / FPS), duration: frameDur });
    encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 10));
    onProgress?.(p);
  }
  await encoder.flush();
  encoder.close();
  if (encodeError) throw encodeError;
  muxer.finalize();
  const buf = (muxer.target as ArrayBufferTarget).buffer;
  if (!buf || !buf.byteLength) return null;
  return new Blob([buf], { type: 'video/mp4' });
}

/** 次选：MediaRecorder 直接录 video/mp4（Safari / 旧版 Chrome）。 */
async function recordMp4Fallback(anim: AnimCode, ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, onProgress?: (p: number) => void): Promise<Blob | null> {
  if (typeof MediaRecorder === 'undefined') return null;
  const mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.42001f', 'video/mp4;codecs=avc1', 'video/mp4']
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) return null;

  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  const frames = frameCount(anim);
  await drawFrame(ctx, anim, 0);
  recorder.start();
  for (let i = 0; i < frames; i++) {
    const p = frames > 1 ? i / (frames - 1) : 0;
    await drawFrame(ctx, anim, p);
    onProgress?.(p);
    await new Promise((r) => setTimeout(r, 1000 / FPS));
  }
  recorder.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  return new Blob(chunks, { type: 'video/mp4' });
}

/** 兜底：WebM（仅当浏览器完全不支持 H.264 MP4 编码时）。 */
async function recordWebmFallback(anim: AnimCode, ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, onProgress?: (p: number) => void): Promise<Blob | null> {
  if (typeof MediaRecorder === 'undefined') return null;
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) return null;

  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  const frames = frameCount(anim);
  await drawFrame(ctx, anim, 0);
  recorder.start();
  for (let i = 0; i < frames; i++) {
    const p = frames > 1 ? i / (frames - 1) : 0;
    await drawFrame(ctx, anim, p);
    onProgress?.(p);
    await new Promise((r) => setTimeout(r, 1000 / FPS));
  }
  recorder.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  return new Blob(chunks, { type: mime.split(';')[0] });
}

/** 把 HTML 动画逐帧渲染并输出视频文件（优先 MP4）。纯本地，不上传。 */
export async function recordHtmlVideo(anim: AnimCode, onProgress?: (p: number) => void): Promise<VideoResult> {
  const canvas = document.createElement('canvas');
  canvas.width = anim.width;
  canvas.height = anim.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D');

  const mp4 = await encodeMp4(anim, ctx, canvas, onProgress);
  if (mp4) return { blob: mp4, mime: 'video/mp4', ext: 'mp4' };

  const recMp4 = await recordMp4Fallback(anim, ctx, canvas, onProgress);
  if (recMp4) return { blob: recMp4, mime: 'video/mp4', ext: 'mp4' };

  const webm = await recordWebmFallback(anim, ctx, canvas, onProgress);
  if (webm) return { blob: webm, mime: 'video/webm', ext: 'webm' };

  throw new Error('当前浏览器不支持视频编码，请使用新版 Chrome / Safari');
}
