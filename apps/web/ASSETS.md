# 素材与第三方许可证

本目录（`apps/web`）是俱乐部绒布风格的牌室。**所有游戏内素材都由代码在运行时生成，不下载也不存放任何外部图片素材。**

## 代码生成的素材

| 素材 | 生成方式 | 文件 |
|---|---|---|
| 牌桌绒布、桌沿、位置字样 | CSS 径向渐变与边框（容器查询单位） | `src/table/PokerTable.tsx`、`src/table/table.css` |
| 扑克牌（正面、背面、四色花色） | DOM + CSS，花色用 Unicode 字符 | `src/table/Card.tsx` |
| 下注筹码、底池 | CSS 圆形筹码与数字 | `src/table/PokerTable.tsx` |
| 座位头像 | 色块 + 名字首字，无立绘 | `src/table/PokerTable.tsx` |
| 庄家按钮、行动计时环、评级筹码 | CSS | `src/table/table.css` |
| 站点图标 | 手写 SVG（代码文本，不是下载的位图） | `public/favicon.svg` |
| 截图 | Playwright 运行时截取，仅用于验收 | `e2e/screenshots/*.png` |

## 字体

- 界面：Space Grotesk（`public/fonts/space-grotesk-var.woff2`，SIL OFL 1.1，全文 `OFL-space-grotesk.txt`）
- 数字：Barlow Condensed 600/700（`public/fonts/barlow-condensed-*.woff2`，SIL OFL 1.1，全文 `OFL-barlow.txt`）
- 中文使用系统字体栈

## 运行时依赖许可证

| 依赖 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| react / react-dom | 19.2.x | MIT | 菜单、设置、操作区、结算面板 |
| @pp/evaluator | workspace | AGPL-3.0-only | 牌力描述（`describeHand`）、CSPRNG、洗牌 |
| @pp/engine | workspace | AGPL-3.0-only | 全部规则：发牌、下注轮、边池、摊牌 |
| @pp/bots | workspace | AGPL-3.0-only | `Bot` 接口、`createNoviceBot`、`botView` 公平性深拷贝 |

开发依赖（不随产物分发）：Vite（MIT）、@vitejs/plugin-react（MIT）、TypeScript（Apache-2.0）、Vitest（MIT）、@playwright/test（Apache-2.0）、@types/*（MIT）。

> 根目录的 `THIRD_PARTY_LICENSES.md` 已追加 React、react-dom、Space Grotesk 和 Barlow Condensed（OFL）登记。
