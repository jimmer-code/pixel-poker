# solver — postflop-solver 接入

`b-inary/postflop-solver`（Rust，AGPL-3.0）锁定 commit 的薄封装。两个产物共用同一份求解
实现（`solver/core`），保证原生批量与浏览器 WASM 结果一致。

```
solver/
├── vendor/postflop-solver/  # 上游源码 @9d1509f（见 vendor/UPSTREAM.md）
├── core/                    # 规格解析、求解循环、结果导出（pp-solver-core）
├── batch/                   # 原生批量 CLI（pp-solve-batch，多线程 rayon）
├── wasm/                    # wasm-bindgen 封装（单线程，给浏览器 Web Worker 用）
└── build.sh                 # 一条命令编出原生 CLI + WASM 产物
```

下注树配置唯一来源：`data/bet-trees/{default,lite}.yaml`（PLAN 7.2）。原生 CLI 读 YAML
文件；WASM 侧由 `@pp/solver`（TS）读 YAML 转成参数再传进去。

## 构建

```bash
pnpm build:solver        # 仓库根目录，等价于 ./solver/build.sh
```

脚本按 solver 源码树的内容哈希（`solver/target/.src-hash`）判断：源码没变且产物齐全时
秒退，因此可以安全地在 `pnpm check` 里每次调用。

产物：`solver/target/release/pp-solve-batch` 和 `packages/solver/wasm/`（均被 gitignore，
不进仓库）。WASM 构建开启 `simd128`，单线程（浏览器多线程留待 M3 再评估）。

依赖：Rust stable + `wasm32-unknown-unknown` target + `wasm-pack`
（`brew install wasm-pack` 或 `cargo install wasm-pack`）。

## 原生批量 CLI

```bash
solver/target/release/pp-solve-batch input.json -o out.json
```

输入 JSON/YAML（camelCase）：

```json
{
  "oopRange": "66+,A8s+,AJo+,K9s+,KQo,QTs+,JTs,96s+,85s+,75s+,65s,54s",
  "ipRange": "QQ-22,AQs-A2s,ATo+,K5s+,KJo+,Q8s+,J8s+,T7s+,96s+,86s+,75s+,64s+,53s+",
  "board": "Td9d6hQc",
  "pot": 200,
  "effectiveStack": 900,
  "betTreeFile": "../../data/bet-trees/default.yaml",
  "targetExploitabilityPct": 0.5,
  "maxIterations": 1000
}
```

`board` 3/4/5 张决定翻牌/转牌/河牌局面；`betTreeFile` 可换成内联 `betTree` 对象；
`targetExploitabilityPct` 达到即停，缺省跑满 `maxIterations`；`compression: true` 用
16-bit 存储省一半内存；`expandDepth` 控制子节点展开层数（默认 1）。

输出 JSON：`exploitability`（筹码）、`exploitabilityPct`（底池 %）、`iterations`、
`memoryBytes`、`ms`、双方组合列表 `oopHands`/`ipHands`、`root` 节点（动作列表含尺度、
每个组合的频率 `freqs` 与 EV `evs`、按 `expandDepth` 展开的子节点）。

## TS 封装（@pp/solver）

```ts
import { solve } from "@pp/solver";
const res = await solve({
  oopRange: "…", ipRange: "…", board: ["Td","9d","6h","Qc","2s"],
  pot: 200, effectiveStack: 900, betTree: "default",
  targetExploitabilityPct: 0.5,
});
```

Node 直接加载 `packages/solver/wasm/`；浏览器把该目录随应用托管，在 Web Worker 里跑
（`@pp/solver/worker` 是入口文件，YAML 可由调用方 fetch 后经 `betTreeYaml` 传入）。
测试在 `packages/solver/test/`（属于 vitest slow project，`pnpm test:slow` 执行）；
测试不在进程内构建，产物缺失会直接报错提示先跑 `pnpm build:solver`。

## 其他

- `cargo test`（在 `solver/` 目录）跑各 crate 单测。
- 上游 default features 的 bincode 依赖解析问题见 `vendor/UPSTREAM.md`。
