---
name: pixel-poker
description: A members' card club at night — green felt, ivory cards, brass trim — for one player drilling GTO poker. Table first.
colors:
  bg-0: "#080e0c"
  bg-1: "#0e1713"
  bg-2: "#16231c"
  line: "#27302b"
  felt-hi: "#2a7a55"
  felt-lo: "#0f3f2b"
  ivory: "#f2eddf"
  ivory-2: "#d2caba"
  ivory-3: "#a49e91"
  brass: "#c6a66b"
  brass-soft: "#8d7447"
  card-face: "#f7f2e6"
  card-edge: "#d8cfb9"
  suit-s: "#1b1d1c"
  suit-h: "#cf3a32"
  suit-d: "#2f6fc0"
  suit-c: "#23864f"
  a-fold: "#5d7c9c"
  a-call: "#2e9d6b"
  a-raise: "#d0564a"
  a-allin: "#6b1a22"
  g-best: "#2e9d6b"
  g-ok: "#8fae3e"
  g-mistake: "#d9902b"
  g-blunder: "#d0443a"
typography:
  ui: "Space Grotesk, PingFang SC, Hiragino Sans GB, Noto Sans SC, system-ui"
  numbers: "Barlow Condensed (600/700), tabular figures"
  body: "PingFang SC, Hiragino Sans GB, Noto Sans SC, Microsoft YaHei, system-ui"
---

# Design System: pixel-poker（俱乐部绒布，2026-11-15）

Jimmy 在三个原型里选了方向 A（原型：`designs/2026-11-15-table-first/index.html`）。需求见 PLAN.md §10.1。像素风已经退役。

## 两条硬规则

1. **能看牌的地方都用真牌桌。** 实战、快练、每日训练、复盘、错题本、漏洞榜、选对手，全部是同一个 `PokerTable` 组件；缩略图是它的 `mini` 版。
2. **牌桌能表达的不写成文字。** 不写「你的手牌是…」「你在 BTN」「底池 12bb」。手牌、位置（印在台呢上）、庄家按钮、下注筹码、底池、谁在行动（计时环）、上一个动作（座位上的小标签）、摊牌牌型，都在桌上。教练栏只回答「为什么」。

## 组件（`apps/web/src/table/`）

- `frame.ts`：从公开事件重建每一帧牌桌（`framesFromEvents`），单机、联机、快练、复盘共用。hero 永远坐在下方正中。纯函数，有单测。
- `PokerTable.tsx` + `table.css`：DOM/CSS 牌桌，尺寸全部用容器查询单位（`.pt-stage` 是 size 容器），横向 `wide`（电脑、平板）和竖向 `tall`（手机）两种形状；6 人和 9 人锚点。`mini` 用在缩略图。`onSeatClick` 让座位可点（选对手）。庄家按钮始终贴在庄家姓名牌朝桌心一侧的边上，不压牌、筹码和位置标签；`collapseFolded` 把「本手翻前就弃牌、之后没有动作」的座位收成低对比空位小点（快练、复盘、错题本用，自由桌实战不折叠），位置标签照旧印在台呢上。
- `Card.tsx`：四色牌（黑桃黑、红心红、方块蓝、梅花绿），色盲也能分清。
- `ActionPad.tsx` + `pad.css`：**GTO 的答案长在按钮上**。按钮底色按频率填充，频率最高的标 ★，下面一行写「EV 最高」或「少赚 Xbb」。行动前（L3）或行动后揭晓。键盘 F / C / R / A / 1–9。
- 评级是桌上 hero 旁边的一枚筹码（最佳 / 可接受 / 失误 / 大错），颜色 `--g-*`。
- 座位风格是显式数据（`TableFrame.seat.style`，自由桌从 `Bot.kind` 传下来）：头像配色和姓名牌上的小号标记（岩 / 疯 / 鱼 / 老 / 新 / GTO）都读它；联机座位和旧复盘记录没有这个字段时才退回旧命名前缀。AI 昵称只是展示，Bot 行为、统计、训练记录不读名字。
- `useReplay.ts`：快放一手（发牌 520ms、动作 240ms、盲注 90ms），尊重 reduced motion。

## 版式

- 外壳：`.scr`（全屏列）+ `.bar`（顶栏：返回、标题、本局输赢等少量 chip）。
- 电脑（`layoutFor` = pc）：牌桌 + 右侧 360px 教练栏（`.play.has-side`）。
- 平板：横向牌桌 + 底部抽屉。
- 手机：竖向牌桌 + 按钮区 + 底部抽屉（`.sheet`），抽屉里是同一个教练栏。
- 复盘：牌桌 + 按钮区（停在你的决策点时显示当时的按钮、频率和你点了哪个）+ 时间轴（每个点一个动作，你的决策点按评级上色）+ 侧栏三页「点评 / 范围 / 走势」。
- 列表类页面（复盘列表、错题本、漏洞榜）一律是迷你牌桌缩略图网格（`.thumbs` / `.thumb`）。

## 颜色

- 底色是近黑的墨绿（`--bg-0..2`），分隔线 `--line`。牌桌绒布 `--felt-hi → --felt-lo` 径向渐变，桌沿深棕木。
- 文字象牙色三档（`--ivory`、`--ivory-2`、`--ivory-3`）。唯一强调色是黄铜 `--brass`：主按钮、当前选中、你的头像。
- 动作色：弃牌蓝灰、过牌/跟注绿、下注/加注红、全下深红。评级色：绿 → 黄绿 → 橙 → 红。
- 只做深色主题（牌室在夜里）。

## 字体

- 界面：Space Grotesk（拉丁）+ 系统中文字体。
- 数字：Barlow Condensed 600/700，等宽数字（筹码、bb、百分比、手数）。
- 字体自托管在 `public/fonts/`，许可证在 `THIRD_PARTY_LICENSES.md`。

## 形状与动效

- 圆角：卡片 12–16px，按钮和 chip 全圆角，牌 6% 宽。
- 动效只服务信息：发牌落下、筹码滑向底池、行动计时环、按钮频率填充。`prefers-reduced-motion` 时全部关掉，快放直接跳到最后一帧。

## 不要做

- 不要在牌桌外面再写一遍桌上已有的信息。
- 不要用文字列表展示局面；要展示局面就画一张（迷你）牌桌。
- 不要把启发式（L4）的数字画成 GTO 频率；来源标签一直在教练栏底部。
- 不要再加第二种强调色或浅色主题。
