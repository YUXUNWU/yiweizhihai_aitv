import { LIMITS, sanitizeCode, validateCode, type AnimCode } from '../shared/dsl.ts';
import { mockCode } from '../shared/mock.ts';
import type { AiBinding } from './env.ts';

/** CF Free 计划可用且编码强；开启 xhigh 思考 + SSE 流式，避开 100s 代理超时 */
export const MODEL = '@cf/qwen/qwen3.8-27b';
/** 备用模型：输出短且稳定完整，主模型多次续写仍不完整时整篇重试 */
const BACKUP_MODEL = '@cf/openai/gpt-oss-120b';

const SYSTEM = `你是一位顶尖的创意前端工程师、Motion Designer，擅长 Remotion 风格的程序化视频动画。用户用一句中文描述想要的动画，你输出一份**完整、自包含、可直接逐帧渲染成 MP4 的 HTML 动画文档**。

只输出 HTML 本身：不要解释，不要 Markdown 代码块，不要注释，不要 JSON。

【输出契约】
- 输出完整文档：<\!doctype html><html><head><style>...</style></head><body>...</body></html>
- 【完整性优先】必须完整输出到 </html> 闭合，宁可减少次要动画细节也不能中途截断；代码保持紧凑、避免重复，整体尽量控制在 12000 字符以内。
- 所有 CSS / SVG / JS 全部内联，禁止任何外部资源、字体、图片、脚本 URL、@import。
- 固定 720x720 舞台：.stage{position:relative;width:720px;height:720px;overflow:hidden}
- 时长 6 秒、30fps、共 180 帧，由确定性帧进度驱动：
  - 根元素会逐帧设置 CSS 变量 --t（0..1）与 --frame（0..179）；
  - 也支持内联 <script>：脚本在开始时执行一次，渲染器每帧调用 window.renderFrame(t, frame)。脚本内可用 document.getElementById('stage')（返回 .stage 元素）或全局 stage（ShadowRoot）查询/添加节点。粒子初始位置等随机数只允许在初始化阶段生成一次；renderFrame 内禁止使用 Math.random、Date.now、requestAnimationFrame、setTimeout、setInterval，一切只用 frame 计算，同一帧必须画出同一画面。
  - 禁止依赖 CSS animation / transition 的真实时间播放（渲染是离线逐帧快照，不会按时间推进）；所有运动必须由 --t / --frame / renderFrame 驱动。

【Remotion 式创作方法】
- 把动画想成“帧函数”：frame 从 0 到 179，一切运动都是 frame 的插值结果。
- 在 CSS 中用 calc(var(--frame) * ...) 计算，或在 JS 中实现 Remotion 的 interpolate(frame, [f0, f1], [a, b], { easing, extrapolate }) 与 spring(frame, fps, { damping, stiffness, mass })，再驱动 transform / opacity / filter / clip-path / stroke-dashoffset 等属性。
- 用 Sequence 思维切分时间线：每层元素有各自的起止帧、延迟与重叠，形成 入场 → 主体运动 → 高潮爆发 → 余辉收束 的完整叙事。
- 善用缓动（ease-out / ease-in-out / 弹性 / 过冲）、stagger 错峰、镜头推拉摇移、视差、拖尾、粒子系统、光晕、噪点、模糊、混合模式、遮罩、SVG 滤镜与路径动画。
- 分层构图：背景层（渐变/网格/星云/远景）、主体层（贴合提示词）、氛围层（粒子/光尘/雾/光弧）、前景层（暗角/文字/装饰），至少 4 层、4 套独立运动系统。
- 颜色有主色、辅色、高光色，至少 3 种；画面铺满 720x720，主体随镜头运动，元素分布不要堆在中心。
- 主体必须贴合提示词：烟花要有升空、爆炸、拖尾、余烬；雨要有远近层、斜向速度、地面涟漪；星空要有闪烁、星云、流星；波浪要有波峰波谷与高光。禁止套同一个圆环模板。
- 结尾和开头自然循环或收束，像一支可以直接发布的高质量短视频。
- 大胆发挥你的创造力，不要偷懒，不要写几十个圆点绕中心转的简陋画面。
- 如果使用 <script>，请用 document.getElementById('stage') 拿到舞台元素，并在脚本中定义 window.renderFrame = function(t, frame) { ... }，确保第 0 帧和第 180 帧画面完整可见、所有元素在结束时已入场。`;

export interface GenResult {
  anim: AnimCode;
  source: 'ai' | 'mock' | 'fallback';
  model: string;
  neurons: number;
  note: string;
}

/** 判断 HTML 文档是否完整（必须有闭合 </html> 且 script 开闭数量匹配，避免截断代码被当成成品） */
export function hasCompleteHtml(text: string): boolean {
  const lower = text.toLowerCase();
  const start = lower.search(/<html[\s>]/);
  if (start < 0) return false;
  const end = lower.lastIndexOf('</html>');
  if (end < start) return false;
  const opens = (lower.match(/<script(?:\s[^>]*)?>/g) ?? []).length;
  const closes = (lower.match(/<\/script>/g) ?? []).length;
  return opens <= closes;
}

