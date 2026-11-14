# TexasSolver 抽查存档

这里保存 M3 抽查所需的最小频率数据。TexasSolver 只在本机离线使用，源码和 console 产物放在仓库外的
`/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/texassolver/`，不进入仓库、不分发、也不对外提供服务，因此不登记到 `THIRD_PARTY_LICENSES.md`。

## 工具版本与编译

- 上游仓库：`bupticybee/TexasSolver` 的 `console` 分支。
- commit：`02c8021ee1307c18aa1e76b772c6ae1451601bc6`。
- 目标：`install/console_solver`，Apple Silicon arm64，CMake Release 构建。
- 本机额外参数：Homebrew `libomp`（`/opt/homebrew/opt/libomp`），CMake 传入
  `OpenMP_C_FLAGS`/`OpenMP_CXX_FLAGS`、`OpenMP_omp_LIBRARY` 和
  `CMAKE_EXE_LINKER_FLAGS=-L/opt/homebrew/opt/libomp/lib -lomp`；旧版 bundled pybind11 在 Python 3.12 下需要一个只用于 CMake 探测的 `distutils.sysconfig` shim。
- 官方样例 `resources/text/commandline_sample_input.txt` 已实测跑通；样例 36.38 秒，`/usr/bin/time -l` 的峰值 RSS 约 933 MiB、peak footprint 约 953 MiB，输出约 23.5 MiB。

## 局面对齐

`cases.json` 有 12 个局面：4 个河牌极化（含附录 A 的 50%/100% 理论值，以及 75%/150% 扩展）、2 个真实范围河牌（SRP/3bet）、2 个小范围河牌 3bet、2 个真实范围转牌（SRP/3bet）和 2 个 lite 翻牌。真实范围局面通过 `scenarioId` 从 `data/scenarios/6max-100bb.yaml` 解析；实测 TexasSolver 根节点组合数为 421/133（河牌）和 440/139（转牌）。每个局面都同时覆盖 OOP 根节点和面对下注的回应节点。

两边使用同一公共牌、范围、底池、有效筹码和每街一个下注尺度；`raise` 为空、没有全下动作，TexasSolver 通过同街 `set_bet_sizes ... bet,<pct>` 生成相同的 check/bet 或 call/fold 节点。金额是整数筹码，TexasSolver 的百分比按当前底池折算；本批局面没有需要四舍五入的非整数下注额。转牌和翻牌局面的后续街也使用同一尺度，以便 check/check 后的机会节点结构一致。

存档中的 `texas` 只保留动作频率、组合频率、最终 exploitability 文本和内存观测；TexasSolver 没有稳定导出 EV，`ev` 明确为 `null`。`native` 保存本地 postflop-solver 的小型重放基准，供 slow 测试验证确定性。

## 返工 1 排查证据

### 1. 范围解析

TexasSolver 的 `src/tools/PrivateRangeConverter.cpp` 明确按长度分支：长度 2 的 `AA` 展开 6 个组合，长度 3 的 `T9o` 展开 12 个组合，长度 4 的 `AdAc` 才是单个精确组合，并设置 `has_exact_combo`。类别理论局面 `AA,66,T9o` + `QQ` 的导出 JSON 实测为 OOP 24 组合、回应 6 组合；因此首轮使用精确组合不是“被静默忽略”，但返工后已改为类别范围作为正式理论证据。

### 2. 玩家/位置映射

`src/tools/CommandLineTool.cpp` 把 `set_range_ip`/`set_range_oop` 原样传给 `PokerSolver::train`；`src/runtime/PokerSolver.cpp` 将第一个参数放入 `range1`、第二个放入 `range2`；`src/solver/PCfrSolver.cpp` 设置 `ranges[0]=range1`、`ranges[1]=range2`。`src/GameTree.cpp` 的根 `ActionNode` 固定 `player=1`，下一节点为 `1-player`。返工存档实测保留了这层证据：TexasSolver 根 `player=1`、回应 `player=0`；本地引擎对应 `oop`、`ip`。根节点组合数也与 OOP 范围、回应节点组合数与 IP 范围一致。

### 3. JSON 动作和组合顺序

`GameTree::buildAction` 按 `check,bet` 和 `call,raise,fold` 的循环顺序同时 push `actions` 与 `childrens`；`DiscountedCfrTrainable::dump_strategy` 按同一个 action-major 索引 `[action][private_id]` 输出频率数组。`PCfrSolver::reConvertJson` 再把这两个数组写入 JSON，并按 `PrivateCards::toString()` 输出组合。返工脚本按 `actions` 文本建立动作 key，按组合字符串建立 map，不依赖数组位置；同时关闭 suit isomorphism。返工报告中的 `rangeCounts` 和原始动作片段可复核这点。

### 4. 类别理论局面的最小复现

返工后脚本显式传入 `-r <texassolver>/install/resources`，并在启动前校验 `compairer/card5_dic_sorted.txt`。此前无 `-r` 时资源目录为空，牌力字典没有加载，才会出现所有组合下注、QQ 全跟的假结果；该配置错误已修复。

修复资源路径后，board=`2s,3d,4h,5c,Kd`、pot=100、effective stack=400、`set_range_oop AA,66,T9o`、`set_range_ip QQ` 的类别局面与理论值接近：50% bet 的 TexasSolver 诈唬占比 24.81%、跟注 68.23%，100% 为 32.10%/51.10%，150% 为 38.34%/38.60%，75% 为 29.43%/59.51%；本地引擎对应 25.35%/68.42%、32.92%/49.95%、37.20%/39.85%、29.91%/58.33%。

资源路径、范围、映射、动作顺序和花色字符串均已排除后，12 个局面按 `comparable`/`differs` 如实标记。`differs` 局面记录收敛、树一致性和逐组合差异分析；没有调参数凑结果，也没有修改 TexasSolver 源码。

## 重新生成

先按上面的方式在仓库外编译 console，然后在仓库根目录执行：

```bash
TEXASSOLVER_BIN=/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/texassolver/install/console_solver \
PP_TEXAS_RESOURCES=/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/texassolver/install/resources \
  node packages/solver/scripts/texas-check.mjs --run
```

脚本会在启动前校验 `resources/compairer/card5_dic_sorted.txt`，逐局调用 TexasSolver 和 `solver/target/release/pp-solve-batch`，用 `/usr/bin/time -l` 记录 TexasSolver 的 RSS/footprint，并重写 `results.json`。不带 `--run` 时只打印存档表格；slow 回归测试只调用我们自己的原生求解器，不依赖 TexasSolver 二进制。
