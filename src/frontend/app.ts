import { LIMITS, type AnimCode } from '../shared/dsl.ts';
import { mockCode } from '../shared/mock.ts';
import { generateStream, getScript } from './net.ts';
import { recordHtmlVideo, type VideoResult } from './recorder.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const chat = $('chat');
const messages = $('messages');
const promptBox = $<HTMLTextAreaElement>('prompt');
const sendBtn = $<HTMLButtonElement>('gen');

const AVATAR_SVG = '<svg viewBox="0 0 48 48" fill="none"><path d="M24 6c2.2 9.1 5.9 13.2 15 15.5-9.1 2.3-12.8 6.4-15 15.5-2.2-9.1-5.9-13.2-15-15.5C18.1 19.2 21.8 15.1 24 6Z" fill="#fff"/><circle cx="36.5" cy="36.5" r="3.5" fill="#fff" fill-opacity=".9"/></svg>';
const FILE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9 5 3-5 3V9Z" fill="currentColor" stroke="none"/></svg>';

let busy = false;
const objectUrls: string[] = [];

function scrollBottom(): void {
  chat.scrollTo({ top: chat.scrollHeight, behavior: 'smooth' });
}

function autoGrow(): void {
  promptBox.style.height = 'auto';
  promptBox.style.height = `${Math.min(promptBox.scrollHeight, 120)}px`;
}

function setBusy(v: boolean): void {
  busy = v;
  sendBtn.disabled = v;
}

function seedGreeting(): void {
  messages.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'msg assistant greeting';
  root.innerHTML = `<div class="avatar" aria-hidden="true">${AVATAR_SVG}</div><div class="body"><p class="greeting-title"></p><p class="greeting-sub"></p></div>`;
  (root.querySelector('.greeting-title') as HTMLElement).textContent = 'Hi，我是动画助手';
  (root.querySelector('.greeting-sub') as HTMLElement).textContent = '描述你想要的动画，我会直接生成 MP4 视频';
  messages.appendChild(root);
}

function addUserMessage(text: string): void {
  const el = document.createElement('div');
  el.className = 'msg user';
  el.textContent = text;
  messages.appendChild(el);
  scrollBottom();
}

function addAssistant(): HTMLElement {
  const root = document.createElement('div');
  root.className = 'msg assistant';
  root.innerHTML = `<div class="avatar" aria-hidden="true">${AVATAR_SVG}</div><div class="body"></div>`;
  messages.appendChild(root);
  const body = root.querySelector('.body') as HTMLElement;
  scrollBottom();
  return body;
}

function showLoading(body: HTMLElement, text: string): HTMLElement {
  body.innerHTML = '<div class="loading"><span class="dots"><i></i><i></i><i></i></span><span class="loading-text"></span></div>';
  const label = body.querySelector('.loading-text') as HTMLElement;
  label.textContent = text;
  return label;
}

function humanSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function safeFileName(name: string, ext: string): string {
  const clean = name.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 24) || '动画';
  return `${clean}.${ext}`;
}

function makeFileCard(result: VideoResult, anim: AnimCode): HTMLElement {
  const url = URL.createObjectURL(result.blob);
  objectUrls.push(url);
  const a = document.createElement('a');
  a.className = 'file-card';
  a.href = url;
  a.download = safeFileName(anim.title || '动画', result.ext);
  a.innerHTML = `<span class="file-icon" aria-hidden="true">${FILE_SVG}</span><span class="file-info"><span class="file-name"></span><span class="file-meta"></span></span><span class="file-dl">下载</span>`;
  (a.querySelector('.file-name') as HTMLElement).textContent = a.download;
  (a.querySelector('.file-meta') as HTMLElement).textContent =
    `${result.ext.toUpperCase()} · ${(anim.duration / 1000).toFixed(1)}s · ${anim.width}×${anim.height} · ${humanSize(result.blob.size)}`;
  return a;
}

async function renderVideo(body: HTMLElement, anim: AnimCode, reply: string, loadingText: string): Promise<void> {
  const label = showLoading(body, loadingText);
  try {
    const result = await recordHtmlVideo(anim, (p) => {
      label.textContent = `正在渲染视频 ${Math.round(p * 100)}%`;
    });
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'reply-text';
    p.textContent = reply;
    body.appendChild(p);
    body.appendChild(makeFileCard(result, anim));
  } catch (e) {
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'reply-text err';
    p.textContent = `视频生成失败：${e instanceof Error ? e.message : String(e)}`;
    body.appendChild(p);
  }
  scrollBottom();
}

