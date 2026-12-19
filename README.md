# 动画 DSL Studio

**一句话生成编程动画**。移动端 H5，免注册登录，点开即是可播放的动画界面；支持链接进入与扫码进入，双入口、全 Cloudflare 免费层。

```
用户说一句 → Worker + Workers AI binding 生成动画 DSL
           → 前端 Canvas 2D 解释渲染
           → MediaRecorder 录成 WebM 导出
           → D1 存脚本、R2 存成片
```

## 快速开始

```bash
npm install
cp .dev.vars.example .dev.vars     # MOCK_AI=1，本地完全离线、不耗 Neurons
npm run build
npm test                           # 共享层单测 + Worker API 端到端模拟
npm run check                      # tsc --noEmit
npm run d1:local
npm run dev                        # http://127.0.0.1:8787/
```

上线：`npm run d1:create` → 把 `database_id` 填进 `wrangler.jsonc` → `npm run d1:remote` → `npm run r2:create` → `npm run deploy`。

完整步骤见 **[部署操作文档.md](./部署操作文档.md)**，选型与数据模型见 **[架构设计与选型.md](./架构设计与选型.md)**。

## 核心设计

- **LLM 只产出声明式 JSON（DSL），不产出可执行代码**：前端用 Canvas 2D 解释执行，无 `eval`、无 XSS 注入面；产物可校验、可入库、可 `?s=<id>` 深链复现。
- **渲染与录制都在浏览器**：`canvas.captureStream()` + `MediaRecorder`，不吃 Workers 请求、CPU 和 Neurons。
- **三级降级**：Workers AI 不可用 / 额度耗尽 / 返回非 JSON 时，自动切到离线模板生成器；`MOCK_AI=1`、`?mock=1`、请求头 `x-mock-ai: 1` 均可强制离线。
- **双入口**：`anim-studio.<子域>.workers.dev` + `anim.yiweizhihai.fun`（国内主入口，与 `game.`、`tcm.` 共用同一 zone）。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | 原生 TypeScript + Canvas 2D + esbuild（IIFE），`qrcode-generator` 本地生成二维码 |
| 后端 | 单个 Cloudflare Worker + Workers Static Assets + Workers AI binding（`@cf/zai-org/glm-4.7-flash`） |
| 数据库 | D1：`scripts` / `videos` 两张表 + 索引，参数化查询 |
| 对象存储 | R2：`videos/<id>.webm` |
| 部署 | GitHub → Cloudflare Workers Builds（或 GitHub Actions） |

## 目录

```
src/shared/     dsl.ts（类型/规整/校验/插值）  mock.ts（8 主题离线模板）
src/worker/     index.ts（路由） ai.ts（生成与降级） db.ts（D1） env.ts
src/frontend/   app.ts renderer.ts recorder.ts net.ts index.html style.css
migrations/     0001_init.sql
scripts/        build.mjs test.mjs e2e.mjs
wrangler.jsonc  单配置：assets / ai / d1 / r2 / workers_dev / routes
public/         构建产物（Workers Static Assets 目录）
```

## 额度与限制

- Workers AI 每天 1 万 Neurons 免费（00:00 UTC 重置），本场景约 400–600 次生成/天；**前沿模型（GLM-5.3 / DeepSeek V4 / Kimi）需 Workers Paid**，Free 调用会 403，工程会自动降级。
- Workers AI 无本地模拟：`wrangler dev` 开真实 AI 也会计费，本地请保持 `MOCK_AI=1`。
- iOS Safari 对 MediaRecorder / WebM 支持不完整，导出建议桌面 Chrome 或安卓 Chrome。
- `*.workers.dev` 在中国大陆访问不稳定，国内请用自有域名入口；绑 Custom Domain 不需要 ICP 备案。

MIT License。
