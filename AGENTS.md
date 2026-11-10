# pixel-poker

网页德州扑克：单人模式边打 AI 边学 GTO（闯关主线 + 自由桌 + 训练场），联机模式与朋友开房间纯对局。像素 / 写实双皮肤。AGPL-3.0。

- 状态：M0 完成（规则引擎、牌力评估与胜率）；下一步批次 2（Bot 框架、翻前范围表）。
- 需求与方案的唯一来源：[`PLAN.md`](PLAN.md)。需求变更先改 PLAN.md 再改代码。
- 计划部署：首尔机 `tencent`，域名 `poker.lemonation.cloud`；批量求解在 InstaBox。上线后在 `~/ops-hub/portfolio.yaml` 登记并在本文件末尾补「运维登记」段。

## 开发

- pnpm monorepo，TypeScript strict，Node 24。包直接导出 `src/index.ts`，不需要构建。
- `pnpm install`，`pnpm check`（= `pnpm build:solver` + `pnpm typecheck` + Vitest 全部测试）。
- `pnpm build:solver` 编求解器产物（原生 CLI + `packages/solver/wasm/`），源码没变时秒退。
- `pnpm test` 跑 fast 组 + net 组（apps/server 联机对局，需独占窗口，<60s）；`pnpm test:slow` 跑 slow 组（求解器、10 万手基准、drills 全量）。
- 结构见 PLAN.md 第 11.2 节。已有：`packages/evaluator`（牌、随机数、牌力评估、胜率）、`packages/engine`（规则引擎）。

## 约定

- 牌用两个字符 `"As"`、`"Td"`（`packages/evaluator/src/cards.ts`）。金额全部是整数筹码。
- 所有随机性通过 `Rng` 注入（`seededRng` 用于测试和模拟，`cryptoRng` 用于正式发牌）。不要直接调用 `Math.random`。
- 规则引擎和策略层是纯函数，不依赖 UI。
- **AI 公平性**：Bot 只能拿到 `Observation`（`packages/engine/src/types.ts`），永远拿不到别人的底牌和牌堆。见 PLAN.md 第 6.4.1 节。
- 新依赖先核对与 AGPL-3.0 兼容，再登记到 `THIRD_PARTY_LICENSES.md`。

## 开发流程

Claude 负责规划和验收；任务派给子 agent（前端：dsh + CommandCode DeepSeek V4.1 Flash；其余：Devin `swe-2-flash-max`）。任务单和日志在 `~/workspace/sandbox/tasks/pixel-poker-tasks/`，每个任务一个 worktree `~/workspace/sandbox/tasks/pixel-poker-t-<编号>/`。

**当前进度和交接说明**：`~/workspace/sandbox/tasks/pixel-poker-tasks/PROGRESS.md`。新会话接手先读它。

## 正在运行：InstaBox 翻牌解库（2026-11-10 起）

5 台 InstaBox（SSH 别名 `instabox-{quant,auto,net,test,agent-browser-x1dg}`）在后台跑全量翻牌解库，接手的人先看这里。

- 规模：8 个场景 × 150 代表翻牌 = 1200 个解。SRP 用 `data/bet-trees/medium.yaml`（每台一次 1 个，最大约 5.1GB），3bet 池用 `default` 树（每块 3 个并行）。每台 180 块、240 个解，预计 2026-11-11 晚完成。
- 每台目录 `/data/workspace/pp-solvelib/`：`queue/`（任务块，按文件名顺序跑）、`done/`（完成标记）、`out/`（`.ppflop` + `manifest.jsonl`）、`logs/run.log`、`status.txt`、`run.pid`。
- 查进度：`bash ~/workspace/sandbox/tasks/pixel-poker-tasks/solvelib-run/status.sh`。
- 断了就续：在那台上 `cd /data/workspace/pp-solvelib && setsid nohup ./run.sh >/dev/null 2>&1 </dev/null &`，已完成的块会跳过（批量程序也会跳过 manifest 里已完成的解）。
- 生成和部署脚本、队列原件：`~/workspace/sandbox/tasks/pixel-poker-tasks/solvelib-run/`（`boxes/deploy.sh`、`boxes/run.sh`）。
- 跑完：把 5 台的 `out/` 用 tar 经 ssh 拉回，合并 manifest，放进 `data/solves/lib/`，然后提交。
- 不要改 InstaBox 的 auto-pause 设置、不要升级套餐或删机器；跑解库期间不要改 `solver/core`、`solver/batch`、`solver/vendor`。
