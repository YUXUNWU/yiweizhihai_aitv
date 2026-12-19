import { LIMITS, sanitizeDSL, validateDSL, type AnimDSL } from '../shared/dsl.ts';
import { mockDSL } from '../shared/mock.ts';
import type { AiBinding } from './env.ts';

/** Free 档可用、短请求性价比高的模型（官方 changelog 2026-07-28 点名仍在 Free 可用） */
export const MODEL = '@cf/zai-org/glm-4.7-flash';

const SYSTEM = `你是一个"动画 DSL 编译器"。用户用一句中文描述想要的动画，你只输出一个 JSON 对象，不要任何解释、不要 Markdown 代码块、不要注释。

JSON 结构（严格遵守）：
{"title":"短标题","duration":5000,"fps":30,"width":720,"height":720,
 "background":{"from":"#0b1020","to":"#251a4a","angle":135},
 "caption":"一句画面说明",
 "elements":[{"kind":"circle","color":"#7c5cff","size":40,"x":360,"y":360,
   "glow":true,"ease":"easeInOut",
   "keys":[{"t":0,"opacity":0,"scale":0.3},{"t":0.5,"opacity":1,"scale":1.2},{"t":1,"opacity":0,"scale":0.4}]}]}

规则：
- kind 只能是 circle / rect / triangle / star / text / line / ring 之一；text 类型可用 text 字段（不超过 40 字）。
- ease 只能是 linear / easeIn / easeOut / easeInOut / bounce / elastic 之一。
- keys 是归一化关键帧，t 从 0 到 1 递增，最多 12 个；可写 x/y(画布坐标)、scale、rotate(度)、opacity(0~1)、color。
- 颜色必须是 #rgb 或 #rrggbb。duration 1000~20000 毫秒，width/height 360~1080。
- elements 最多 40 个，用重复几何元素+错开的关键帧时间来表达"雨、星、粒子、波浪"等群体效果。
- 不要输出函数、表达式、代码或任何非 JSON 内容。`;

export interface GenResult {
  dsl: AnimDSL;
  source: 'ai' | 'mock' | 'fallback';
  model: string;
  neurons: number;
  note: string;
}

/** 从模型文本里挖出第一个完整 JSON 对象 */
export function extractJSON(text: string): unknown | null {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

function modelText(res: unknown): string {
  if (typeof res === 'string') return res;
  if (!res || typeof res !== 'object') return '';
  const o = res as Record<string, any>;
  if (typeof o.response === 'string') return o.response;
  if (Array.isArray(o.choices) && o.choices[0]?.message?.content) return String(o.choices[0].message.content);
  if (typeof o.output_text === 'string') return o.output_text;
  if (o.result && typeof o.result === 'object' && 'elements' in o.result) return JSON.stringify(o.result);
  return '';
}

function neuronsOf(res: unknown): number {
  if (!res || typeof res !== 'object') return 0;
  const o = res as Record<string, any>;
  const n = o.usage?.neurons ?? o.neurons;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

export interface GenerateOptions {
  ai?: AiBinding;
  /** 强制离线模板：本地开发 / 测试 / 额度耗尽时用 */
  forceMock?: boolean;
}

/** 生成动画 DSL：AI 优先，任何异常都降级到离线模板，保证用户永远能看到画面 */
export async function generateDSL(prompt: string, opts: GenerateOptions = {}): Promise<GenResult> {
  const clean = (prompt || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.maxPromptLen);
  const text = clean || '几何体旋转起舞';

  if (opts.forceMock || !opts.ai) {
    return { dsl: mockDSL(text), source: 'mock', model: 'offline-template', neurons: 0, note: '离线模板生成，未调用 Workers AI' };
  }

  try {
    const res = await opts.ai.run(MODEL, {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `动画描述：${text}` },
      ],
      max_completion_tokens: 1536,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      chat_template_kwargs: { enable_thinking: false },
    });
    const txt = modelText(res);
    // 有文本就必须解析出 JSON；仅当模型直接返回 DSL 对象时才走对象分支
    const raw = txt
      ? extractJSON(txt)
      : (res && typeof res === 'object' && 'elements' in res ? res : null);
    if (!raw) throw new Error('模型未返回可解析 JSON');
    const dsl = sanitizeDSL(raw, text);
    const errs = validateDSL(dsl);
    if (errs.length) throw new Error(`DSL 校验失败: ${errs[0]}`);
    return { dsl, source: 'ai', model: MODEL, neurons: neuronsOf(res), note: 'Workers AI 生成' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      dsl: mockDSL(text),
      source: 'fallback',
      model: MODEL,
      neurons: 0,
      note: `AI 不可用已降级为模板：${reason.slice(0, 120)}`,
    };
  }
}