/** 从模型文本中挖出完整 HTML 文档；不完整返回 null */
export function extractHtml(text: string): string | null {
  const fence = text.match(/```(?:html|htm)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : text;
  if (!hasCompleteHtml(body)) return null;
  const lower = body.toLowerCase();
  const start = lower.search(/<\!doctype\s+html|<html[\s>]/i);
  if (start < 0) return null;
  const end = lower.lastIndexOf('</html>');
  return body.slice(start, end + 7).trim();
}

function modelText(res: unknown): string {
  if (typeof res === 'string') return res;
  if (!res || typeof res !== 'object') return '';
  const o = res as Record<string, any>;
  if (typeof o.response === 'string') return o.response;
  if (Array.isArray(o.choices) && o.choices[0]?.message?.content) return String(o.choices[0].message.content);
  if (typeof o.output_text === 'string') return o.output_text;
  if (typeof o.result === 'string') return o.result;
  if (o.result && typeof o.result === 'object') {
    if (typeof o.result.response === 'string') return o.result.response;
    if (Array.isArray(o.result.choices) && o.result.choices[0]?.message?.content) return String(o.result.choices[0].message.content);
  }
  return '';
}

function neuronsOf(res: unknown): number {
  if (!res || typeof res !== 'object') return 0;
  const o = res as Record<string, any>;
  const n = o.usage?.neurons ?? o.neurons ?? o.result?.usage?.neurons;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

export interface GenerateOptions {
  ai?: AiBinding;
  forceMock?: boolean;
}

const MODEL_INPUT: Record<string, Record<string, unknown>> = {
  [MODEL]: {
    max_completion_tokens: 32768,
    temperature: 0.8,
    reasoning_effort: 'low',
    chat_template_kwargs: { enable_thinking: true },
  },
  [BACKUP_MODEL]: {
    max_completion_tokens: 8192,
    temperature: 0.8,
    reasoning_effort: 'low',
  },
};

const CONTINUE_PROMPT = '你的输出在代码中途被截断了。请紧接着截断处继续输出剩余的 HTML/CSS/JS，直到完整闭合 </script>、</body>、</html>。不要重复已输出过的内容，不要解释，不要 Markdown 代码块，不要重新开始。';

function promptText(prompt: string): string {
  const clean = (prompt || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.maxPromptLen);
  return clean || '几何体旋转起舞';
}

function buildResult(content: string, neurons: number, seed: string, okNote: string, model: string = MODEL): GenResult {
  const html = extractHtml(content);
  if (!html) {
    return { anim: mockCode(seed), source: 'fallback', model, neurons, note: '模型未返回完整 HTML 文档，已降级为模板' };
  }
  try {
    const anim = sanitizeCode({
      version: 1,
      title: seed.slice(0, LIMITS.maxTitleLen),
      duration: 6000,
      fps: 30,
      width: 720,
      height: 720,
      background: { from: '#070b1e', to: '#251a4a', angle: 135 },
      caption: seed.slice(0, LIMITS.maxCaptionLen),
      code: html,
    }, seed);
    const errs = validateCode(anim);
    if (errs.length) throw new Error(`HTML 校验失败: ${errs[0]}`);
    return { anim, source: 'ai', model, neurons, note: okNote };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { anim: mockCode(seed), source: 'fallback', model, neurons, note: `AI 不可用已降级为模板：${reason.slice(0, 120)}` };
  }
}

function fallbackFromError(seed: string, err: unknown): GenResult {
  const reason = err instanceof Error ? err.message : String(err);
  return {
    anim: mockCode(seed),
    source: 'fallback',
    model: MODEL,
    neurons: 0,
    note: `AI 不可用已降级为模板：${reason.slice(0, 120)}`,
  };
}

/** 生成 HTML 动画（非流式，保留给同步接口 / 测试）：AI 优先，任何异常都降级到离线模板 */
export async function generateAnimation(prompt: string, opts: GenerateOptions = {}): Promise<GenResult> {
  const text = promptText(prompt);

  if (opts.forceMock || !opts.ai) {
    return { anim: mockCode(text), source: 'mock', model: 'offline-template', neurons: 0, note: '离线模板生成，未调用 Workers AI' };
  }

  try {
    const res = await opts.ai.run(MODEL, {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `动画描述：${text}` },
      ],
      ...MODEL_INPUT[MODEL],
    });
    return buildResult(modelText(res), neuronsOf(res), text, 'Workers AI 生成 HTML 动画');
  } catch (err) {
    return fallbackFromError(text, err);
  }
}

export interface StreamGenOptions extends GenerateOptions {
  /** 流结束时写库并返回作品 id（可选） */
  onDone?: (gen: GenResult, prompt: string) => Promise<string | null> | string | null;
}

const encoder = new TextEncoder();

function sseEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** SSE 流式生成：先流式回传思考/代码增量，再回传最终 AnimCode，绕开 Cloudflare 100s 首字节超时 */
export async function streamAnimation(prompt: string, opts: StreamGenOptions = {}): Promise<ReadableStream<Uint8Array>> {
  const text = promptText(prompt);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let cancelled = false;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        if (cancelled) return;
        try { controller.enqueue(sseEvent(event, data)); } catch { /* 客户端已断开 */ }
      };
      const close = () => {
        try { controller.close(); } catch { /* already closed */ }
      };
      const finish = async (gen: GenResult) => {
        if (cancelled) return;
        let id: string | null = null;
        try { id = (await opts.onDone?.(gen, text)) ?? null; } catch { /* 入库失败不阻塞返回 */ }
        emit('done', {
          ok: true, id, anim: gen.anim, source: gen.source, model: gen.model,
          neurons: gen.neurons, note: gen.note, prompt: text,
        });
        close();
      };

      try {
        if (opts.forceMock || !opts.ai) {
          await finish({ anim: mockCode(text), source: 'mock', model: 'offline-template', neurons: 0, note: '离线模板生成，未调用 Workers AI' });
          return;
        }

        let neurons = 0;

        const readOnce = async (model: string, messages: { role: string; content: string }[]): Promise<{ content: string; finish: string }> => {
          const res = await opts.ai!.run(model, {
            messages,
            ...MODEL_INPUT[model],
            stream: true,
          });
          const streamRes = res as unknown as ReadableStream<Uint8Array> | null;

          if (!streamRes || typeof streamRes.getReader !== 'function') {
            const content = modelText(res);
            if (content) emit('content', { text: content });
            neurons += neuronsOf(res);
            return { content, finish: 'stop' };
          }

          const upstream = streamRes.getReader();
          reader = upstream;
          const decoder = new TextDecoder();
          let buffer = '';
          let content = '';
          let finish = '';
          let attemptNeurons = 0;

          const handleLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) return;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') return;
            let j: Record<string, any>;
            try { j = JSON.parse(payload) as Record<string, any>; } catch { return; }
            if (j.error) {
              const e = j.error as { message?: string } | string;
              throw new Error(typeof e === 'string' ? e : String(e?.message ?? '模型流式错误'));
            }
            if (typeof j.neurons === 'number') attemptNeurons = j.neurons;
            if (typeof j.usage?.neurons === 'number') attemptNeurons = j.usage.neurons;
            const choice = j.choices?.[0] as Record<string, any> | undefined;
            if (typeof choice?.finish_reason === 'string' && choice.finish_reason) finish = choice.finish_reason;
            const delta = choice?.delta as Record<string, unknown> | undefined;
            if (delta) {
              const rt = typeof delta.reasoning_content === 'string' ? delta.reasoning_content
                : typeof delta.reasoning === 'string' ? delta.reasoning : '';
              if (rt) emit('thinking', { text: rt });
              const ct = typeof delta.content === 'string' ? delta.content : '';
              if (ct) { content += ct; emit('content', { text: ct }); }
            } else if (typeof j.response === 'string') {
              content += j.response;
              emit('content', { text: j.response });
            }
          };

          while (!cancelled) {
            const { done, value } = await upstream.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let nl = -1;
            while ((nl = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, nl);
              buffer = buffer.slice(nl + 1);
              handleLine(line);
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) handleLine(buffer);
          neurons += attemptNeurons;
          return { content, finish };
        };

        // 主模型输出可能被截断：先自动续写最多 2 次；仍不完整则整篇切换备用模型重试
        const candidates = [MODEL, BACKUP_MODEL];
        let fullContent = '';
        let usedModel = MODEL;
        for (const candidate of candidates) {
          if (cancelled) return;
          const messages: { role: string; content: string }[] = [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `动画描述：${text}` },
          ];
          let content = '';
          try {
            for (let attempt = 0; attempt < 3; attempt++) {
              const part = await readOnce(candidate, messages);
              if (cancelled) return;
              content += part.content;
              if (hasCompleteHtml(content)) break;
              if (!content.trim() || attempt === 2) break;
              messages.push({ role: 'assistant', content });
              messages.push({ role: 'user', content: CONTINUE_PROMPT });
            }
          } catch (err) {
            if (candidate === BACKUP_MODEL) throw err;
            content = '';
          }
          usedModel = candidate;
          fullContent = content;
          if (hasCompleteHtml(content)) break;
          if (candidate !== BACKUP_MODEL) {
            emit('thinking', { text: '\n\n[主模型输出不完整，切换备用模型重新生成…]\n' });
          }
        }

        if (cancelled) return;
        await finish(buildResult(fullContent, neurons, text, 'Workers AI 流式生成 HTML 动画', usedModel));
      } catch (err) {
        if (cancelled) return;
        await finish(fallbackFromError(text, err));
      }
    },
    cancel(reason) {
      cancelled = true;
      void reason;
      void reader?.cancel().catch(() => {});
    },
  });
}
