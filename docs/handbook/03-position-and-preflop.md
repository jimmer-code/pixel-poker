# 扑克手册 · 第 3 册：位置与翻前范围

> 这一册回答：**"这个位置、这个局面，这手牌该不该进、怎么进？"**
> 所有范围数字都来自仓库的翻前范围表（`@pp/strategy`，6max 100bb 无抽水），
> 数据来源：Leakproof Preflop Ranges v1.0.0（CC BY 4.0，作者 Leakproof/a-hanamoto，
> 见 `data/preflop/README.md`）。本册每个数字都被测试对着范围表验算。
> 全册用同一手牌讲到底。

---

## 0. 贯穿全册的示例牌

6 人桌现金局，每人 100bb。你拿到 **K♦Q♦**（KQs，同花 KQ）。

同一手牌，三个处境：

- **处境 1**：全员弃牌到你，你在按钮位（BTN）——开不开？
- **处境 2**：枪口位（UTG）开池，你在按钮位——跟、再加注（3bet）还是弃？
- **处境 3**：你在按钮位开池，大盲（BB）对你 3bet——怎么办？

答案全在"位置 + 范围"里。

---

## 1. 位置的价值：后说话的人占便宜

### 一句话

**位置就是行动顺序。** 越靠后行动，你看到别人先亮的态度，信息最多，能打的牌就越多。

### 比喻

像排队砍价：第一个出价的人是盲报，最后一个出价的人看过所有人的表情才开口。按钮位就是"最后一个出价"的位置（翻后永远最后行动），枪口位则是第一个。

### 算一下：各位置开池宽度

前面全弃牌、轮到你首个入池（RFI，开池加注）时，范围表给的答案是：

| 位置 | 开池比例 | 开池尺度 |
|---|---|---|
| UTG（枪口） | 18.2% | 2bb |
| HJ（劫持） | 22.5% | 2bb |
| CO（关位） | 27.8% | 2.5bb |
| BTN（按钮） | 42.5% | 2.5bb |
| SB（小盲） | 43.7% | 3bb |

<!-- check: rfiPct("UTG")=0.182 -->
<!-- check: rfiPct("HJ")=0.225 -->
<!-- check: rfiPct("CO")=0.278 -->
<!-- check: rfiPct("BTN")=0.425 -->
<!-- check: rfiPct("SB")=0.437 -->
<!-- check: pfSize("rfi","UTG","-")=2 -->
<!-- check: pfSize("rfi","HJ","-")=2 -->
<!-- check: pfSize("rfi","CO","-")=2.5 -->
<!-- check: pfSize("rfi","BTN","-")=2.5 -->
<!-- check: pfSize("rfi","SB","-")=3 -->

规律一眼可见：**越靠近按钮，开得越宽**——UTG 只开约 18% 的牌，BTN 开超过四成。原因有二：越晚行动，你要"穿过"的人越少；BTN 还保证翻后永远有位置。SB 开得最宽但尺度最大（3bb），因为 SB 翻后永远没位置，要用更大的注把大盲赶出去或提前结束战斗。

---

## 2. RFI：第一扇门怎么进

### 一句话

**首个入池只用加注和弃牌两个动作，不溜入（limp）。** 开池范围按位置查表。

### 算一下示例牌

你拿 K♦Q♦（KQs）：

- 在 **UTG**：范围表 100% 开池；
- 在 **BTN**：同样 100% 开池。

差别在边缘牌。看 BTN 范围的下沿：22 这种最小对子也 100% 开，A2o 100% 开，Q2s 一半开一半弃，K2o 直接弃。换到 UTG：22 只开约六分之一（约 16.7%），A9o 只开一半，76s 直接弃，A9s 才 100% 开。

