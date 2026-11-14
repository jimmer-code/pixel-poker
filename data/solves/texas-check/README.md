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

`cases.json` 有 12 个局面：4 个河牌极化（含附录 A 的 50%/100% 理论值，以及 75%/150% 扩展）、2 个河牌一般 SRP、2 个河牌 3bet、2 个转牌（SRP/3bet）和 2 个 lite 翻牌（SRP/3bet）。每个局面都同时覆盖 OOP 根节点和面对下注的回应节点。

两边使用同一公共牌、范围、底池、有效筹码和每街一个下注尺度；`raise` 为空、没有全下动作，TexasSolver 通过同街 `set_bet_sizes ... bet,<pct>` 生成相同的 check/bet 或 call/fold 节点。金额是整数筹码，TexasSolver 的百分比按当前底池折算；本批局面没有需要四舍五入的非整数下注额。转牌和翻牌局面的后续街也使用同一尺度，以便 check/check 后的机会节点结构一致。

存档中的 `texas` 只保留动作频率、组合频率、内部 exploitability 文本和内存观测；TexasSolver 没有稳定导出 EV，`ev` 明确为 `null`。`native` 保存本地 postflop-solver 的小型重放基准，供 slow 测试验证确定性。

## 已知阻塞

`02c8021` 的 console 在最小单组合河牌 sanity check 中给出反向的动作收益：例如弱牌面对强牌时，输出的根节点/回应节点频率与牌力和底池收益相反；改变 regret 符号会得到另一组高 exploitability 策略，不能作为修复。这个问题在 12 个局面的直接比较中表现为多处超过 3pp/5pp（详见 `results.json` 和最终报告），因此结果统一标记 `referenceStatus: "blocked-upstream"`。没有把补丁后的结果冒充 TexasSolver 正式输出，也没有调整参数去凑阈值。

## 重新生成

先按上面的方式在仓库外编译 console，然后在仓库根目录执行：

```bash
TEXASSOLVER_BIN=/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/texassolver/install/console_solver \
  node packages/solver/scripts/texas-check.mjs --run
```

脚本会逐局调用 TexasSolver 和 `solver/target/release/pp-solve-batch`，用 `/usr/bin/time -l` 记录 TexasSolver 的 RSS/footprint，并重写 `results.json`。不带 `--run` 时只打印存档表格；slow 回归测试只调用我们自己的原生求解器，不依赖 TexasSolver 二进制。
