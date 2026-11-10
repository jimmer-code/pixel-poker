# 翻牌集（data/flops/）

`index.json` 由 `packages/solver/scripts/gen-flops.mjs` 生成（确定性，无随机）：

```sh
node packages/solver/scripts/gen-flops.mjs [--count 150]
```

## 花色同构（canonical flop）

22100 个真实翻牌（C(52,3)）按花色同构归并为 **1755** 种。规范形式：三张牌
按点数降序排列，花色按出现顺序抽象为 `a/b/c`；同点数的牌有多种排法时（对子、
三条面）取字典序最小的 key。例：

- `As Kd Qh` → `AaKbQc`（彩虹）
- `As Ks Qs` → `AaKaQa`（同花）
- `As Ah Kd` → `AaAbKc`（对子面）
- `As Ah Ad` → `AaAbAc`（三条面）

每条记录 `weight` = 归并到该规范形的真实翻牌数，权重和 = 22100。
`index.json` 的 `flops[]` 即这 1755 条（key / weight / example）。

## 代表翻牌（150 个）

选法 = 分层 + 层内铺开：

1. **分层**：`层 = (对子结构, 花色结构, 关键点数)`。
   - 对子结构 `pairing`：unpaired / paired / trips。
   - 花色结构 `suitShape`：mono（三色同花）/ tt0/tt1/tt2（两张同花，非对子面
     下标是点数降序规范序里单花色那张的位置）/ rainbow。对子两色面只有一类
     同构纹理（对子两张必然异色，只可能踢脚与对子其一同花），统一记 tt1；
     三条面三花色必然全异，自然落 rainbow。
   - 关键点数：unpaired 取最高牌，paired 取对子点数，trips 单层。
   - 实际非空层 82 个。
2. **名额**：每层保底 1 个；剩余名额按「层内规范形权重和」最大余数法分配，
   使名额大致正比于真实翻牌数。
3. **层内选点**：先取 medoid（与同层其他候选的点数距离和最小），再按
   farthest-first 依次加入离已选点最远的候选，直到名额满。距离 = 点数降序
   序列的 |Δr| 之和（层内对子/花色结构相同）。

## 相似度与映射

`map`：每个规范 key → 最近的代表下标。**距离定义**（`flopDistance`）：

```
d = 100·|对子结构序差| + 10·|花色结构序差| + Σ|r_i − r'_i|
    对子结构序：unpaired=0, paired=1, trips=2
    花色结构序：mono=0, tt0=1, tt1=2, tt2=3, rainbow=4
    r_i：点数降序序列（含对子重复位）
```

即先比纹理类别，同类别内比点数距离；并列取 key 较小者。

TS 侧：`canonicalFlop(cards)`、`representativeOf(flop)`、
`suitPermutation` / `remapHands`（`@pp/solver` 的 `flops.ts`）。
