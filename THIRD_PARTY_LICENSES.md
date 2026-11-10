# 第三方许可证

本项目以 AGPL-3.0-only 发布。引入的每个运行时依赖都在这里登记：名称、版本、许可证、用途、来源链接。

| 依赖 | 版本 | 许可证 | 用途 | 来源 |
|---|---|---|---|---|
| @pokertools/evaluator | 2.1.0 | MIT | 牌力评估（5/6/7 张查表，适配层 `packages/evaluator/src/evaluate.ts` 内唯一调用点） | https://github.com/aaurelions/pokertools/tree/main/packages/evaluator |
| Leakproof Preflop Ranges (6max-100bb-norake) | 1.0.0 (commit b642f4f) | CC BY 4.0 | 翻前范围表数据 `data/preflop/6max-100bb/`（署名 + 注明改动 + 链接许可证，见 `data/preflop/README.md`） | https://github.com/a-hanamoto/leakproof-preflop-ranges |
| b-inary/postflop-solver | 锁定 `9d1509f` | AGPL-3.0-or-later | 翻后 GTO 求解引擎，vendored 在 `solver/vendor/`，编进原生批量 CLI 和浏览器 WASM | https://github.com/b-inary/postflop-solver |
| yaml | 2.x | MIT | 下注树 YAML 解析（`@pp/solver`） | https://github.com/eemeli/yaml |
| serde / serde_json / serde_yaml / once_cell / regex / rayon / wasm-bindgen | 见 `solver/Cargo.lock` | MIT / Apache-2.0 | solver 各 crate 的支撑依赖，编进原生 CLI 与 WASM 产物 | crates.io |
