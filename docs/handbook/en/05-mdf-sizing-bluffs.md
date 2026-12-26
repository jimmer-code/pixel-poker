# Poker Handbook · Vol. 5: MDF, Bet Sizing, and Bluff Ratios

> This volume answers three questions: **How often must I defend facing a bet? How often must a bluff get through? How many bluffs belong in my betting range?**
> One river toy game carries the whole volume, and automated tests verify every number.

---

## 0. The Example Hand

River board **K♦7♠2♣4♦9♦** (three diamonds). Pot is **100**, and you bet **75**.

Your range is **polarized** — only two types of hands:

- Nut flushes like **A♦5♦** — always win when called;
- Missed straight draws like **6♠5♠** — always lose when called, so they can only bluff.

Your opponent holds a pure **bluff-catcher**: stronger than your bluffs, weaker than your value hands. This is the classic river game from which MDF, alpha, and bluff ratios all emerge.

---

## 1. MDF: Minimum Defense Frequency

### In one sentence

**MDF is the minimum share of your range you must continue with facing a bet.** Defend less often, and your opponent profits immediately by bluffing any two cards.

### Analogy

Think of a goalkeeper: the striker shoots, and you can dive (call/raise) or stand still (fold). Dive too rarely and every shot becomes automatic profit — MDF is the minimum dive rate.

### Math on the example hand

From your opponent's seat: pot is 100, you bet 75. How much must they continue with?

```
MDF = pot ÷ (pot + bet) = 100 ÷ (100 + 75) ≈ 57.1%
```

They must continue with at least **57.1%** of their range so your pure air can't print money automatically.

<!-- check: mdf(100,75)=0.5714 -->
<!-- check: 100+75=175 -->
<!-- check: 100/175=0.5714 -->

### Quick reference table

| Bet size | MDF (minimum continue) | Plain frequency |
|---|---|---|
| 1/3 pot | 75% | 3 in 4 |
| 1/2 pot | 66.7% | 2 in 3 |
| 2/3 pot | 60% | 3 in 5 |
| Pot (1×) | 50% | 1 in 2 |
| 1.5× pot | 40% | 2 in 5 |
| 2× pot | 33.3% | 1 in 3 |

<!-- check: mdf(3,1)=0.75 -->
<!-- check: mdf(2,1)=0.6667 -->
<!-- check: mdf(3,2)=0.60 -->
<!-- check: mdf(1,1)=0.50 -->
<!-- check: mdf(2,3)=0.40 -->
<!-- check: mdf(1,2)=0.3333 -->

Pattern: **bigger bets let you defend narrower.** Facing a 2× pot jam, defending just 1/3 stops automatic bluffing.

---

## 2. Alpha: Fold Equity Needed for a Pure Bluff

### In one sentence

**Alpha is the minimum fold frequency a pure bluff needs to break even immediately.** It is the flip side of MDF.

### Math on the example hand

You bluff **6♠5♠** (pure air) for 75 into a pot of 100:

```
alpha = bet ÷ (pot + bet) = 75 ÷ 175 ≈ 42.9%
```

If your opponent folds more than 42.9%, your bluff prints money with zero showdown value.

<!-- check: alpha(100,75)=0.4286 -->
<!-- check: 75/175=0.4286 -->

Alpha and MDF always sum to 1 — continue plus fold equals everything:

<!-- check: mdf(100,75)+alpha(100,75)=1 -->
<!-- check: mdf(100,75)=0.5714 -->

> Two sides of the same coin: your bluff needs 42.9% folds ⟺ your opponent may fold at most 42.9%, meaning continue at least 57.1%.

---

## 3. Polarized vs Linear: The Shape of Your Betting Range

### In one sentence

**A polarized range contains only very strong hands and very weak bluffs; a linear (merged) range runs continuously from your strongest hands down to medium-strength ones.**

### Analogy

Polarized is climbing a cliff — either at the peak or at the base. Linear is a smooth slope — peak down to halfway, with no pure air.

### The golden ratio on the river

Back to our example. You bet 75 into 100, so your opponent must call 75 to win a final pot of 250 — needing **30%** equity (Vol. 1).

<!-- check: potOdds(100,75)=0.30 -->

To make their bluff-catch indifferent (0 EV), exactly **30%** of your betting range should be bluffs:

```
Bluff share = bet ÷ (pot + 2 × bet) = 75 ÷ 250 = 30%
Value share = (pot + bet) ÷ (pot + 2 × bet) = 175 ÷ 250 = 70%
```

<!-- check: polarizedBluffShare(100,75)=0.30 -->
<!-- check: polarizedValueShare(100,75)=0.70 -->
<!-- check: 75/(100+2*75)=0.30 -->
<!-- check: 2*75=150 -->

Out of 10 bets, roughly 7 are value and 3 are bluffs — a value-to-bluff ratio of 175 : 75 ≈ 7 : 3.

<!-- check: (100+75)/75=2.333 -->
<!-- check: 175/75=2.333 -->

**That bluff share equals your opponent's pot odds** — your bluff frequency matches the exact equity they need to call, making them indifferent to calling or folding. That's GTO equilibrium in action.

### Bet sizing sets your bluff budget

Bigger bets earn more bluffs:

| Bet size | Bluff share | Value : Bluff |
|---|---|---|
| 1/3 pot | 20% | 4 : 1 |
| 1/2 pot | 25% | 3 : 1 |
| 2/3 pot | 28.6% | 2.5 : 1 |
| Pot (1×) | 33.3% | 2 : 1 |
| 1.5× pot | 37.5% | 5 : 3 |
| 2× pot | 40% | 3 : 2 |
| 3× pot | 42.9% | 4 : 3 |

