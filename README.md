# 动画 HTML Studio

**一句话生成视频动画**。移动端 H5，界面仿 DeepSeek 对话式布局，免注册登录；让 Cloudflare Workers Free 计划可用的 Qwen 3.8 27B 直接写一份完整 HTML 动画，前端逐帧渲染并直接输出 MP4 文件。

```
用户说一句 → Qwen 3.8 27B（SSE 流式，Remotion 风格帧驱动）写 HTML/CSS/SVG/JS 动画
           → html-to-image 逐帧渲染到 Canvas
           → WebCodecs H.264 + mp4-muxer 编码为 MP4
           → 对话气泡下方给出可下载的 MP4 文件卡片
```

## 快速开始

```bash
npm install
cp .dev.vars.example .dev.vars     # MOCK_AI=1，本地完全离线、不耗 Neurons
npm run build
npm test                           # 契约单测 + Worker API 端到端模拟
npm run check                      # tsc --noEmit
npm run d1:local
npm run dev                        # 本地离线（--local），http://127.0.0.1:8787/
npm run dev:remote                 # 本地连真实 AI（需能访问 workers.dev）
```

上线：`npm run d1:create` → 把 `database_id` 填进 `wrangler.jsonc` → `npm run d1:remote` → `npm run deploy`。

完整步骤见 **[部署操作文档.md](./部署操作文档.md)**，架构与取舍见 **[架构设计与选型.md](./架构设计与选型.md)**。

## 核心设计

- **HTML 即视频**：不再用受限 DSL 或 Canvas 小函数。模型输出一份自包含 HTML 文档，CSS/SVG/滤镜/混合模式随便用，画面上限就是模型的创作能力。
- **SSE 流式 + 强模型**：`@cf/qwen/qwen3.8-27b`（`reasoning_effort: low` 开启思考）、32768 completion tokens；Worker 用 `/api/generate/stream` 流式转发思考与代码增量，绕开 Cloudflare 代理 100 秒首字节超时；提示词升级为 Remotion 风格帧函数（`interpolate` / `spring` / `Sequence` 思路），支持 CSS `--t/--frame` 与内联 JS `renderFrame(t, frame)`。
- **不限制模型调用**：不做代码黑名单，不做 JSON 包装。
- **对话式 H5**：仿 DeepSeek 极简聊天界面，用户只发一句话，AI 回复中直接给出生成好的 MP4 文件卡片，无预览/分享/时间轴等冗余界面。
- **逐帧渲染**：HTML 由 `--t`（0..1）驱动，前端用 `html-to-image` 把每一帧渲染到 Canvas，再以 12fps 离线逐帧编码为 MP4（WebCodecs H.264 + mp4-muxer）。
- **三级降级**：AI 不可用、额度耗尽或返回无效 HTML 时，自动切到 8 套离线 HTML 模板。`?mock=1`、`.dev.vars` 的 `MOCK_AI=1`、请求头 `x-mock-ai: 1` 均可强制离线。
- **双入口**：`anim-studio.<子域>.workers.dev` + `aitv.yiweizhihai.fun`（国内主入口）。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | 原生 TypeScript + esbuild（IIFE），仿 DeepSeek 移动端对话 H5 |
| 渲染/编码 | `html-to-image` 逐帧栅格化 + `WebCodecs H.264` + `mp4-muxer` 本地生成 MP4 |
| 后端 | 单个 Cloudflare Worker + Workers Static Assets + Workers AI binding |
| 模型 | `@cf/qwen/qwen3.8-27b`（Workers Free 计划可用，SSE 流式，思考 + 代码生成） |
| 数据库 | D1：`scripts` 表存 HTML 原文，参数化查询 |
| 部署 | GitHub → Cloudflare Workers Builds |

## 目录

```
src/shared/     dsl.ts（HTML 动画契约/规整/校验）  mock.ts（8 主题离线 HTML 模板）
src/worker/     index.ts（路由） ai.ts（AI 生成 HTML） db.ts（D1） env.ts
src/frontend/   app.ts renderer.ts recorder.ts net.ts index.html style.css
migrations/     0001_init.sql
scripts/        build.mjs test.mjs e2e.mjs
wrangler.jsonc  单配置：assets / ai / d1 / routes
public/         构建产物（Workers Static Assets 目录）
```

## 额度与限制

- Workers AI 每天 1 万 Neurons 免费（00:00 UTC 重置）；开启最高推理后单次生成约几百到上千 Neurons，约 10–30 次/天。
- 录制在浏览器本地完成，不上传视频，不需要 R2。
- `*.workers.dev` 在国内常被污染；国内优先用 `aitv.yiweizhihai.fun`。

MIT License。
