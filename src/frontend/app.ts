import qrcode from 'qrcode-generator';
import { LIMITS, frameTime, type AnimDSL } from '../shared/dsl.ts';
import { INSPIRATIONS, mockDSL } from '../shared/mock.ts';
import { gallery, generate, getScript, health, inspirations, uploadVideo, type GenResp } from './net.ts';
import { recordAnimation, supportedMime } from './recorder.ts';
import { drawFrame, Player } from './renderer.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const ctx = canvas.getContext('2d')!;

interface Current { id: string | null; dsl: AnimDSL; source: string; note: string; neurons: number; model: string; prompt: string }
let current: Current | null = null;
let tab: 'all' | 'mine' = 'all';
let toastTimer = 0;

const MINE_KEY = 'anim_studio_mine';
const mine = (): string[] => {
  try { return JSON.parse(localStorage.getItem(MINE_KEY) ?? '[]') as string[]; } catch { return []; }
};
const addMine = (id: string) => {
  const arr = [id, ...mine().filter((x) => x !== id)].slice(0, 100);
  localStorage.setItem(MINE_KEY, JSON.stringify(arr));
};

function toast(msg: string, ms = 2600): void {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function fmtTime(ms: number): string { return (ms / 1000).toFixed(2); }

const player = new Player(ctx, () => current!.dsl, (p) => {
  $<HTMLInputElement>('seek').value = String(Math.round(p * 1000));
  $('clock').textContent = `${fmtTime(frameTime(current!.dsl, p))} / ${fmtTime(current!.dsl.duration)}s`;
});

function resizeCanvas(): void {
  const d = current?.dsl;
  if (!d) return;
  if (canvas.width !== d.width) canvas.width = d.width;
  if (canvas.height !== d.height) canvas.height = d.height;
  canvas.style.aspectRatio = `${d.width} / ${d.height}`; // CSS 等比缩放，内部分辨率与 DSL 一致
}

function setCurrent(c: Current, autoplay = true): void {
  current = c;
  resizeCanvas();
  $('src').textContent = c.source === 'ai' ? 'Workers AI' : c.source === 'fallback' ? 'AI 降级模板' : '离线模板';
  $('src').className = `tag ${c.source}`;
  const d = c.dsl;
  $('meta').textContent = '';
  const lines = [
    d.title,
    `${fmtTime(d.duration)}s · ${d.fps} fps · ${d.width}×${d.height} · ${d.elements.length} 个元素`,
    `模型：${c.model}　Neurons：${c.neurons || '—'}`,
    c.note,
    c.prompt ? `提示词：${c.prompt}` : '',
  ].filter(Boolean);
  lines.forEach((line, i) => {
    const div = document.createElement('div');
    div.textContent = line; // 全程 textContent，用户提示词不构成 HTML 注入面
    if (i === 0) div.style.fontWeight = '600';
    $('meta').appendChild(div);
  });
  const box = $<HTMLElement>('dslbox');
  box.textContent = JSON.stringify(d, null, 2);
  box.hidden = true;
  $<HTMLInputElement>('prompt').value = c.prompt || $<HTMLInputElement>('prompt').value;
  $('export').textContent = '导出 WebM';
  if (autoplay) { player.reset(); player.play(); $<HTMLButtonElement>('play').textContent = '暂停'; }
  else drawFrame(ctx, d, 0);
}

/* ------------------------------ 生成 / 载入 ------------------------------ */

async function doGenerate(): Promise<void> {
  const prompt = $<HTMLTextAreaElement>('prompt').value.trim().slice(0, LIMITS.maxPromptLen);
  const mock = $<HTMLInputElement>('mock').checked || new URLSearchParams(location.search).get('mock') === '1';
  const btn = $<HTMLButtonElement>('gen');
  btn.disabled = true; btn.textContent = mock ? '模板生成中…' : 'AI 生成中…';
  try {
    const r: GenResp = await generate(prompt, mock);
    addMine(r.id);
    setCurrent({ id: r.id, dsl: r.dsl, source: r.source, note: r.note, neurons: r.neurons, model: r.model, prompt });
    toast(r.source === 'ai' ? 'Workers AI 已生成动画' : r.note);
    history.replaceState(null, '', `${location.pathname}?s=${r.id}`);
    await loadGallery();
  } catch (e) {
    // 接口不可用时（例如纯静态预览）仍用本地模板给出画面
    const d = mockDSL(prompt || '几何体旋转起舞');
    setCurrent({ id: null, dsl: d, source: 'mock', note: '接口不可用，已用内置模板', neurons: 0, model: 'offline-template', prompt });
    toast(e instanceof Error ? e.message : '生成失败，已切换本地模板');
  } finally {
    btn.disabled = false; btn.textContent = '生成动画';
  }
}

async function loadScript(id: string): Promise<void> {
  try {
    const r = await getScript(id);
    $<HTMLTextAreaElement>('prompt').value = r.prompt;
    setCurrent({ id: r.id, dsl: r.dsl, source: r.source, note: `作品 ${r.id} · 播放 ${r.play_count} 次`, neurons: 0, model: r.model, prompt: r.prompt });
  } catch (e) {
    toast(e instanceof Error ? e.message : '作品加载失败');
    bootLocal();
  }
}

function bootLocal(): void {
  const d = mockDSL('几何体旋转起舞');
  setCurrent({ id: null, dsl: d, source: 'mock', note: '首屏内置预览 · 写一句话即可生成新作品', neurons: 0, model: 'offline-template', prompt: '' });
}

/* ------------------------------ 画廊 ------------------------------ */

async function loadGallery(): Promise<void> {
  const box = $('gallery');
  try {
    const g = await gallery(20);
    const list = tab === 'mine' ? g.scripts.filter((s) => mine().includes(s.id)) : g.scripts;
    box.textContent = '';
    if (!list.length) { box.textContent = tab === 'mine' ? '你还没有生成过作品' : '画廊还是空的，来生成第一支动画吧'; return; }
    for (const s of list) {
      const item = document.createElement('div');
      item.className = 'gitem';
      const txt = document.createElement('div');
      txt.className = 'g-txt';
      const t = document.createElement('div'); t.className = 'g-t'; t.textContent = s.prompt || s.id;
      const sub = document.createElement('div'); sub.className = 'g-s';
      sub.textContent = `${new Date(s.created_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${s.source === 'ai' ? 'AI' : '模板'} · ${s.play_count} 次播放`;
      txt.appendChild(t); txt.appendChild(sub);
      const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = '打开';
      item.appendChild(txt); item.appendChild(tag);
      item.addEventListener('click', () => {
        history.replaceState(null, '', `${location.pathname}?s=${s.id}`);
        void loadScript(s.id);
      });
      box.appendChild(item);
    }
    if (g.videos.length) {
      const v = g.videos[0];
      const item = document.createElement('div');
      item.className = 'gitem';
      const txt = document.createElement('div'); txt.className = 'g-txt';
      const t = document.createElement('div'); t.className = 'g-t'; t.textContent = `最近成片 · ${(v.size / 1024).toFixed(0)} KB`;
      const sub = document.createElement('div'); sub.className = 'g-s'; sub.textContent = '点开在下方播放器中查看';
      txt.appendChild(t); txt.appendChild(sub);
      const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = 'WebM';
      item.appendChild(txt); item.appendChild(tag);
      item.addEventListener('click', () => showVideo(v.url));
      box.appendChild(item);
    }
  } catch {
    box.textContent = '画廊暂不可用';
  }
}

function showVideo(url: string): void {
  const sec = $('videosec');
  $<HTMLVideoElement>('video').src = url;
  $<HTMLAnchorElement>('download').href = url;
  sec.hidden = false;
  sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ------------------------------ 导出 ------------------------------ */

async function doExport(): Promise<void> {
  if (!current) return;
  if (!current.id) { toast('请先点「生成动画」把作品存入 D1，再导出成片'); return; }
  if (!supportedMime()) { toast('当前浏览器不支持 WebM 录制，请用安卓 Chrome 或桌面 Chrome'); return; }
  const btn = $<HTMLButtonElement>('export');
  btn.disabled = true;
  player.pause(); $<HTMLButtonElement>('play').textContent = '播放';
  $('recbar').hidden = false;
  $('recmsg').textContent = '录制中…';
  try {
    const blob = await recordAnimation(canvas, current.dsl, (p) => {
      $<HTMLElement>('recfill').style.width = `${Math.round(p * 100)}%`;
      $<HTMLInputElement>('seek').value = String(Math.round(p * 1000));
    });
    $('recmsg').textContent = `上传中… ${(blob.size / 1024).toFixed(0)} KB`;
    const r = await uploadVideo(blob, current.id, current.dsl.duration);
    showVideo(r.url);
    toast(`成片已存入 R2：${(r.size / 1024).toFixed(0)} KB`);
    await loadGallery();
  } catch (e) {
    toast(e instanceof Error ? e.message : '导出失败');
  } finally {
    $('recbar').hidden = true;
    btn.disabled = false;
    player.reset(); player.play(); $<HTMLButtonElement>('play').textContent = '暂停';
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
$('export').addEventListener('click', () => void doExport());
$('share').addEventListener('click', openShare);
$('close').addEventListener('click', () => { $('modal').hidden = true; });
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) $('modal').hidden = true; });
$('copy').addEventListener('click', () => void copyLink());
$('refresh').addEventListener('click', () => void loadGallery());
$('reset').addEventListener('click', () => { player.reset(); player.play(); $<HTMLButtonElement>('play').textContent = '暂停'; });
$('play').addEventListener('click', () => {
  if (player.playing) { player.pause(); $<HTMLButtonElement>('play').textContent = '播放'; }
  else { player.play(); $<HTMLButtonElement>('play').textContent = '暂停'; }
});
$<HTMLInputElement>('seek').addEventListener('input', (e) => {
  player.seek(Number((e.target as HTMLInputElement).value) / 1000);
});
$('meta').addEventListener('click', () => { const b = $('dslbox'); b.hidden = !b.hidden; });
for (const t of document.querySelectorAll<HTMLButtonElement>('.tab')) {
  t.addEventListener('click', () => {
    tab = t.dataset.tab as 'all' | 'mine';
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
    void loadGallery();
  });
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.get('mock') === '1') $<HTMLInputElement>('mock').checked = true;
  if (params.get('p')) $<HTMLTextAreaElement>('prompt').value = (params.get('p') ?? '').slice(0, LIMITS.maxPromptLen);

  // 灵感 chips
  const chips = $('chips');
  const items = await inspirations().then((r) => r.items).catch(() => INSPIRATIONS);
  for (const s of items) {
    const b = document.createElement('button');
    b.className = 'chip'; b.type = 'button'; b.textContent = s;
    b.addEventListener('click', () => { $<HTMLTextAreaElement>('prompt').value = s; });
    chips.appendChild(b);
  }

  const sid = params.get('s');
  if (sid && /^[a-z0-9]{6,24}$/i.test(sid)) await loadScript(sid);
  else bootLocal();

  void health().then((h) => {
    $('engine').textContent = h.mock ? '离线模板模式' : `AI: ${h.model.split('/').pop()}`;
  }).catch(() => { $('engine').textContent = '离线预览'; });
  void loadGallery();
}

void boot();