<!-- check: polarizedBluffShare(3,1)=0.20 -->
<!-- check: polarizedBluffShare(2,1)=0.25 -->
<!-- check: polarizedBluffShare(3,2)=0.2857 -->
<!-- check: polarizedBluffShare(1,1)=0.3333 -->
<!-- check: polarizedBluffShare(2,3)=0.375 -->
<!-- check: polarizedBluffShare(1,2)=0.40 -->
<!-- check: polarizedBluffShare(1,3)=0.4286 -->

Intuition: **bigger bets demand more equity to call, which unlocks more bluffs.** Big-bet ranges skew aggressive; small-bet ranges skew dense with value.

---

## 4. Choosing Bet Size: Small, Big, and SPR

### In one sentence

**Small bets pressure wide ranges and extract thin value; big bets pair with polarized ranges and put medium-strength hands to the test.**

### Three drivers of sizing

1. **Board texture** (Vol. 4): dry boards favor small, frequent bets; wet boards favor larger, more selective bets;
2. **Range shape**: polarized spots (often river) favor big bets; linear spots (early streets) favor small bets;
3. **SPR (stack-to-pot ratio)**: effective stack ÷ flop pot — how many streets of money remain.

### Calculating SPR

Flop pot is 60 and effective stacks are 300:

```
SPR = 300 ÷ 60 = 5
```

An SPR of 5 leaves enough room for two or three streets, so one-pair hands bet carefully. At SPR 2, top pair can comfortably play for stacks in two streets. Above SPR 10, one-pair hands lean toward pot control while nutted draws gain huge implied odds.

<!-- check: spr(300,60)=5 -->
<!-- check: spr(120,60)=2 -->
<!-- check: spr(600,60)=10 -->

---

## 5. Common Mistakes

### Mistake 1: Treating MDF as a blind mandate

MDF applies to your **entire range** (continue with 57.1% overall), not to every single combo. Marginal hands still fold. Moreover, MDF assumes an opponent who bluffs perfectly — against under-bluffers, over-folding is the winning exploit (Vol. 7).

### Mistake 2: Using alpha as your target fold rate

Alpha is the **break-even floor** for a pure bluff with zero equity. Semi-bluffs still have outs, so they need less fold equity; conversely, if your hand has zero redraws on early streets, merely beating alpha may still fail against raises.

### Mistake 3: Assuming one fixed bluff ratio

30% bluffs only holds for a 75%-pot polarized bet. Change the sizing and the ratio shifts (section 3 table); change the range shape and the math shifts again.

### Mistake 4: Forgetting who you're playing

MDF and alpha are the baseline against an error-free opponent. Against over-folders, bluff beyond the ratio; against calling stations, trim bluffs and bet thicker for value.

---

## 6. Exercises

1. Pot is 200, opponent bets 100. What is MDF, expressed as a frequency?
2. Pot is 150, you bluff 150 with pure air. What minimum fold % do you need?
3. Pot is 100, you bet 100 (pot) on the river with a pure polarized range. What share should be bluffs? What is the value-to-bluff ratio?
4. Pot is 80, opponent jams 160 (2× pot). What is MDF, and what maximum fold rate does that allow?
5. Flop pot is 40, effective stacks are 400. What is SPR, and how should top pair play at this depth?
6. Write the polarized bluff-share and value-share formulas, verify they sum to 1, and check with p = 100, b = 75.

### Answers

1. MDF = 200 ÷ 300 ≈ **66.7%** — continue ~6.7 times in 10.
   <!-- check: mdf(200,100)=0.6667 -->
   <!-- check: 200+100=300 -->
   <!-- check: 10*0.6667=6.667 -->
2. alpha = 150 ÷ 300 = **50%** — profit whenever they fold more than half the time.
   <!-- check: alpha(150,150)=0.5 -->
   <!-- check: 150/300=0.5 -->
3. Bluff share = 100 ÷ 300 ≈ **33.3%**; value : bluff = 200 : 100 = **2 : 1**.
   <!-- check: polarizedBluffShare(100,100)=0.3333 -->
   <!-- check: 100+2*100=300 -->
   <!-- check: 2*100=200 -->
   <!-- check: (100+100)/100=2 -->
   <!-- check: polarizedBluffShare(100,100)+polarizedValueShare(100,100)=1 -->
4. MDF = 80 ÷ 240 ≈ **33.3%**. That allows you to fold up to **66.7%** before pure bluffs auto-profit.
   <!-- check: mdf(80,160)=0.3333 -->
   <!-- check: alpha(80,160)=0.6667 -->
   <!-- check: 80+160=240 -->
   <!-- check: mdf(80,160)+alpha(80,160)=1 -->
5. SPR = 400 ÷ 40 = **10**. Deep stacks call for pot control with one pair (small bets or checks) while nutted draws gain value from implied odds.
   <!-- check: spr(400,40)=10 -->
6. Bluff share = b ÷ (p + 2b) = **30%**, value share = (p + b) ÷ (p + 2b) = **70%**, sum = **1**.
   <!-- check: polarizedBluffShare(100,75)=0.30 -->
   <!-- check: polarizedValueShare(100,75)=0.70 -->
   <!-- check: polarizedBluffShare(100,75)+polarizedValueShare(100,75)=1 -->

---

## Key Takeaways

> **Facing a bet: MDF = pot ÷ (pot + bet) — your minimum continue rate.**
> **Bluffing: alpha = bet ÷ (pot + bet) — the fold rate needed to break even.**
> **Polarized river bet: bluff share = bet ÷ (pot + 2×bet) = villain's pot odds.**
> **Bigger bets unlock more bluffs; SPR tells you how many streets to play for.**