<!-- check: pfFreq("rfi","UTG","-","KQs","raise")=1 -->
<!-- check: pfFreq("rfi","BTN","-","KQs","raise")=1 -->
<!-- check: pfFreq("rfi","BTN","-","22","raise")=1 -->
<!-- check: pfFreq("rfi","BTN","-","A2o","raise")=1 -->
<!-- check: pfFreq("rfi","BTN","-","Q2s","raise")=0.5 -->
<!-- check: pfFreq("rfi","BTN","-","K2o","fold")=1 -->
<!-- check: pfFreq("rfi","UTG","-","22","raise")=0.1667 -->
<!-- check: pfFreq("rfi","UTG","-","A9o","raise")=0.5 -->
<!-- check: pfFreq("rfi","UTG","-","76s","fold")=1 -->
<!-- check: pfFreq("rfi","UTG","-","A9s","raise")=1 -->

> 注意混合策略：Q2s 在 BTN 是"一半开一半弃"。GTO 是配比不是圣旨——两张同花 Q 高牌处在边界上，怎么选 EV 几乎一样，混着打让对手读不透。

---

## 3. 面对开池：3bet / 跟注 / 弃牌

### 一句话

**有人开池后，先问自己三个问题：我在哪个位置？开池的是谁？我的牌在哪个档？**

### 比喻

像接发球：球速（开池位置）和落点（你的位置）决定你该防守还是反击。对手越靠前开池，他的范围越强，你就要接得越紧。

### 算一下示例牌（处境 2）

UTG 开池 2bb，你在 BTN 拿 K♦Q♦：范围表的答案是 **100% 3bet**（加到 6bb）。

<!-- check: pfFreq("vs-rfi","BTN","UTG","KQs","raise")=1 -->
<!-- check: pfSize("vs-rfi","BTN","UTG")=6 -->

BTN 对 UTG 开池的整体应对：弃牌 84.6%、跟注 6.0%、3bet 9.4%——**只继续约 15% 的牌**。

<!-- check: pfShare("vs-rfi","BTN","UTG","fold")=0.846 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","call")=0.060 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","raise")=0.094 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","call")+pfShare("vs-rfi","BTN","UTG","raise")=0.154 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","fold")+pfShare("vs-rfi","BTN","UTG","call")+pfShare("vs-rfi","BTN","UTG","raise")=1 -->

为什么这么紧？UTG 自己只开 18.2% 的强范围，你的跟注范围被它压着打，位置优势补不回来。一些代表性手牌：

<!-- check: rfiPct("UTG")=0.182 -->

| 手牌 | BTN vs UTG 的做法 |
|---|---|
| QQ | 3bet 约 83%，跟注约 17% |
| TT | 100% 3bet |
| AQo | 100% 3bet |
| AJs | 3bet 约 75%，跟注约 25% |
| 77 | 跟注约 67%，3bet 约 33% |
| A5s | 3bet 约 75%，弃牌约 25% |
| 87s | 弃牌 |

<!-- check: pfFreq("vs-rfi","BTN","UTG","QQ","raise")=0.8333 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","QQ","call")=0.1667 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","TT","raise")=1 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","AQo","raise")=1 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","AJs","raise")=0.75 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","AJs","call")=0.25 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","77","call")=0.6667 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","77","raise")=0.3333 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","A5s","raise")=0.75 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","A5s","fold")=0.25 -->
<!-- check: pfFreq("vs-rfi","BTN","UTG","87s","fold")=1 -->

### 算一下：换到大盲的视角

BTN 开池 2.5bb，你在大盲：弃牌 50.3%、跟注 37.6%、3bet 12.1%（到 14bb）——**差不多一半的牌都继续**。已经投了 1bb，跟注价格好，所以连 K2s 都跟，但 K2o 弃牌：同花不同花在这里就是生死线。

<!-- check: pfShare("vs-rfi","BB","BTN","fold")=0.503 -->
<!-- check: pfShare("vs-rfi","BB","BTN","call")=0.376 -->
<!-- check: pfShare("vs-rfi","BB","BTN","raise")=0.121 -->
<!-- check: pfSize("vs-rfi","BB","BTN")=14 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","K2s","call")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","K2o","fold")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","A5s","call")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","AJo","call")=0.25 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","AJo","raise")=0.75 -->

