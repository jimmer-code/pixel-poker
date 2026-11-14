# 解库文件格式 `.ppflop`（format: `ppflop`）

**version: 1**

一个「场景 × 代表翻牌」一个文件，只存翻牌圈的决策节点（根节点 + 各动作的回应
节点，即求解时 `expandDepth = 1`）。文件本身是 gzip 容器（浏览器
`DecompressionStream("gzip")` 原生可解）。

## 容器布局

```
gzip(
  "PPFL"                    # 4B magic
  version     : u16 LE      # = 1
  headerLen   : u32 LE
  header      : JSON (UTF-8)
  blob        : f16 数组（LE）
)
```

## header JSON

```jsonc
{
  "format": "ppflop",
  "version": 1,
  "solver": "postflop-solver@9d1509f",
  "scenario": "srp-btn-vs-bb",          // data/scenarios/6max-100bb.yaml 的 id
  "flop": "AhKd2c",                      // 代表翻牌具体花色（=文件名）
  "canonicalFlop": "AaKb2c",             // 花色同构规范 key
  "pot": 550,                            // 整数筹码
  "effectiveStack": 9750,
  "betTree": "default",                  // data/bet-trees/default.yaml
  "exploitabilityPct": 0.31,             // 可剥削度（%pot）
  "exploitability": 1.7,                 // 可剥削度（筹码）
  "iterations": 800,
  "ms": 41000.0,
  "memoryBytes": 12345678,               // solver 报告的树内存（未含求解过程峰值）
  "oopHands": ["22","AhKh", ...],        // OOP 组合列表（solver 枚举序，已去掉被牌面阻断的）
  "ipHands": [...],
  "root": {                              // 节点元数据树：结构与数据对应，但不含逐手牌数组
    "kind": "decision",                  // "decision" | "chance" | "terminal"
    "player": "oop",                     // 决策节点才有："oop" | "ip"
    "actions": [                         // 决策节点才有
      { "kind": "check" },
      { "kind": "bet", "amount": 182 }
    ],
    "possibleCards": 49,                 // 机会节点才有
    "children": [ /* 与 actions 对齐的子节点元数据 */ ]
  }
}
```

## blob 布局

按 `root` 元数据树的**先序遍历**顺序，每个 `decision` 节点贡献一段，三段相连：

| 段 | 内容 | 个数 |
|---|---|---|
| freqs | 每个组合在每个动作上的频率 ∈ [0,1] | H×A |
| evs   | 每个组合在每个动作上的 EV | H×A |
| ev    | 每个组合的混合 EV | H |

其中 `H` = 该节点 `player` 一方的组合数（`oopHands`/`ipHands` 长度），
`A` = `actions` 长度；每段按手牌外循环、动作内循环展开（`[h][a]` 行优先）。

**量化**：所有值以 IEEE 754 **float16（LE）** 存储。

- `freqs` 原生就是 [0,1]，直接量化。
- `evs`/`ev` 存的是 **EV ÷ effectiveStack**（保证值域在 ±2 内，f16 绝对误差
  ≤ 2⁻¹⁰ ≈ 0.001）；解码后乘回 `effectiveStack` 得筹码 EV。

解码端（`@pp/solver` 的 `solvelib.ts`）按先序遍历元数据树，decision 节点
依次读 H×A + H×A + H 个 f16 并重建 `NodeStrategy.hands`。

## 入库与分发

- 合格线：`exploitabilityPct ≤ 0.5`（%pot）；超标的解不写文件、只记入
  `manifest.jsonl`（`accepted:false`）。
- 命名：`<库名>/<scenarioId>/<代表翻牌花色>.ppflop`，如
  `sample/srp-btn-vs-bb/AhKd2c.ppflop`。
- 全量库的 `lib/manifest.jsonl` 合并各批次清单并按 `id` 排序；每行保留求解批次的原始字段。
- 实际翻牌 ≠ 代表翻牌时：经 `representativeOf` 找代表，再用
  `suitPermutation`/`remapHands` 把组合按花色置换映回真实组合；非同构
  （`exact=false`）时界面标「近似翻牌」。

## 版本变更

- **v1**（T-10）：初版。
