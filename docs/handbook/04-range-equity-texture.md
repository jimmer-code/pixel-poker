# 扑克手册 · 第 4 册：范围、权益与牌面纹理

> 这一册回答：**"这个牌面更帮谁？我的牌到底有多能打？"**
> 从"手牌对手牌"升级到"范围对范围"：权益、权益实现、范围优势、坚果优势、干湿牌面。
> 全册用同一个局面讲到底，权益数字全部由 `@pp/evaluator` 实算，范围来自第 3 册的翻前表。

---

## 0. 贯穿全册的示例牌

6 人桌 100bb。你在 **BTN** 拿 **A♦Q♦**，开池 2.5bb，**BB** 跟注。

按第 3 册的范围表，这是一个典型的单次加注底池（SRP，BTN vs BB）：

- 你的范围：BTN 开池范围，占全部起手牌 42.5%；
- 对手的范围：BB 面对 BTN 开池的跟注范围，占全部起手牌 37.6%。

<!-- check: rfiPct("BTN")=0.425 -->
<!-- check: pfShare("vs-rfi","BB","BTN","call")=0.376 -->

翻牌两种截然不同的发法：

- **干燥面**：K♦7♠2♣——没有同花可能，顺子也几乎接不上；
- **湿润面**：T♦9♦6♥——同花、顺子听牌满天飞（第 1 册的示例牌面）。

---

## 1. 手牌对手牌 → 范围对范围

### 一句话

**翻后你永远不知道对手的具体牌，只能算"我的牌 / 我的范围 vs 他的范围"。** 权益（equity）就是"全部发完以后，你平均能分到多少底池"。

### 比喻

像两支球队的阵容深度：单挑比的是王牌对王牌，范围对范围比的是整支队对整支队。你手里的 A♦Q♦ 是"王牌之一"，但真正决定强弱的，是双方整份名单碰在一起的结果。

### 算一下示例牌

用 `rangeVsRange` 把 BTN 开池范围和 BB 跟注范围对打（权重来自翻前表）：

| 翻牌 | BTN 范围权益 | BB 范围权益 |
|---|---|---|
| K♦7♠2♣（干） | 57.1% | 42.9% |
| T♦9♦6♥（湿） | 52.6% | 47.4% |
| A♠8♦3♣（A 高干面） | 58.5% | 41.5% |

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.429 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.474 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","As8d3c")=0.5855 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","As8d3c")=0.4145 -->

你的 A♦Q♦ 具体一手 vs BB 的跟注范围：

| 翻牌 | A♦Q♦ vs BB 跟注范围 |
|---|---|
| K♦7♠2♣ | 58.1% |
| T♦9♦6♥ | 67.6%（坚果同花听牌 + 两张高牌） |
| T♦9♦6♥ 转牌 Q♣ | 80.5%（顶对顶踢 + 同花听牌） |

<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6h")=0.676 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6hQc")=0.805 -->

> 注意第三行：湿面上你的单手牌权益反而更高——大听牌 + 高牌在湿面很强。这和"湿面对进攻方不利"不矛盾：范围整体的权益掉了，但你的具体手牌恰好是受益的那类。

---

## 2. 权益与权益实现

### 一句话

**权益是"全发完的平均份额"；权益实现（equity realization）是你实际能拿到的比例。** 有的牌天生拿不满自己的权益。

### 比喻

权益像合同上的工资，实现像实际到手——要扣税。没位置、听牌结构差、打法被动的牌，"税"就高。

### 算一下：权益高 ≠ 好打

同样是 K♦7♠2♣ 牌面、同样对 BB 跟注范围：

| 手牌 | 权益 | 为什么实际难打 |
|---|---|---|
| 7♥6♥（中对弱踢） | 64.1% | 中了对子但踢脚小，三条街打出去常输大的赢小的 |
| Q♥J♥（两张高牌） | 39.7% | 权益低但有位置、有听牌发展，反而容易超水平发挥 |
| A♦Q♦ | 58.1% | 高牌 + 同花后门，实现程度高 |

<!-- check: equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")=0.641 -->
<!-- check: equityVs("QhJh","vs-rfi/BB/BTN/call","Kd7s2c")=0.397 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->

7♥6♥ 的账面权益比 A♦Q♦ 高约 6 个百分点，但实战中更难兑现：容易被加注赶走、河牌发高张就成猜谜。而 A♦Q♦ 有位置、有听牌，实际拿到的往往比账面多。

<!-- check: 100*(equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")-equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c"))=6 -->

---

## 3. 范围优势与坚果优势

### 一句话

**范围优势：整体上谁的范围更强；坚果优势：谁的范围里"最强的那几手牌"更多。** 两者决定你该不该下注、下多大。

### 比喻

范围优势是球队平均实力，坚果优势是队里有多少个明星球员。平均实力弱一点的队，也可能靠明星偷走比赛。

### 算一下示例牌

把两个范围里的每手组合都在牌面上评估一遍，看"成牌档位"的分布（权重按翻前表）：

**K♦7♠2♣（干面）**

| 成牌档位 | BTN 范围 | BB 范围 |
|---|---|---|
| 两对及以上 | 4.0% | 3.1% |
| 三条及以上 | 1.8% | 0.7% |
| 顺子及以上 | 0.0% | 0.0% |

<!-- check: tierShare("rfi/BTN","Kd7s2c","two-pair")=0.040 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","two-pair")=0.031 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","trips")=0.018 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","trips")=0.007 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","straight")=0 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","straight")=0 -->

**T♦9♦6♥（湿面）**

