# 动画代码 Studio

**一句话生成编程动画**。移动端 H5，免注册登录；让 Cloudflare 免费大模型直接写 Canvas 动画代码，前端在沙箱中执行，D1 存代码，扫码分享。

```
用户说一句 → Workers AI 写 draw(ctx, t, W, H)
           → Web Worker 沙箱执行代码
           → D1 存代码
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

上线：`npm run d1:create` → 把 `database_id` 填进 `wrangler.jsonc` → `npm run d1:remote` → `npm run deploy`。

完整步骤见 **[部署操作文档.md](./部署操作文档.md)**，架构与取舍见 **[架构设计与选型.md](./架构设计与选型.md)**。

## 核心设计

- **代码即动画**：不再用受限的图元 DSL。模型输出一段纯函数 `draw(ctx, t, W, H)`，想画什么画什么，画面上限由模型代码能力决定。
- **沙箱执行**：代码在独立 Web Worker 里运行，只有 OffscreenCanvas 2D；静态检查禁止网络/DOM/动态执行，超时自动终止。
- **三级降级**：Workers AI 不可用、额度耗尽或返回无效代码时，自动切到 8 套离线代码模板。`?mock=1`、`.dev.vars` 的 `MOCK_AI=1`、请求头 `x-mock-ai: 1` 均可强制离线。
- **双入口**：`anim-studio.<子域>.workers.dev` + `aitv.yiweizhihai.fun`（国内主入口，与 `game.`、`tcm.` 共用同一 zone）。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | 原生 TypeScript + Canvas 2D + esbuild（IIFE），`qrcode-generator` 本地生成二维码 |
| 代码沙箱 | Web Worker + OffscreenCanvas + 静态黑名单 + 1.5s 超时 |
| 后端 | 单个 Cloudflare Worker + Workers Static Assets + Workers AI binding（`@cf/zai-org/glm-4.7-flash`） |
| 数据库 | D1：`scripts` 表存生成代码，参数化查询 |
| 部署 | GitHub → Cloudflare Workers Builds |

## 目录

```
src/shared/     dsl.ts（动画代码契约/规整/校验）  mock.ts（8 主题离线代码模板）
src/worker/     index.ts（路由） ai.ts（AI 生成代码与降级） db.ts（D1） env.ts
src/frontend/   app.ts renderer.ts codeRunner.ts net.ts index.html style.css
migrations/     0001_init.sql
scripts/        build.mjs test.mjs e2e.mjs
wrangler.jsonc  单配置：assets / ai / d1 / workers_dev / routes
public/         构建产物（Workers Static Assets 目录）
```

## 额度与限制

- Workers AI 每天 1 万 Neurons 免费（00:00 UTC 重置）；代码输出一次约 200–500 Neurons，约 20–50 次生成/天。
- Workers AI 没有本地模拟：本地要测真实 AI 用 `npm run dev -- --remote`；`*.workers.dev` 在国内常被污染，国内优先用部署后的自有域名。
- 模型代码必须纯函数：禁用 `Math.random` / `Date` / 网络 / DOM；伪随机请用 seed 与 `Math.sin/cos`。

MIT License。