而小盲面对 BTN 开池时范围表里**没有跟注**这个选项——弃牌 84.2%、3bet 15.8%（到 11.5bb）。小盲跟进去翻后还是没位置，干脆要么加要么走。

<!-- check: pfShare("vs-rfi","SB","BTN","call")=0 -->
<!-- check: pfShare("vs-rfi","SB","BTN","fold")=0.842 -->
<!-- check: pfShare("vs-rfi","SB","BTN","raise")=0.158 -->
<!-- check: pfSize("vs-rfi","SB","BTN")=11.5 -->

---

## 4. 面对 3bet：开池后的第二次选择

### 一句话

**你的开池范围被 3bet 时，先算防守率，再看手里这手牌落在哪一档：4bet、跟注还是弃牌。**

### 算一下示例牌（处境 3）

你在 BTN 开池 2.5bb，BB 3bet 到 14bb。K♦Q♦ 的答案是 **100% 全下**——这是因为 4bet 尺度已经到 29.5bb，KQs 又强到不愿弃也不愿小跟，直接打光简单。

<!-- check: pfFreq("vs-3bet","BTN","BB","KQs","allin")=1 -->
<!-- check: pfSize("vs-3bet","BTN","BB")=29.5 -->

开池方整体面对 3bet 的应对（条件频率，即"开池以后"的比例）：

| 局面 | 弃牌 | 跟注 | 4bet | 全下 |
|---|---|---|---|---|
| UTG 开池，HJ 3bet | 51.5% | 29.0% | 14.1% | 5.4% |
| BTN 开池，BB 3bet | 66.1% | 20.2% | 5.0% | 8.7% |

<!-- check: pfCond("vs-3bet","UTG","HJ","fold")=0.515 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","call")=0.290 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","raise")=0.141 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","allin")=0.054 -->
<!-- check: pfCond("vs-3bet","BTN","BB","fold")=0.661 -->
<!-- check: pfCond("vs-3bet","BTN","BB","call")=0.202 -->
<!-- check: pfCond("vs-3bet","BTN","BB","raise")=0.050 -->
<!-- check: pfCond("vs-3bet","BTN","BB","allin")=0.087 -->

UTG 继续约一半，BTN 只继续约三分之一——因为 BTN 开池范围本来就宽（42.5%），被 3bet 后宽的部分都得扔。

<!-- check: 1-pfCond("vs-3bet","UTG","HJ","fold")=0.485 -->
<!-- check: 1-pfCond("vs-3bet","BTN","BB","fold")=0.339 -->
<!-- check: rfiPct("BTN")=0.425 -->

UTG 面对 HJ 3bet 的代表性手牌：

| 手牌 | UTG 的做法 |
|---|---|
| AA | 100% 4bet（到 16bb） |
| KK | 4bet 一半，全下一半 |
| AKo | 4bet 约 25%，全下约 75% |
| AQs / KQs | 100% 跟注 |
| TT | 跟注约 83%，4bet 约 17% |
| 77 | 100% 跟注 |
| A5s | 弃牌约 75%，全下约 25% |

<!-- check: pfFreq("vs-3bet","UTG","HJ","AA","raise")=1 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","KK","raise")=0.5 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","KK","allin")=0.5 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","AKo","raise")=0.25 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","AKo","allin")=0.75 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","AQs","call")=1 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","KQs","call")=1 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","TT","call")=0.8333 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","TT","raise")=0.1667 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","77","call")=1 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","fold")=0.75 -->
<!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","allin")=0.25 -->
<!-- check: pfSize("vs-3bet","UTG","HJ")=16 -->

规律：**同花连牌（AQs、KQs）跟注，最强对子加注，边缘同花 A（A5s）混着丢或全下诈唬**。对子大不大决定继续方式，同花决定能不能继续。

---

## 5. 常见误区

### 误区 1：溜入（limp）

