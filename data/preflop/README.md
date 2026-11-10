# 翻前范围表数据

`6max-100bb/` 下的 JSON 是本项目的 `PreflopTable`（类型见
`packages/strategy/src/preflop/types.ts`），共 78 张：

- 5 张 RFI（UTG/HJ/CO/BTN/SB 首个入池）
- 15 张 vs-RFI、15 张 vs-3bet、15 张 vs-4bet、15 张 vs-5bet（所有合法位置对）
- 13 张 vs-4bet-allin（`vs-4bet-allin-*.json`，`spot.facing="allin"`）：
  上游同一位置对有「定尺 4bet」和「4bet 全下」两条 line，全下线动作
  只有 fold/allin。转换时把 hero 的 `allin` 动作记为 `call`（面对全下，
  跟注就是全下，与引擎合法动作一致），表内只含 call/fold。
  上游 (BTN,UTG)、(BTN,CO) 两对没有全下节点，故比定尺表少 2 张；
  这两对在查询层由定尺表合成兜底（`call = 原 call+allin(+raise)`，
  `fold = 原 fold`，标 `synthetic:true`、id 加 `-synth`），
  不写成本目录的数据文件。

## 来源与署名

数据由机器转换自 **Leakproof Preflop Ranges v1.0.0 (6max-100bb-norake)**：

- 上游仓库：<https://github.com/a-hanamoto/leakproof-preflop-ranges>
- 上游 commit：`b642f4fa35c78119333b07deb1016c87f4caa026`
- 许可证：**CC BY 4.0** — <https://creativecommons.org/licenses/by/4.0/>
- 原作者：Leakproof（a-hanamoto）
- **改动说明**：从上游 `nodes.json` 机器转换为本项目的 `PreflopTable` JSON
  格式；动作名映射为本项目的 `fold/call/raise/allin`，定尺加注记为
  `raiseSizeBb`；频率值原样转录，未重新取整；每个类别的 `reach`
  （到达该决策节点的概率）按上游原样保留，仅在 ≠1 时记录。
  上游同一局面存在两条 line（4bet 为定尺加注 vs 全下）时两条都保留：
  定尺线是 `vs-4bet-*.json`（spot 无 `facing` 字段），全下线是
  `vs-4bet-allin-*.json`（`spot.facing="allin"`，hero 的 allin 动作
  转记为 `call`）。

转换脚本：`convert-leakproof.mjs`（输入是上游 `nodes.json` 的本地副本，
默认路径 `../pixel-poker-tasks/ref/leakproof-6max-100bb-norake-1.0.0-nodes.json`，
可用参数覆盖）：

```sh
node data/preflop/convert-leakproof.mjs [nodes.json 路径]
```

数据假设：6 人桌现金局、100bb 有效筹码、无抽水（norake）。
