import { LIMITS, sanitizeCode, validateCode, type AnimCode } from '../shared/dsl.ts';
import { mockCode } from '../shared/mock.ts';
import type { AiBinding } from './env.ts';

/** CF Free 计划实测可用且够快：gpt-oss-120b，reasoning low 约 20s 出完整 HTML（DeepSeek V4.1 Flash / GLM-5.3 需 Paid 报 5035；GLM-4.7-Flash 与 Qwen3.8 长输出易触发 Cloudflare 100s 超时） */
export const MODEL = '@cf/openai/gpt-oss-120b';

const SYSTEM = `你是一位顶尖的创意前端工程师和 Motion Designer。用户用一句中文描述想要的动画，你输出一份**完整、自包含、令人惊艳的 HTML 动画文档**。

只输出 HTML 本身：不要解释，不要 Markdown 代码块，不要注释，不要 JSON。

【技术形态】
- 输出完整文档：<\!doctype html><html><head><style>...</style></head><body>...</body></html>
- 所有 CSS / SVG / JS 全部内联，禁止任何外部资源、字体、图片、脚本 URL。
- 根容器固定 720x720：.stage{position:relative;width:720px;height:720px;overflow:hidden}
- 动画必须由 CSS 变量 --t（0..1）驱动：:root / .stage 上的 --t 会被逐帧设置。
- 用 calc(var(--t) * ...)、三角近似、keyframes + animation-delay 等实现确定性动画；同一 --t 必须画出同一帧。
- 如果需要 JS，只能内联一小段用来设置样式，不得依赖网络或异步。

【画面要求】
- 不是 demo，是一支可以直接录成视频的动画短片。
- 分层构图：背景层（渐变/网格/噪点/远景）、主体层（贴合提示词）、氛围层（粒子/光尘/雾/光晕）、前景层（暗角/文字/装饰），至少 4 层。
- 至少 4 套独立运动系统，时间错开：入场、主体运动、粒子爆发、余辉消散、镜头推拉。
- 至少使用 3 种现代 CSS 能力：linear-gradient/radial-gradient、filter/box-shadow、mix-blend-mode、transform、clip-path、mask-image、SVG 滤镜。
- 颜色有主色、辅色、高光色，至少 3 种；画面铺满 720x720，元素分布不要堆在中心。
- 主体必须贴合提示词：烟花要有升空、爆炸、拖尾、余烬；雨要有远近层、斜向速度、地面涟漪；星空要有闪烁、星云、流星；波浪要有波峰波谷与高光。禁止套同一个圆环模板。
- 结尾和开头自然循环或收束。

【自由】
你对 HTML/CSS/SVG 的表达方式没有任何限制。不要偷懒，不要给几十个圆点绕中心转。充分发挥你的创造力。`;

export interface GenResult {
  anim: AnimCode;
  source: 'ai' | 'mock' | 'fallback';
  model: string;
  neurons: number;
  note: string;
}

/** 从模型文本中挖出完整 HTML 文档 */
export function extractHtml(text: string): string | null {
  const fence = text.match(/```(?:html|htm)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : text;
  const start = body.search(/<\!doctype\s+html|<html[\s>]/i);
  if (start < 0) return null;
  const end = body.toLowerCase().lastIndexOf('</html>');
  return (end > start ? body.slice(start, end + 7) : body.slice(start)).trim();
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

/** 生成 HTML 动画：AI 优先，任何异常都降级到离线模板 */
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
      max_completion_tokens: 8192,
      temperature: 0.8,
      reasoning_effort: 'low',
    });
    const html = extractHtml(modelText(res));
    if (!html) throw new Error('模型未返回 HTML 文档');
    const anim = sanitizeCode({
      version: 1,
      title: text.slice(0, LIMITS.maxTitleLen),
      duration: 6000,
      fps: 30,
      width: 720,
      height: 720,
      background: { from: '#070b1e', to: '#251a4a', angle: 135 },
      caption: text.slice(0, LIMITS.maxCaptionLen),
      code: html,
    }, text);
    const errs = validateCode(anim);
    if (errs.length) throw new Error(`HTML 校验失败: ${errs[0]}`);
    return { anim, source: 'ai', model: MODEL, neurons: neuronsOf(res), note: 'Workers AI 生成 HTML 动画' };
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
