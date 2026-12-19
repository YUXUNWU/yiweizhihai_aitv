import { hasBannedToken } from '../shared/dsl.ts';

/**
 * 代码模式沙箱：模型生成的 draw 函数在一个独立 Worker 里执行。
 * Worker 只有 OffscreenCanvas 2D，没有 DOM / 网络 / 宿主对象；
 * 静态检查 + 超时终止防止死循环和越权调用。
 */
const WORKER_SOURCE = `
self.onmessage = function (e) {
  var d = e.data;
  try {
    var canvas = new OffscreenCanvas(d.W, d.H);
    var ctx = canvas.getContext('2d');
    var fn = new Function('ctx', 't', 'W', 'H', '"use strict";\\n' + d.code + '\\n; if (typeof draw === "function") draw(ctx, t, W, H);');
    fn(ctx, d.t, d.W, d.H);
    var bitmap = canvas.transferToImageBitmap();
    self.postMessage({ id: d.id, ok: true, bitmap: bitmap }, [bitmap]);
  } catch (err) {
    self.postMessage({ id: d.id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
`;

let worker: Worker | null = null;
let objectUrl = '';
let seq = 0;

function resetWorker(): void {
  if (worker) { worker.terminate(); worker = null; }
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; }
}

function getWorker(): Worker {
  if (!worker) {
    objectUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    worker = new Worker(objectUrl);
  }
  return worker;
}

/** 在沙箱里绘制一帧，并把结果画回主画布。 */
export function drawCode(code: string, ctx: CanvasRenderingContext2D, t: number, W: number, H: number): Promise<void> {
  const banned = hasBannedToken(code);
  if (banned) return Promise.reject(new Error(`代码包含禁止能力: ${banned}`));
  if (!code.includes('function draw')) return Promise.reject(new Error('代码未定义 draw 函数'));

  const w = getWorker();
  const id = ++seq;
  return new Promise<void>((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { id: number; ok: boolean; bitmap?: ImageBitmap; error?: string };
      if (!d || d.id !== id) return;
      clearTimeout(timer);
      w.removeEventListener('message', onMsg);
      if (!d.ok || !d.bitmap) {
        reject(new Error(d.error || '沙箱绘制失败'));
        return;
      }
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(d.bitmap, 0, 0);
      d.bitmap.close();
      resolve();
    };
    const timer = setTimeout(() => {
      w.removeEventListener('message', onMsg);
      resetWorker();
      reject(new Error('绘制超时，已终止沙箱'));
    }, 1500);
    w.addEventListener('message', onMsg);
    w.postMessage({ id, code, t, W, H });
  });
}
