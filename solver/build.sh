#!/usr/bin/env bash
# 一条命令重新编出原生批量 CLI 和 WASM 产物。
#   产物：solver/target/release/pp-solve-batch
#         packages/solver/wasm/pp_solver_wasm*（被 .gitignore 忽略，不进仓库）
set -euo pipefail
cd "$(dirname "$0")"

cargo build --release -p pp-solver-batch

# 浏览器 WASM：单线程、开 SIMD（simd128）。wasm-pack 没有就装：
#   brew install wasm-pack   或   cargo install wasm-pack
RUSTFLAGS="-C target-feature=+simd128" \
  wasm-pack build wasm --release --target web \
  --out-dir ../../packages/solver/wasm --out-name pp_solver_wasm
