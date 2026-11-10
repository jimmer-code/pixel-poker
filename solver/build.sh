#!/usr/bin/env bash
# 一条命令重新编出原生批量 CLI 和 WASM 产物。
#   产物：solver/target/release/pp-solve-batch
#         packages/solver/wasm/pp_solver_wasm*（被 .gitignore 忽略，不进仓库）
# 已构建且源码没变时秒退：源码内容哈希缓存在 solver/target/.src-hash，
# 与当前哈希一致且两个产物都在就跳过构建（供 pnpm build:solver / pnpm check 每次调用）。
set -euo pipefail
cd "$(dirname "$0")"

NATIVE_BIN=target/release/pp-solve-batch
WASM_JS=../packages/solver/wasm/pp_solver_wasm.js
HASH_FILE=target/.src-hash

if command -v shasum >/dev/null 2>&1; then SHA=(shasum -a 256); else SHA=(sha256sum); fi

# solver 全部源码（清单、lockfile、本脚本、core/batch/wasm/vendor）的内容哈希。
src_hash() {
  find Cargo.toml Cargo.lock build.sh core batch wasm vendor/postflop-solver \
    -type f -not -path '*/target/*' -not -path '*/.git/*' -print0 \
    | sort -z | xargs -0 "${SHA[@]}" | "${SHA[@]}" | cut -d' ' -f1
}

want="$(src_hash)"
if [[ -x "$NATIVE_BIN" && -f "$WASM_JS" && -f "$HASH_FILE" ]] \
  && [[ "$(<"$HASH_FILE")" == "$want" ]]; then
  echo "solver: 源码未变且产物齐全，跳过构建"
  exit 0
fi

cargo build --release -p pp-solver-batch

# 浏览器 WASM：单线程、开 SIMD（simd128）。wasm-pack 没有就装：
#   brew install wasm-pack   或   cargo install wasm-pack
RUSTFLAGS="-C target-feature=+simd128" \
  wasm-pack build wasm --release --target web \
  --out-dir ../../packages/solver/wasm --out-name pp_solver_wasm

mkdir -p target
echo "$want" > "$HASH_FILE"
