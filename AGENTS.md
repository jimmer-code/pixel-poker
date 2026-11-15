# pixel-poker

网页德州扑克：单人模式边打 AI 边学 GTO（闯关主线 + 自由桌 + 训练场），联机模式与朋友开房间纯对局。俱乐部绒布视觉，牌桌优先（2026-11-15 前端整体重做，见 PLAN.md §10.1 和 `apps/web/DESIGN.md`）。AGPL-3.0。

- 状态（2026-11-15）：M0–M3 完成；M4 训练闭环完成（首页漏洞报告、局面快练、每日训练、错题本、算牌器 `/calc.html`，实战每手补满 100bb）。联机代码完成未部署。前端已按牌桌优先整体重做并上线（2026-11-15）。批次 T-40～T-43 已合并且上线（2026-11-15）：AI 对手真实性第二轮（c-bet、跟注站、尺度破绽、思考时间校准）、发牌与 Bot 决策独立随机数流（T-41）、牌桌空座位/庄家按钮细节与 AI 角色昵称头像（T-42）、溜入底池翻前启发式表与讲解（T-43）。下一批候选：9 人桌、扩解库（3bet 位置组合/多人池）、转河快练、剥削练习。
- 需求与方案的唯一来源：[`PLAN.md`](PLAN.md)。需求变更先改 PLAN.md 再改代码。
- 单机模式已部署：https://poker.acity.me（首尔机 `tencent`，静态，公开访问无登录），见末尾「运维登记」。批量求解在 InstaBox。

## 开发

- pnpm monorepo，TypeScript strict，Node 24。包直接导出 `src/index.ts`，不需要构建。
- `pnpm install`，`pnpm check`（= `pnpm build:solver` + `pnpm typecheck` + Vitest 全部测试）。
- `pnpm build:solver` 编求解器产物（原生 CLI + `packages/solver/wasm/`），源码没变时秒退。
- `pnpm test` 跑 fast 组 + net 组（apps/server 联机对局，需独占窗口，<60s）；`pnpm test:slow` 跑 slow 组（求解器、10 万手基准、drills 全量）。
- 结构见 PLAN.md 第 11.2 节。已有：`packages/evaluator`（牌、随机数、牌力评估、胜率）、`packages/engine`（规则引擎）、`apps/web/src/training`（训练闭环）。
- 局面快练位于 `apps/web/src/training/spots.ts` 与 `SpotTrainer.tsx`（出题器先用引擎推进局面，再由 advisor 校验 L1/L2 答案）。
- 端到端测试：`pnpm --filter web e2e`（Playwright，全量约 5 分钟）。端口被占时加 `PP_E2E_PORT_BASE=5400` 之类换一组端口。
- 牌桌组件在 `apps/web/src/table/`（`PokerTable`、`ActionPad`、`frame.ts`），所有看牌的页面共用；不要再给某个页面单独画牌。

## 约定

- 牌用两个字符 `"As"`、`"Td"`（`packages/evaluator/src/cards.ts`）。金额全部是整数筹码。
- 所有随机性通过 `Rng` 注入（`seededRng` 用于测试和模拟，`cryptoRng` 用于正式发牌）。不要直接调用 `Math.random`。
- 规则引擎和策略层是纯函数，不依赖 UI。
- **AI 公平性**：Bot 只能拿到 `Observation`（`packages/engine/src/types.ts`），永远拿不到别人的底牌和牌堆。见 PLAN.md 第 6.4.1 节。
- **服务端 GTO**：默认 `PP_SERVER_SOLVER=off`，联机只走翻前表、翻牌解库和 L4；需要实时 L3 时显式启用 `worker`，求解在按房间隔离会话的 worker_threads 中运行。
- 新依赖先核对与 AGPL-3.0 兼容，再登记到 `THIRD_PARTY_LICENSES.md`。
- web 可作为静态站点部署：运行 `pnpm --filter web build` 后托管 `apps/web/dist`，并由服务器提供 COOP/COEP（`same-origin` / `require-corp`）响应头。

## 开发流程

Claude 负责规划和验收；一般任务派给子 agent（前端：dsh + CommandCode DeepSeek V4.1 Flash；其余：Devin `swe-2-flash-max`）。任务单和日志在 `~/workspace/sandbox/tasks/pixel-poker-tasks/`，每个任务一个 worktree `~/workspace/sandbox/tasks/pixel-poker-t-<编号>/`。2026-11-15 的前端重做是 Jimmy 指定由 Claude 亲自完成的，以后改前端同样先遵守 `apps/web/DESIGN.md` 的两条硬规则。

**当前进度和交接说明**：`~/workspace/sandbox/tasks/pixel-poker-tasks/PROGRESS.md`。新会话接手先读它。

## 已完成并入库：InstaBox 翻牌解库（2026-11-14）

全量解库已完成并入库：8 个场景 × 150 个代表翻牌，共 1200 个 `.ppflop`，全部满足 `exploitabilityPct ≤ 0.5`。文件位于 `data/solves/lib/<scenarioId>/<flop>.ppflop`，合并清单为 `data/solves/lib/manifest.jsonl`；可用 `node packages/solver/scripts/validate-solvelib.mjs` 复核。

## 运维登记

- 线上：https://poker.acity.me（单机模式，纯静态；2026-11-15 上线）。联机服务端未部署。
- 登记：`~/ops-hub/portfolio.yaml` 的 `pixel-poker`；部署说明 `~/ops-hub/deploy/pixel-poker/SOURCE.md`。
- 发布：`bash ~/ops-hub/deploy/pixel-poker/deploy.sh`（先提交代码）。
