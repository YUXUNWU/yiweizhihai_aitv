import { LIMITS, type AnimCode } from '../shared/dsl.ts';
import { mockCode, INSPIRATIONS } from '../shared/mock.ts';
import { generate, getScript } from './net.ts';
import { recordHtmlVideo, type VideoResult } from './recorder.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const chat = $('chat');
const welcome = $('welcome');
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

function hideWelcome(): void {
  welcome.hidden = true;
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
  hideWelcome();
  addUserMessage(text);
  const body = addAssistant();
  const label = showLoading(body, '正在生成动画…');

  const mock = new URLSearchParams(location.search).get('mock') === '1';
  let anim: AnimCode;
  let reply: string;
  try {
    const r = await generate(text, mock);
    anim = r.anim;
    reply = r.source === 'ai' ? '已为你生成动画视频：' : `AI 暂不可用，已用内置模板生成：`;
    if (r.id) history.replaceState(null, '', `${location.pathname}?s=${r.id}`);
  } catch (e) {
    anim = mockCode(text);
    reply = `接口不可用（${e instanceof Error ? e.message : String(e)}），已用内置模板生成：`;
  }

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
    hideWelcome();
    addUserMessage(r.prompt || '已保存的作品');
    const body = addAssistant();
    const reply = r.source === 'ai' ? '已为你生成动画视频：' : '已用内置模板生成：';
    await renderVideo(body, r.anim, reply, '正在渲染视频 0%');
  } catch {
    /* 加载失败回到欢迎页 */
  }
}

/* ------------------------------ 新对话 ------------------------------ */

function newChat(): void {
  if (busy) return;
  messages.innerHTML = '';
  welcome.hidden = false;
  promptBox.value = '';
  autoGrow();
  objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  history.replaceState(null, '', location.pathname);
  promptBox.focus();
}

/* ------------------------------ 事件绑定 ------------------------------ */

sendBtn.addEventListener('click', () => void doGenerate());
$('newchat').addEventListener('click', newChat);
promptBox.addEventListener('input', autoGrow);
promptBox.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void doGenerate();
  }
});

function buildSuggestions(): void {
  const box = $('suggestions');
  const picks = INSPIRATIONS.slice(0, 4);
  for (const text of picks) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = text;
    b.addEventListener('click', () => {
      promptBox.value = text;
      autoGrow();
      promptBox.focus();
    });
    box.appendChild(b);
  }
}

async function boot(): Promise<void> {
  buildSuggestions();
  const params = new URLSearchParams(location.search);
  const sid = params.get('s');
  if (sid && /^[a-z0-9]{6,24}$/i.test(sid)) await loadScript(sid);
  else if (params.get('p')) {
    promptBox.value = (params.get('p') ?? '').slice(0, LIMITS.maxPromptLen);
    autoGrow();
  }
}

void boot();
