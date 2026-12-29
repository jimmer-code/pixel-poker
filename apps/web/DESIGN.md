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
2. **牌桌能表达的不写成文字。** 不写「你的手牌是…」「你在 BTN」「底池 12bb」。手牌、位置（姓名牌左侧的黄铜小标签，2026-12-26 从台呢上移过来：试玩里 D 按钮和筹码会压住台呢上的字）、庄家按钮、下注筹码、底池、谁在行动（计时环）、上一个动作（座位上的小标签）、摊牌牌型，都在桌上。教练栏只回答「为什么」。

## 组件（`apps/web/src/table/`）

- `frame.ts`：从公开事件重建每一帧牌桌（`framesFromEvents`），单机、联机、快练、复盘共用。hero 永远坐在下方正中。纯函数，有单测。
- `PokerTable.tsx` + `table.css`：DOM/CSS 牌桌，尺寸全部用容器查询单位（`.pt-stage` 是 size 容器），横向 `wide`（电脑、平板）和竖向 `tall`（手机）两种形状；6 人和 9 人锚点。`mini` 用在缩略图。`onSeatClick` 让座位可点（选对手）。庄家按钮始终贴在庄家姓名牌朝桌心一侧的边上，不压牌、筹码和位置标签。位置在 `hand-start` 时按发了牌的座位算一次，存进 `TableFrame.positionBySeat`，之后弃牌不改；`collapseFolded` 把「本手翻前就弃牌、之后没有动作」的座位收成低对比空位小点（快练、复盘、错题本用，自由桌实战不折叠），收起的小点旁边仍显示位置标签。
- `Card.tsx`：四色牌（黑桃黑、红心红、方块蓝、梅花绿），色盲也能分清。
- `ActionPad.tsx` + `pad.css`：**GTO 的答案长在按钮上**。按钮是 2×2 网格（动作名 | 频率 / 尺度 | EV），按钮底色按频率填充，下面写「EV 最高」或「少赚 Xbb」（手机窄屏只留频率，EV 在教练栏）。**按钮集合只由合法动作和标准尺度决定（`buildChoices`），和建议无关**，建议只往按钮上填数，不增删按钮。行动前（L3）或行动后揭晓。L3 求解超过 500ms 时频率位是闪烁骨架，右上角写「Solving…」。自定义尺度有 ½ / ⅔ / Pot / 2× 底池芯片和「≈ x% pot」读数。键盘 F / C / R / A / 1–9。
- 评级是桌上 hero 旁边的一枚筹码（最佳 / 可接受 / 失误 / 大错 / 未评级），颜色 `--g-*`；未评级（离树全下、固定兜底局面）用象牙灰描边，不显示 EV 损失。单次决策的损失写「−1.8 bb（底池的 7.8%）」，bb/100 只用在统计页。
- 座位风格是显式数据（`TableFrame.seat.style`，自由桌从 `Bot.kind` 传下来）：头像配色和姓名牌左下角的小号角标（中文 岩 / 疯 / 鱼 / 老 / 新 / GTO，英文最多 3 个字母 ROK / MAN / FSH / REG / NEW / GTO；角标不占名字的宽度）都读它；联机座位和旧复盘记录没有这个字段时才退回旧命名前缀。AI 昵称只是展示，Bot 行为、统计、训练记录不读名字。
- `useReplay.ts`：快放一手（发牌 520ms、动作 240ms、盲注 90ms），尊重 reduced motion。

## 版式

- 外壳：`.scr`（全屏列）+ `.bar`（顶栏：返回、标题、本局输赢等少量 chip）。
- 电脑（`layoutFor` = pc）：牌桌 + 右侧 360px 教练栏（`.play.has-side`）。
- 平板：横向牌桌 + 底部抽屉。
- 手机：竖向牌桌 + 按钮区 + 底部抽屉（`.sheet`），抽屉里是同一个教练栏。
- 复盘：牌桌 + 按钮区（停在你的决策点时显示当时的按钮、频率和你点了哪个）+ 时间轴（每个点一个动作，你的决策点按评级上色）+ 侧栏三页「点评 / 范围 / 走势」。
- 列表类页面（复盘列表、错题本、漏洞榜）一律是迷你牌桌缩略图网格（`.thumbs` / `.thumb`）。

## 颜色