我们用的范围表（Leakproof）在首个入池时只有加注和弃牌两个选项。（有些求解器会让小盲混一部分溜入，那是更高阶的打法，本册先不展开。）对新手来说，溜入让你被动挨打：别人一加注你就得用弱范围玩一个大底池。想进池就按尺度加注，不想加就弃。

### 误区 2：把表背死，不看尺度

这些表是 **6 人桌、100bb 有效筹码、无抽水**的解。筹码变浅、对手尺度不一样，范围都会变——例如对手只开 2bb 时大盲该防守得更宽（BB 对 UTG 的 2bb 开池就跟注 47.4%）。

<!-- check: pfShare("vs-rfi","BB","UTG","call")=0.474 -->
<!-- check: pfSize("vs-rfi","BB","UTG")=11 -->

### 误区 3：以为每手牌都有唯一最优解

表里的频率很多是 0.5、0.25——这是混合策略，不是"随便"。意思是这手牌在两可之间，长期打要混着用，让对手没法读你。

### 误区 4：把"继续率"当"赢率"

BTN 对 UTG 只继续 15%，不是说剩下的牌是垃圾，而是对手范围太强、跟注没有好价格。范围对抗讲的是整条范围的位置，不是单手牌的喜好。

---

## 6. 练习题

1. 你在 CO，前面全弃牌。范围表里 CO 开池比例是多少？尺度多大？
2. 你在 BTN 拿 22，前面全弃牌。开不开？换到 UTG 呢？
3. UTG 开池，你在 BTN 拿 AQo，该怎么办？
4. BB 面对 BTN 的 2.5bb 开池：K2s 和 K2o 各怎么做？这说明了什么规律？
5. 你在 SB 面对 BTN 开池，范围表里你能平跟吗？三个动作各占多少？
6. 你 UTG 开池被 HJ 3bet，拿 AA 和 A5s 分别怎么做？

### 答案

1. CO 开池 27.8%，尺度 2.5bb。
   <!-- check: rfiPct("CO")=0.278 -->
   <!-- check: pfSize("rfi","CO","-")=2.5 -->
2. BTN 的 22 是 100% 开池；UTG 的 22 只开约 16.7%（约六分之一）。
   <!-- check: pfFreq("rfi","BTN","-","22","raise")=1 -->
   <!-- check: pfFreq("rfi","UTG","-","22","raise")=0.1667 -->
3. AQo 在 BTN 对 UTG 开池是 100% 3bet（到 6bb）。
   <!-- check: pfFreq("vs-rfi","BTN","UTG","AQo","raise")=1 -->
   <!-- check: pfSize("vs-rfi","BTN","UTG")=6 -->
4. K2s 100% 跟注，K2o 100% 弃牌。同花与不同花在边缘牌上是生与死的差别——同花高牌能听同花，胜率补得上跟注价。
   <!-- check: pfFreq("vs-rfi","BB","BTN","K2s","call")=1 -->
   <!-- check: pfFreq("vs-rfi","BB","BTN","K2o","fold")=1 -->
5. 不能平跟：跟注频率 0，只有 3bet 15.8% 或弃牌 84.2%。
   <!-- check: pfShare("vs-rfi","SB","BTN","call")=0 -->
   <!-- check: pfShare("vs-rfi","SB","BTN","raise")=0.158 -->
   <!-- check: pfShare("vs-rfi","SB","BTN","fold")=0.842 -->
6. AA 是 100% 4bet（到 16bb）；A5s 弃牌约 75%、全下约 25%。
   <!-- check: pfFreq("vs-3bet","UTG","HJ","AA","raise")=1 -->
   <!-- check: pfSize("vs-3bet","UTG","HJ")=16 -->
   <!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","fold")=0.75 -->
   <!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","allin")=0.25 -->

---

## 本册口诀

> **位置越靠后，开得越宽；首个入池只加注。**
> **面对开池先看"谁在哪个位置开的"，同花比不同花多一口气。**
> **被 3bet 后：强对子加注、同花连牌跟注、边缘牌该丢就丢。**