/* ------------------------------ 生成 ------------------------------ */

async function doGenerate(): Promise<void> {
  if (busy) return;
  const text = promptBox.value.trim().slice(0, LIMITS.maxPromptLen);
  if (!text) return;

  setBusy(true);
  promptBox.value = '';
  autoGrow();
  addUserMessage(text);
  const body = addAssistant();
  body.innerHTML = '<div class="loading"><span class="dots"><i></i><i></i><i></i></span><span class="loading-text"></span></div><div class="think" hidden></div>';
  const label = body.querySelector('.loading-text') as HTMLElement;
  const thinkEl = body.querySelector('.think') as HTMLElement;
  label.textContent = '正在思考…';

  let thinking = '';
  let contentLen = 0;
  let lastPaint = 0;
  const paintThinking = () => {
    const now = performance.now();
    if (now - lastPaint < 80) return;
    lastPaint = now;
    if (thinking) {
      thinkEl.hidden = false;
      thinkEl.textContent = thinking.slice(-280);
    }
    scrollBottom();
  };

  const mock = new URLSearchParams(location.search).get('mock') === '1';
  let anim: AnimCode;
  let reply: string;
  try {
    const r = await generateStream(text, mock, {
      onThinking: (t) => {
        thinking += t;
        if (contentLen === 0) label.textContent = '深入思考中…';
        paintThinking();
      },
      onContent: (t) => {
        contentLen += t.length;
        label.textContent = `正在编写动画代码…（已输出 ${contentLen} 字）`;
        paintThinking();
      },
    });
    anim = r.anim;
    reply = r.source === 'ai' ? '已为你生成动画视频：' : `${r.note || 'AI 暂不可用，已用内置模板生成'}：`;
    if (r.id) history.replaceState(null, '', `${location.pathname}?s=${r.id}`);
  } catch (e) {
    anim = mockCode(text);
    reply = `接口不可用（${e instanceof Error ? e.message : String(e)}），已用内置模板生成：`;
  }

  thinkEl.hidden = true;
  thinkEl.textContent = '';
  label.textContent = '正在渲染视频 0%';
  try {
    const result = await recordHtmlVideo(anim, (p) => {
      label.textContent = `正在渲染视频 ${Math.round(p * 100)}%`;
    });
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'reply-text';
    p.textContent = reply;
    body.appendChild(p);
    body.appendChild(makeFileCard(result, anim));
  } catch (e) {
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'reply-text err';
    p.textContent = `视频生成失败：${e instanceof Error ? e.message : String(e)}`;
    body.appendChild(p);
  }
  scrollBottom();
  setBusy(false);
}

/* ------------------------------ 深链载入 ------------------------------ */

async function loadScript(id: string): Promise<void> {
  try {
    const r = await getScript(id);
    addUserMessage(r.prompt || '已保存的作品');
    const body = addAssistant();
    const reply = r.source === 'ai' ? '已为你生成动画视频：' : '已用内置模板生成：';
    await renderVideo(body, r.anim, reply, '正在渲染视频 0%');
  } catch {
    /* 加载失败回到欢迎页 */
  }
}

/* ------------------------------ 事件绑定 ------------------------------ */

sendBtn.addEventListener('click', () => void doGenerate());
promptBox.addEventListener('input', autoGrow);
promptBox.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void doGenerate();
  }
});

function syncViewportHeight(): void {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
}

async function boot(): Promise<void> {
  syncViewportHeight();
  window.addEventListener('resize', syncViewportHeight);
  window.addEventListener('orientationchange', () => window.setTimeout(syncViewportHeight, 200));
  window.visualViewport?.addEventListener('resize', syncViewportHeight);
  promptBox.addEventListener('focus', () => { window.setTimeout(scrollBottom, 260); });

  seedGreeting();
  const params = new URLSearchParams(location.search);
  const sid = params.get('s');
  if (sid && /^[a-z0-9]{6,24}$/i.test(sid)) await loadScript(sid);
  else if (params.get('p')) {
    promptBox.value = (params.get('p') ?? '').slice(0, LIMITS.maxPromptLen);
    autoGrow();
  }
}

void boot();
