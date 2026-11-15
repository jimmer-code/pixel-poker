# 第三方许可证

本项目以 AGPL-3.0-only 发布。引入的每个运行时依赖都在这里登记：名称、版本、许可证、用途、来源链接。

| 依赖 | 版本 | 许可证 | 用途 | 来源 |
|---|---|---|---|---|
| @pokertools/evaluator | 2.1.0 | MIT | 牌力评估（5/6/7 张查表，适配层 `packages/evaluator/src/evaluate.ts` 内唯一调用点） | https://github.com/aaurelions/pokertools/tree/main/packages/evaluator |
| Leakproof Preflop Ranges (6max-100bb-norake) | 1.0.0 (commit b642f4f) | CC BY 4.0 | 翻前范围表数据 `data/preflop/6max-100bb/`（署名 + 注明改动 + 链接许可证，见 `data/preflop/README.md`） | https://github.com/a-hanamoto/leakproof-preflop-ranges |
| b-inary/postflop-solver | 锁定 `9d1509f` | AGPL-3.0-or-later | 翻后 GTO 求解引擎，vendored 在 `solver/vendor/`，编进原生批量 CLI 和浏览器 WASM | https://github.com/b-inary/postflop-solver |
| yaml | 2.x | MIT | 下注树 YAML 解析（`@pp/solver`） | https://github.com/eemeli/yaml |
| serde / serde_json / serde_yaml / once_cell / regex / rayon / wasm-bindgen | 见 `solver/Cargo.lock` | MIT / Apache-2.0 | solver 各 crate 的支撑依赖，编进原生 CLI 与 WASM 产物 | crates.io |
| zod | 4.6.7 | MIT | 联机协议消息的运行时校验（`packages/protocol`） | https://github.com/colinhacks/zod |
| fastify | 5.12.8 | MIT | 房间服务器 HTTP 框架（`apps/server`） | https://github.com/fastify/fastify |
| ws | 8.22.1 | MIT | WebSocket 服务器（`apps/server`） | https://github.com/websockets/ws |
| tsx | 4.23.15 | MIT | 直接运行 TS（`apps/server` 的 start 命令；仓库内 TS 包不经构建直接导出） | https://github.com/privatenumber/tsx |
| marked | 18.2.0 | MIT | 把 docs/handbook/*.md 渲染成《扑克手册》阅读页（apps/web/src/learn/handbook） | https://github.com/markedjs/marked |
| React | 19.2.x | MIT | 前端菜单、设置、操作区、结算面板 | https://react.dev |
| react-dom | 19.2.x | MIT | React DOM 渲染 | https://react.dev |
| PixiJS | 8.22.x | MIT | 牌桌 WebGL 渲染（`apps/web`） | https://pixijs.com |
| Josefin Sans SemiBold | v34 | SIL OFL 1.1 | Art Deco 几何展示字体，用于数字与拉丁标签，随前端分发于 `apps/web/public/fonts/`，许可证全文同目录 `OFL-josefin-sans.txt` | https://github.com/googlefonts/josefinsans |
| Barlow Condensed SemiBold/Bold | v13（latin 子集） | SIL OFL 1.1 | 牌面点数、筹码和数字，随前端分发于 `apps/web/public/fonts/`，许可证全文 `OFL-barlow.txt` | https://github.com/jpt/barlow |
| Space Grotesk（可变字重） | v22（latin 子集） | SIL OFL 1.1 | 界面拉丁文字与标题，随前端分发于 `apps/web/public/fonts/`，许可证全文 `OFL-space-grotesk.txt` | https://github.com/floriankarsten/space-grotesk |
| half / flate2 | 见 `solver/Cargo.lock` | MIT / Apache-2.0 | 解库 float16 量化与 gzip 压缩（`solver/core`、`solver/batch`） | crates.io |
