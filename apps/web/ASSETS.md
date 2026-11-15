# 素材与第三方许可证

本目录（`apps/web`）是可玩的 Art Deco 牌室。**所有游戏内素材都由代码在运行时生成，不下载也不存放任何外部图片素材。**

## 代码生成的素材

| 素材 | 生成方式 | 文件 |
|---|---|---|
| 牌桌绒毛、桌沿、阴影、背景网格 | PixiJS `Graphics` 画椭圆、矩形与细线 | `src/render/tableRenderer.ts` |
| 扑克牌（正面、背面、四色花色矢量图标） | `Graphics` + 矢量花色 + Pixi `Text` 字体，运行时生成 | `src/render/tableRenderer.ts` |
| 筹码、下注筹码、底池 | `Graphics` 画圆形筹码与数字 | `src/render/tableRenderer.ts` |
| 座位头像 | 色块 + 名字首字，无立绘 | `src/render/tableRenderer.ts` |
| 庄家按钮、行动高亮、赢家框 | `Graphics` 描边/填充 | `src/render/tableRenderer.ts` |
| 站点图标 | 手写 SVG（代码文本，不是下载的位图） | `public/favicon.svg` |
| 截图 | Playwright 运行时截取，仅用于验收 | `e2e/screenshots/*.png` |

## 字体

- 文件：`public/fonts/josefin-sans-semibold.woff2`
- 字体：Josefin Sans SemiBold，几何 Art Deco 风格，数字启用 tabular figures
- 许可证：SIL Open Font License 1.1，全文见 `public/fonts/OFL-josefin-sans.txt`
- 来源：Google Fonts / Josefin Sans
- 用途：PixiJS 画布内的牌面、座位、底池数字与 React 拉丁标签；中文使用系统字体栈

## 运行时依赖许可证

| 依赖 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| pixi.js | 8.22.0 | MIT | 牌桌 WebGL 渲染 |
| react / react-dom | 19.2.x | MIT | 菜单、设置、操作区、结算面板 |
| @pp/evaluator | workspace | AGPL-3.0-only | 牌力描述（`describeHand`）、CSPRNG、洗牌 |
| @pp/engine | workspace | AGPL-3.0-only | 全部规则：发牌、下注轮、边池、摊牌 |
| @pp/bots | workspace | AGPL-3.0-only | `Bot` 接口、`createNoviceBot`、`botView` 公平性深拷贝 |

开发依赖（不随产物分发）：Vite（MIT）、@vitejs/plugin-react（MIT）、TypeScript（Apache-2.0）、Vitest（MIT）、@playwright/test（Apache-2.0）、@types/*（MIT）。

> 根目录的 `THIRD_PARTY_LICENSES.md` 已追加 React、react-dom、PixiJS 和 Josefin Sans（OFL）登记。
