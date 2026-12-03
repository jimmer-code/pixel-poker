# Pixel Poker · 德州牌室

[![Live](https://img.shields.io/badge/live-poker.acity.me-1f7a4d)](https://poker.acity.me) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-lightgrey)](LICENSE)

[![Pixel Poker](.github/assets/screenshot.jpg)](https://poker.acity.me)

边和 AI 打牌边学 GTO 的网页德州扑克。每手牌打完都告诉你这一步该怎么打、为什么，再把你最亏钱的局面挑出来反复练。

**线上：<https://poker.acity.me>**，打开即玩，不用注册。

## 有什么

- **每日训练**：15 分钟一组，错题、快练、实战、小结。
- **自由桌**：和 5 个风格各异的 AI 打 6 人桌。AI 会持续下注、当跟注站、尺度露破绽，思考时间也校准过。
- **局面快练**：一题一个决策，答案由 GTO 解和启发式规则共同校验。
- **漏洞报告与错题本**：统计你每个决策平均少赢多少，按亏损排出最该练的局面。
- **复盘、手册、算牌器**：整手放回桌上重放；查赔率、范围和牌面；胜率计算和心算速查。
- 联机房间（代码已完成，还没部署）。

## 技术

- pnpm monorepo，TypeScript strict，React 19 前端，WebSocket 联机服务端。
- 翻后 GTO 求解基于 [`b-inary/postflop-solver`](https://github.com/b-inary/postflop-solver)（Rust）。同一份求解核心既编译成多线程原生 CLI 批量建解库，也编译成 WASM 在浏览器里跑，两边结果一致。
- 牌力评估、规则引擎和随机数流分包实现。发牌和 Bot 决策用独立的随机数流，复盘可以逐位重现。
- Vitest 单元测试 + 10 万手基准 + Playwright 端到端测试。

## 本地运行

```bash
pnpm install
pnpm check                # 编求解器 + 类型检查 + 全部测试
pnpm --filter web dev
```

需要 Node 24 和 Rust 工具链（编求解器用）。需求与方案见 [`PLAN.md`](PLAN.md)，开发约定见 [`AGENTS.md`](AGENTS.md)。

---

## English

**Pixel Poker** is a browser Texas Hold'em trainer: play AI opponents and learn GTO as you go. Daily 15-minute drills, a 6-max table against five distinct AI personalities, spot drills, leak reports that rank the spots costing you the most, hand replay, a reference handbook and an equity calculator. Live at <https://poker.acity.me>, no sign-up.

Built as a strict-TypeScript pnpm monorepo. Postflop GTO solving wraps [`postflop-solver`](https://github.com/b-inary/postflop-solver) (Rust). The same core compiles to a multi-threaded native CLI for building the solution library and to WASM for in-browser solving, with identical results.

## License

[AGPL-3.0](LICENSE). Third-party components are listed in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