- 底色是近黑的墨绿（`--bg-0..3`），分隔线 `--line` / `--line-2`。卡片和面板用 `--panel`（极淡的上亮渐变）加 `--panel-hi` 内高光。牌桌绒布 `--felt-hi → --felt-lo` 径向渐变，桌沿深棕木。
- 文字象牙色三档（`--ivory`、`--ivory-2`、`--ivory-3`）。唯一强调色是黄铜 `--brass`（主按钮和 hero 头像用 `--brass-grad` 渐变）：主按钮、当前选中、你的头像、小节标题 `.eyebrow`。
- 动作色：弃牌蓝灰、过牌/跟注绿、下注/加注红、全下深红。评级色：绿 → 黄绿 → 橙 → 红。
- 默认白天模式（温润象牙白 / 浅暖灰底、墨炭文字、沉稳黄铜、经典俱乐部绿绒牌桌），顶栏右上角单按钮切到黑夜模式（完整保留深绿绒布 + 黄铜金 / 象牙白）。首次访问严格默认白天，不受系统暗色覆盖；状态存 `localStorage`（`pixel-poker.theme`），HTML `<head>` 内联脚本防闪烁，所有页面共用。严禁 `filter: invert()`。

## 字体

- 界面：Space Grotesk（拉丁）+ 系统中文字体。
- 数字：Barlow Condensed 600/700，等宽数字（筹码、bb、百分比、手数）。
- 字体自托管在 `public/fonts/`，许可证在 `THIRD_PARTY_LICENSES.md`。

## 形状与动效

- 圆角：`--radius-sm/md/lg` = 6 / 10 / 14px，按钮和 chip 全圆角，牌 6% 宽。
- 动效只服务信息：发牌落下、筹码滑向底池、行动计时环、按钮频率填充。`prefers-reduced-motion` 时全部关掉，快放直接跳到最后一帧。

## 语言

- 面向英文用户，中文保留。界面文字一律 `tr(en, zh)`，在产生文字的地方调用，不在模块顶层。`?lang=en|zh` 和 localStorage `pixel-poker.lang` 切换。
- 英文用 GTO 学习站的说法（c-bet、3-bet、range advantage、pot odds），短、平实。英文模式下教练栏、复盘、训练营不能出现中文（E2E `i18n-en.spec.ts` 守着）。
- 收入和输赢用中性色（象牙），不用红绿；不用 casino / cash / win money 这类词，bb 是抽象单位。

## 不要做

- 不要在牌桌外面再写一遍桌上已有的信息。
- 不要用文字列表展示局面；要展示局面就画一张（迷你）牌桌。
- 不要把启发式（L4）的数字画成 GTO 频率；来源标签一直在教练栏「GTO strategy」小标题旁。固定兜底局面不画频率条，小标题换成「Rule of thumb」，也不评级。
- 启发式（L4）局面一律不评级（2026-12-26 Jimmy 拍板，由前端拟定）：显示「未评分」徽章，不出 Best/OK/Mistake/Blunder，不计入统计和漏洞；启发式建议和来源标签照常显示，只作参考。只有解库（L2/L3）和翻前范围表（L1）的局面才评级。
- 不要再加第二种强调色；主题只保留白天 / 黑夜两套，共用同一组语义 token（`--bg-*`、`--ivory-*`、`--brass*`、`--panel`、`--a-*`、`--g-*` 等），亮暗切换只换 token。


## 首页与 Pro 页重构（2026-12-29）

- 首页是公开训练台：左栏价值主张（本地 WASM 零延迟求解、免费每日挑战 + 每天 5 题快练）+ 两个 CTA（`open-daily` / `open-practice`）+ 三个事实（WASM / 1,200 翻牌解库 / 5 题每日）；右栏示例牌桌读取应用自带 `vs-rfi-BB-vs-BTN` 的真实 Q4s 混合策略（跟注 50% / 加注 50%），下方是 Pro 价格条（$9.90/月 或 $39 买断）与六个训练入口。
- 有训练记录后右栏换成「今日训练」，下方只显示有真实数据的走势 / 漏洞榜 / 最近几手；没有数据时不画空卡片。
- Pro 页：月度 / 永久价格卡 + 邮箱结账 + Creem 托管支付入口；免费 vs Pro 用语义表格（手机端容器查询叠成单列）；范围预览的 13×13 矩阵直接读取 `rfi-BTN.json`（169 类起手牌、4 手混合策略），不再手写示意数据。
- 所有图标是 `src/ui/Brand.tsx` 里的同笔画 SVG；首页与 Pro 页沿用本文件的绒布 / 黄铜 / 象牙 tokens，不新增强调色。按钮与链接的 hover 仅在 `(hover: hover) and (pointer: fine)` 生效，触控目标 ≥ 44px。
- 主题切换：`src/theme.ts` 管理处状态，`src/ui/ThemeToggle.tsx` 是顶栏右上角的 44px 太阳 / 月亮单按钮（`role="switch"` + `aria-checked`），Legal 静态页用 `src/static-theme.ts`。窄牌桌（390px 示例桌）上姓名牌按内容撑开、D 圆标抬到牌沿上方、GTO / 动作徽章下移错开，保证互不重叠。
