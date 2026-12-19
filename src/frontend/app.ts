import qrcode from 'qrcode-generator';
import { LIMITS, frameTime, type AnimCode } from '../shared/dsl.ts';
import { mockCode } from '../shared/mock.ts';
import { generate, getScript, health, type GenResp } from './net.ts';
import { Player } from './renderer.ts';
import { recordHtmlVideo } from './recorder.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const ctx = canvas.getContext('2d')!;

interface Current { id: string | null; anim: AnimCode; source: string; note: string; neurons: number; model: string; prompt: string }
let current: Current | null = null;
let toastTimer = 0;

function toast(msg: string, ms = 2600): void {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function fmtTime(ms: number): string { return (ms / 1000).toFixed(2); }

const player = new Player(ctx, () => current!.anim, (p) => {
  $<HTMLInputElement>('seek').value = String(Math.round(p * 1000));
  $('clock').textContent = `${fmtTime(frameTime(current!.anim, p))} / ${fmtTime(current!.anim.duration)}s`;
});

function resizeCanvas(): void {
  const d = current?.anim;
  if (!d) return;
  if (canvas.width !== d.width) canvas.width = d.width;
  if (canvas.height !== d.height) canvas.height = d.height;
  canvas.style.aspectRatio = `${d.width} / ${d.height}`;
}

function setCurrent(c: Current, autoplay = true): void {
  current = c;
  resizeCanvas();
  $('src').textContent = c.source === 'ai' ? 'AI' : c.source === 'fallback' ? '降级模板' : '模板';
  $('src').className = `tag ${c.source}`;
  const d = c.anim;
  $('meta').textContent = `${d.title} · ${fmtTime(d.duration)}s · ${d.width}×${d.height} · ${c.model}`;
  $<HTMLInputElement>('prompt').value = c.prompt || $<HTMLInputElement>('prompt').value;
  if (autoplay) {
    player.reset();
    player.play();
    $<HTMLButtonElement>('play').textContent = '暂停';
  }
}

/* ------------------------------ 生成 / 载入 ------------------------------ */

async function doGenerate(): Promise<void> {
  const prompt = $<HTMLTextAreaElement>('prompt').value.trim().slice(0, LIMITS.maxPromptLen);
  const mock = $<HTMLInputElement>('mock').checked || new URLSearchParams(location.search).get('mock') === '1';
  const btn = $<HTMLButtonElement>('gen');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const r: GenResp = await generate(prompt, mock);
    setCurrent({ id: r.id, anim: r.anim, source: r.source, note: r.note, neurons: r.neurons, model: r.model, prompt });
    toast(r.source === 'ai' ? '已生成 HTML 动画' : r.note);
    history.replaceState(null, '', `${location.pathname}?s=${r.id}`);
  } catch (e) {
    const anim = mockCode(prompt || '几何体旋转起舞');
    setCurrent({ id: null, anim, source: 'mock', note: '接口不可用，已用内置模板', neurons: 0, model: 'offline-template', prompt });
    toast(e instanceof Error ? e.message : '生成失败，已切换本地模板');
  } finally {
    btn.disabled = false;
    btn.textContent = '↑';
  }
}

async function loadScript(id: string): Promise<void> {
  try {
    const r = await getScript(id);
    $<HTMLTextAreaElement>('prompt').value = r.prompt;
    setCurrent({ id: r.id, anim: r.anim, source: r.source, note: `作品 ${r.id}`, neurons: 0, model: r.model, prompt: r.prompt });
  } catch (e) {
    toast(e instanceof Error ? e.message : '作品加载失败');
    bootLocal();
  }
}

function bootLocal(): void {
  const anim = mockCode('几何体旋转起舞');
  setCurrent({ id: null, anim, source: 'mock', note: '首屏预览', neurons: 0, model: 'offline-template', prompt: '' });
}

async function doExport(): Promise<void> {
  if (!current) return;
  const btn = $<HTMLButtonElement>('export');
  btn.disabled = true;
  try {
    toast('正在逐帧录制视频…');
    const blob = await recordHtmlVideo(current.anim, (p) => {
      btn.textContent = `录制 ${Math.round(p * 100)}%`;
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anim-${current.id ?? 'preview'}.webm`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('视频已导出到本地');
  } catch (e) {
    toast(e instanceof Error ? e.message : '录制失败');
  } finally {
    btn.disabled = false;
    btn.textContent = '导出';
  }
}

/* ------------------------------ 分享 ------------------------------ */

function shareUrl(): string {
  const origin = location.origin + location.pathname;
  return current?.id ? `${origin}?s=${current.id}` : origin;
}

function openShare(): void {
  const url = shareUrl();
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $<HTMLImageElement>('qr').src = qr.createDataURL(5, 2);
  } catch { toast('二维码生成失败'); return; }
  $('shareurl').textContent = url;
  $('modal').hidden = false;
}

async function copyLink(): Promise<void> {
  const url = shareUrl();
  try {
    await navigator.clipboard.writeText(url);
    toast('链接已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
    toast('链接已复制');
  }
}

/* ------------------------------ 事件绑定 ------------------------------ */

$('gen').addEventListener('click', () => void doGenerate());
$('share').addEventListener('click', openShare);
$('close').addEventListener('click', () => { $('modal').hidden = true; });
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) $('modal').hidden = true; });
$('copy').addEventListener('click', () => void copyLink());
$('export').addEventListener('click', () => void doExport());
$('reset').addEventListener('click', () => {
  player.reset(); player.play();
  $<HTMLButtonElement>('play').textContent = '暂停';
});
$('play').addEventListener('click', () => {
  if (player.playing) { player.pause(); $<HTMLButtonElement>('play').textContent = '播放'; }
  else { player.play(); $<HTMLButtonElement>('play').textContent = '暂停'; }
});
$<HTMLInputElement>('seek').addEventListener('input', (e) => {
  player.seek(Number((e.target as HTMLInputElement).value) / 1000);
});
$<HTMLTextAreaElement>('prompt').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void doGenerate();
  }
});

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.get('mock') === '1') $<HTMLInputElement>('mock').checked = true;
  if (params.get('p')) $<HTMLTextAreaElement>('prompt').value = (params.get('p') ?? '').slice(0, LIMITS.maxPromptLen);

  const sid = params.get('s');
  if (sid && /^[a-z0-9]{6,24}$/i.test(sid)) await loadScript(sid);
  else bootLocal();

  void health().then((h) => {
    $('engine').textContent = h.model.split('/').pop() ?? h.model;
  }).catch(() => { $('engine').textContent = '离线预览'; });
}

void boot();