| 成牌档位 | BTN 范围 | BB 范围 |
|---|---|---|
| 两对及以上 | 4.2% | 3.2% |
| 三条及以上 | 2.4% | 1.6% |
| 顺子及以上 | 0.6% | 0.9% |

<!-- check: tierShare("rfi/BTN","Td9d6h","two-pair")=0.042 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","two-pair")=0.032 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","trips")=0.024 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","trips")=0.016 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","straight")=0.006 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->

两个牌面你都有范围优势（57.1% / 52.6% 权益占优）和坚果优势（最强档位占比更高）。但注意湿面最后一行：**BB 的现成顺子反而比你多**——他的跟注范围更集中在连张同花牌上，湿面正中下怀。这就是"坚果优势可以换手"：整体你占优，但对手那部分能成顺子的组合，让他的加注有了牙。

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->

---

## 4. 干湿牌面：下注倾向从哪来

### 一句话

**干牌面：高张、断开、没听牌，谁范围优谁小注高频；湿牌面：听牌多、成牌近，大注低频更常见。**

### 算一下示例牌

对照两个牌面的三个特征：

| | K♦7♠2♣（干） | T♦9♦6♥（湿） |
|---|---|---|
| BTN 范围权益 | 57.1% | 52.6% |
| BTN ≥ 两对占比 | 4.0% | 4.2% |
| BB 现成顺子占比 | 0.0% | 0.9% |
| A♦Q♦ vs BB 范围 | 58.1% | 67.6% |

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","two-pair")=0.040 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","two-pair")=0.042 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","straight")=0 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6h")=0.676 -->

推论（对应口诀"范围优势大 → 小注高频"）：

- **干面**你全面领先、对手几乎没有反击资本：小注高频 c-bet，用便宜的价格持续施压；
- **湿面**你优势缩水、对手顺子比例反超：大注低频——用更大的注让听牌付钱，同时留一部分过牌控制底池。

具体的尺度和频率属于下一册（下注尺度）和求解器数据，这里先记住"纹理 → 优势 → 倾向"这条链。

---

## 5. 常见误区

### 误区 1：拿单手牌权益当范围结论

"我这手牌 67% 权益"只在你的手牌层面成立。范围层面（52.6%）才决定整体打法。两者会打架：湿面上你的范围整体变弱，但你的大听牌恰好变强。

### 误区 2：忘了范围是加权的

BB 的跟注范围不是"37.6% 的牌平均出现"——每手组合都带翻前频率权重。算权益、算档位占比都要按权重来，这就是为什么本册的数字直接来自 `rangeOf` 的加权组合。

### 误区 3：坚果优势 = 范围优势

湿面上 BTN 权益领先（52.6%）但现成顺子比 BB 少（0.6% vs 0.9%）。整体强不等于顶端强；对手顶端强的那部分组合，正是他敢加注的底气。

### 误区 4：权益高就敢乱打

7♥6♥ 账面权益 64.1%，但对子弱踢脚在没位置时实现困难。看权益之前先问：这手牌拿着它能把权益收回来吗？

---

## 6. 练习题

1. 为什么说"翻后要算范围对范围，不是手牌对手牌"？
2. K♦7♠2♣ 翻牌，BTN 开池范围 vs BB 跟注范围，谁有范围优势？大多少？
3. 同一局面换到 T♦9♦6♥，范围优势怎么变？谁的现成顺子更多？
4. 权益和权益实现有什么区别？各举一个本册里的牌例。
5. 干燥牌面和湿润牌面各长什么样？各对应什么下注倾向？
6. K♦7♠2♣ 上 A♦Q♦ 对 BB 跟注范围有多少权益？转牌掉一张 3♠（白板）后它会上升还是下降？为什么？

### 答案

1. 因为你看不到对手底牌，只能把"他可能有的所有牌"按概率摆出来对打；单手牌权益只是其中一个样本。
2. BTN 有范围优势：权益 57.1% 对 42.9%，领先约 14 个百分点。
   <!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
   <!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.429 -->
   <!-- check: 100*(2*rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")-1)=14.2 -->
3. BTN 优势缩水到 52.6%（掉约 4.5 个百分点）；现成顺子占比 BB 反超：0.9% vs 0.6%。
   <!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
   <!-- check: 100*(rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h"))=4.5 -->
   <!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->
   <!-- check: tierShare("rfi/BTN","Td9d6h","straight")=0.006 -->
4. 权益是全发完的平均份额；实现是实际拿到的比例。例：7♥6♥ 在 K♦7♠2♣ 上权益 64.1% 但中对弱踢难兑现；Q♥J♥ 权益 39.7% 但有位置有发展更容易超水平发挥。
   <!-- check: equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")=0.641 -->
   <!-- check: equityVs("QhJh","vs-rfi/BB/BTN/call","Kd7s2c")=0.397 -->
5. 干面：高张断开、几乎没有听牌（K♦7♠2♣）；湿面：同花、顺子听牌密集（T♦9♦6♥）。干面→小注高频，湿面→大注低频。
6. A♦Q♦ 对 BB 跟注范围在 K♦7♠2♣ 上是 58.1%。转牌 3♠ 后降到约 52.3%：A♦Q♦ 只是 A 高牌，发牌越往后，还没成牌的部分补回来的窗口越小。
   <!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
   <!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c3s")=0.5233 -->

---

## 本册口诀

> **翻后永远算"范围对范围"，单手牌只是样本。**
> **权益是账面份额，实现看位置、听牌和主动权。**
> **范围优势定频率，坚果优势定大小；干面小注高频，湿面大注低频。**
