# postflop-solver vendored 源码

- 上游仓库：https://github.com/b-inary/postflop-solver
- 锁定 commit：`9d1509fe5077d019825f833eed04b16d342dfda1`（main HEAD，2023-10-01，`docs: update README`）
- 取得日期：2026-11-10
- 许可证：AGPL-3.0-or-later（`postflop-solver/LICENSE` 原样保留）

上游自 2023 年起停止开源维护，因此锁定 commit、不跟进更新（PLAN.md 第 7.2 节）。
目录内容来自该 commit 的 `git archive`，原样导入后单独提交；我们的修改全部在其后的提交里，方便与上游对照。

## 我们的修改

1. `src/action_tree.rs`：修复新版 rustc（1.94+）报错的 `dangerous_implicit_autorefs`。
   `current_node` / `current_node_skip_chance` 里 `(*node).children[i]` 会对裸指针解引用结果
   隐式取引用，按编译器建议改成显式 `(&(*node).children)[i]`，共 3 处，行为不变。

## 构建注意

- 默认 feature 里的 `bincode = "2.0.0-rc.3"` 会被解析到 bincode 2.0.x 正式版（API 已改，编译失败）。
  我们用不到存盘/读盘功能，`solver/*` 各 crate 一律以 `default-features = false` 依赖本库
  （批量 CLI 只开 `rayon`）。若要按上游默认 feature 单独构建，需先把 bincode 锁回
  `2.0.0-rc.3`：`cargo update -p bincode --precise 2.0.0-rc.3`。
