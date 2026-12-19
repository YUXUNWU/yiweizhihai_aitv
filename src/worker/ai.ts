import { LIMITS, sanitizeCode, validateCode, type AnimCode } from '../shared/dsl.ts';
import { mockCode } from '../shared/mock.ts';
import type { AiBinding } from './env.ts';

/** Free 档可用、代码能力很强的模型 */
export const MODEL = '@cf/zai-org/glm-4.7-flash';

const SYSTEM = `你是一个 Canvas 动画代码生成器。用户用一句中文描述想要的动画，你只输出 JavaScript 代码，不要任何解释、不要 Markdown 代码块、不要注释。

必须且只能定义一个纯函数：
function draw(ctx, t, W, H) { ... }

参数：
- ctx 是 CanvasRenderingContext2D
- t 是归一化时间 0..1
- W / H 是画布宽高（720）

示例：
function draw(ctx, t, W, H) {
  var g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#070b1e'); g.addColorStop(1, '#251a4a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  for (var i = 0; i < 40; i++) {
    var a = (i / 40) * Math.PI * 2 + t * Math.PI * 2;
    var x = W / 2 + Math.cos(a) * (120 + (i % 6) * 30);
    var y = H / 2 + Math.sin(a) * (120 + (i % 6) * 30);
    var k = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 + i);
    ctx.globalAlpha = k;
    ctx.fillStyle = i % 2 ? '#7c5cff' : '#4fe0ff';
    ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(x, y, 3 + k * 8, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;
}

严格要求：
- 代码必须是纯函数：同样的 t 必须画出同样的画面。
- 禁止 Date、Math.random、fetch、网络、DOM、self/window/document/globalThis、异步、动态执行。
- 需要“随机”感就用 i、seed 和 Math.sin/cos 生成确定性伪随机。
- 可以用循环、数组、Math、ctx 的所有 2D API（渐变、阴影、混合模式、路径、变换、文字）。
- 画面要有构图、层次、色彩和运动，不要只画几个居中的圆。
- 只输出代码本身，不要输出 JSON、解释或反引号。`;

export interface GenResult {
  anim: AnimCode;
  source: 'ai' | 'mock' | 'fallback';
  model: string;
  neurons: number;
  note: string;
}

/** 从模型文本中挖出 draw 函数代码 */
export function extractCode(text: string): string | null {
  const fence = text.match(/```(?:js|javascript)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : text;
  const start = body.indexOf('function draw');
  if (start < 0) return null;
  const end = body.lastIndexOf('}');
  return (end > start ? body.slice(start, end + 1) : body.slice(start)).trim();
}

function modelText(res: unknown): string {
  if (typeof res === 'string') return res;
  if (!res || typeof res !== 'object') return '';
  const o = res as Record<string, any>;
  if (typeof o.response === 'string') return o.response;
  if (Array.isArray(o.choices) && o.choices[0]?.message?.content) return String(o.choices[0].message.content);
  if (typeof o.output_text === 'string') return o.output_text;
  if (typeof o.result === 'string') return o.result;
  if (o.result && typeof o.result === 'object' && typeof o.result.response === 'string') return o.result.response;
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

/** 生成动画代码：AI 优先，任何异常都降级到离线代码模板 */
export async function generateAnimation(prompt: string, opts: GenerateOptions = {}): Promise<GenResult> {
  const clean = (prompt || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.maxPromptLen);
  const text = clean || '几何体旋转起舞';

  if (opts.forceMock || !opts.ai) {
    return { anim: mockCode(text), source: 'mock', model: 'offline-template', neurons: 0, note: '离线模板生成，未调用 Workers AI' };
  }

  try {
    const res = await opts.ai.run(MODEL, {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `动画描述：${text}` },
      ],
      max_completion_tokens: 4096,
      temperature: 0.35,
      chat_template_kwargs: { enable_thinking: false },
    });
    const code = extractCode(modelText(res));
    if (!code) throw new Error('模型未返回 draw 函数代码');
    const anim = sanitizeCode({
      version: 1,
      title: text.slice(0, LIMITS.maxTitleLen),
      duration: 6000,
      fps: 30,
      width: 720,
      height: 720,
      background: { from: '#070b1e', to: '#251a4a', angle: 135 },
      caption: text.slice(0, LIMITS.maxCaptionLen),
      code,
    }, text);
    const errs = validateCode(anim);
    if (errs.length) throw new Error(`代码校验失败: ${errs[0]}`);
    return { anim, source: 'ai', model: MODEL, neurons: neuronsOf(res), note: 'Workers AI 生成代码' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      anim: mockCode(text),
      source: 'fallback',
      model: MODEL,
      neurons: 0,
      note: `AI 不可用已降级为模板：${reason.slice(0, 120)}`,
    };
  }
}
