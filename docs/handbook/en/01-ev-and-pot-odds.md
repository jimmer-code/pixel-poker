# Poker Handbook · Vol. 1: EV and Pot Odds

> This volume answers two questions: **Does this call have the right price?** (pot odds) and **How much does this decision win or lose in the long run?** (EV).
> We follow one hand from start to finish, and you can verify every number with a calculator.

---

## 0. The Example Hand

- 6-max cash game. You are on the Button with **K♦8♦**.
- Flop **T♦ 9♦ 6♥**, turn **Q♣**.
- On the turn, the pot is **200**, your opponent bets **150**, and action is on you.
- You don't have a made hand yet, but you have two draws:
  - Any **diamond** makes a flush;
  - Any **J** or **7** makes a straight (a J makes K-Q-J-T-9; a 7 makes T-9-8-7-6).

Should you call, raise, or fold?

---

## 1. Pot Odds: Is the Call Worth the Price?

### In one sentence

**Pot odds measure how much you have to put in to win a pot of a given size.** They tell you how often you need to win for a call to break even.

### Analogy

Think of a lottery ticket: a ticket costs 150, and winning pays back 500 (including your own 150). If the odds of winning are high enough, buying the ticket is profitable.

### Math on the example hand

1. Calling costs **150**.
2. After you call, the final pot is 200 (already in the middle) + 150 (opponent's bet) + 150 (your call) = **500**.
3. You are risking 150 to win 500, so you need to win 150 ÷ 500 = **30%** of the time.
4. In plain frequencies: **win 3 out of 10 times and you break even.**

<!-- check: 200+150+150=500 -->
<!-- check: 150/500=0.3 -->
<!-- check: potOdds(200,150)=0.3 -->
<!-- check: 10*potOdds(200,150)=3 -->

### Formula

Let p be the pot before the bet and b be the bet you face (and match to call):

```
Required equity = b ÷ (p + 2b)
```

Plug in the example: 150 ÷ (200 + 2 × 150) = 150 ÷ 500 = 30%.

> Notice the **2b** in the denominator: one b is the opponent's bet, and the other is your call. The most common mistake is writing b ÷ (p + b), which gives 43% and makes you fold far too many profitable calls.

### Quick reference table

Bet size (as a fraction of the pot) and the minimum equity needed to call:

| Bet size | 1/3 pot | 1/2 pot | 2/3 pot | 3/4 pot | Pot (1×) | 1.5× pot | 2× pot |
|---|---|---|---|---|---|---|---|
| Required equity | 20% | 25% | 28.6% | 30% | 33.3% | 37.5% | 40% |
| In plain frequencies | 2 in 10 | 2.5 in 10 | ~2.9 in 10 | 3 in 10 | 1 in 3 | ~3.8 in 10 | 4 in 10 |

<!-- check: potOdds(3,1)=0.2 -->
<!-- check: potOdds(2,1)=0.25 -->
<!-- check: potOdds(3,2)=0.2857 -->
<!-- check: potOdds(4,3)=0.3 -->
<!-- check: potOdds(1,1)=0.3333 -->
<!-- check: potOdds(2,3)=0.375 -->
<!-- check: potOdds(1,2)=0.4 -->
<!-- check: 10*potOdds(3,1)=2 -->
<!-- check: 10*potOdds(2,1)=2.5 -->
<!-- check: 10*potOdds(3,2)=2.857 -->
<!-- check: 10*potOdds(4,3)=3 -->
<!-- check: 3*potOdds(1,1)=1 -->
<!-- check: 10*potOdds(2,3)=3.75 -->
<!-- check: 10*potOdds(1,2)=4 -->

Pattern: **the bigger the bet, the more equity you need.** Even against a huge overbet, though, required equity never exceeds 50%, because your opponent's bet goes into the pot you're fighting for.

---

## 2. Where Your Equity Comes From: Outs

### In one sentence

**Outs are the unseen cards that improve your hand into a winner.** Count your outs and you can calculate your chance to hit.

### Counting outs on the example hand

| Cards that help you | Count | Hand made |
|---|---|---|
| Remaining diamonds: A♦ Q♦ J♦ 7♦ 6♦ 5♦ 4♦ 3♦ 2♦ | 9 | Flush |
| Non-diamond Jacks: J♣ J♥ J♠ | 3 | Straight |
| Non-diamond Sevens: 7♣ 7♥ 7♠ | 3 | Straight |
| **Total** | **15** | |

J♦ and 7♦ make both a flush and a straight, so count them only once — they are already inside the 9 diamonds.

<!-- check: countCards("AdQdJd7d6d5d4d3d2d")=9 -->
<!-- check: countCards("JcJhJs")=3 -->
<!-- check: countCards("7c7h7s")=3 -->
<!-- check: 9+3+3=15 -->
<!-- check: countCards("AdQdJd7d6d5d4d3d2dJcJhJs7c7h7s")=15 -->

### Dirty outs

Some cards improve your hand while helping your opponent even more:

- **Q♦**: you make a flush, but the board pairs Queens, so any Q-T or Q-9 gives your opponent a full house;
- **6♦**: the board pairs Sixes, so hands like T-6, 9-6, or sets of 6/9/T can make a full house or quads.

So 2 of those 15 outs aren't clean. On top of that, your flush is King-high, so if your opponent holds A♦ plus another diamond, they make the nut flush. These factors shave a little off the raw numbers below.

<!-- check: countCards("Qd6d")=2 -->
<!-- check: 15-2=13 -->

### Exact calculation

On the turn you know 6 cards (your 2 hole cards + 4 board cards), leaving **46 unseen cards**. The river is equally likely to be any of them:

```
River hit probability = outs ÷ unseen cards = 15 ÷ 46 ≈ 32.6%
```

In plain frequencies: **about 3.3 times in 10.**

<!-- check: countCards("Kd8dTd9d6hQc")=6 -->
<!-- check: 2+4=6 -->
<!-- check: 52-6=46 -->
<!-- check: outsEquityOne(15,46)=0.3261 -->
<!-- check: 15/46=0.3261 -->
<!-- check: 10*outsEquityOne(15,46)=3.26 -->

> Those 46 unseen cards include your opponent's hole cards and folded cards. Because you don't know what they are, every unseen card is equally likely from your perspective, so dividing by 46 is mathematically exact.

### Shortcut: the Rule of 2 and 4

When you don't want to divide at the table, use the Rule of 2 and 4:

- **One card to come** (turn to river, or flop looking only at the turn): outs × **2**
- **Two cards to come** (flop to river, usually all-in): outs × **4**

Example hand: 15 × 2 = **30%**, vs the exact 32.6%.

<!-- check: ruleOf24(15,2)=0.30 -->
<!-- check: outsEquityOne(15,46)=0.3261 -->

Where the Rule of 2 and 4 drifts:

| Spot | Rule of 2 and 4 | Exact | Error |
|---|---|---|---|
| 1 card, 9 outs (flush draw) | 18% | 19.6% | Low by 1.6% |
| 1 card, 15 outs | 30% | 32.6% | Low by 2.6% |
| 2 cards, 8 outs (open-ended straight draw) | 32% | 31.5% | Spot on |
| 2 cards, 9 outs | 36% | 35.0% | High by 1.0% |
| 2 cards, 15 outs | 60% | 54.1% | **High by 5.9%** |

<!-- check: ruleOf24(9,2)=0.18 -->
<!-- check: outsEquityOne(9,46)=0.1957 -->
<!-- check: outsEquityOne(9,46)-ruleOf24(9,2)=0.016 -->
<!-- check: outsEquityOne(15,46)-ruleOf24(15,2)=0.026 -->
<!-- check: ruleOf24(8,4)=0.32 -->
<!-- check: outsEquityTwo(8,47)=0.3145 -->
<!-- check: ruleOf24(9,4)=0.36 -->
<!-- check: outsEquityTwo(9,47)=0.3497 -->
<!-- check: outsEquityTwo(9,47)-ruleOf24(9,4)=-0.010 -->
<!-- check: ruleOf24(15,4)=0.60 -->
<!-- check: outsEquityTwo(15,47)=0.5412 -->
<!-- check: ruleOf24(15,4)-outsEquityTwo(15,47)=0.059 -->
<!-- check: outsEquityTwo(12,47)=0.4496 -->

One rule of thumb is enough: **with more than 12 outs and two cards to come, ×4 noticeably overestimates — shave a few points off.**

Exact formula (flop to river): 1 − (misses ÷ 47) × ((misses − 1) ÷ 46).

<!-- check: 1-(39/47)*(38/46)=0.3145 -->

---

## 3. Putting Them Together: Is the Call Profitable?

| | Example hand |
|---|---|
| Required equity (pot odds) | 30% — break even winning 3 in 10 |
| Your equity (outs) | 32.6% — hit ~3.3 in 10 |
| Verdict | **3.3 > 3 — profitable call** |

<!-- check: potOdds(200,150)=0.3 -->
<!-- check: 10*potOdds(200,150)=3 -->
<!-- check: outsEquityOne(15,46)=0.3261 -->
<!-- check: 10*outsEquityOne(15,46)=3.26 -->

That gives our first rule of thumb:

> **Rule: your equity > required equity → call.**

---

## 4. EV: What This Decision Wins in the Long Run

### In one sentence

**EV (expected value) is the average amount you win or lose per decision if you played this exact spot many times.** Any single hand can win or lose; EV measures the quality of the decision itself.

### Ledger method first

Suppose you call this exact spot **10 times**:

```
Wins (10 × 32.6% ≈ 3.26 times): you win opponent's 150 bet + original 200 pot = 350
    3.26 × 350 ≈ +1,141
Losses (10 × 67.4% ≈ 6.74 times): you lose your 150 call
    6.74 × 150 ≈ −1,011
───────────────────────────────────────
10-hand total: about +130, or about +13 per call
```

<!-- check: 10*outsEquityOne(15,46)=3.26 -->
<!-- check: 150+200=350 -->
<!-- check: 3.26*350=1141 -->
<!-- check: 1-0.326=0.674 -->
<!-- check: 10*0.674=6.74 -->
<!-- check: 6.74*150=1011 -->
<!-- check: 1141-1011=130 -->
<!-- check: 130/10=13 -->
<!-- check: evCall(0.326,350,150)=13 -->
<!-- check: 200+150+150=500 -->

**The EV of calling is about +13 chips** (at a 20 big blind, that's +0.65bb). Positive means calling prints money in the long run.

<!-- check: 13/20=0.65 -->

> Why do we count 350 when we win instead of 500? Because 150 of that 500 is the call you just put in — getting your own money back isn't profit. EV always compares **what changes relative to folding right now**.

### Formula

```
EV = P(win) × amount won − P(lose) × amount lost
```

Plug in: 0.326 × 350 − 0.674 × 150 ≈ 114.1 − 101.1 = **+13.0**.

<!-- check: evCall(0.326,350,150)=13.0 -->
<!-- check: 0.326*350=114.1 -->
<!-- check: 0.674*150=101.1 -->

The ledger and the formula say the exact same thing: the ledger totals 10 trials, and the formula averages per trial.

### The EV of folding

Folding always has an EV of **0**: from this point on you put no more money in and win nothing back. Chips already in the pot are gone whether you call or fold, so they don't count.

**Comparing options means comparing their EVs.** Calling (+13) beats folding (0), so calling is better than folding.

---

## 5. How Pot Odds Connect to EV

Pot odds are simply the point where **calling EV equals 0**.

Let e be your equity, and set calling EV to 0:

```
e × (p + b) − (1 − e) × b = 0
e × (p + b + b) = b
e = b ÷ (p + 2b)
```

That's the exact pot odds formula from section 1:

- Equity **equal to** pot odds → EV = 0 (indifferent);
- Equity **above** pot odds → positive EV (call);
- Equity **below** pot odds → negative EV on this street alone.

**Pot odds are the quick table tool; EV is the math behind it.**

---

## 6. Common Mistakes

### Mistake 1: Looking only at the current street

The ledger assumes the hand ends when you hit the river. In real play:

- **Implied odds**: when you hit, you can win extra chips on the river, making a call better than raw pot odds say.
- **Reverse implied odds**: when you hit, your opponent might make an even bigger hand (e.g., a dirty out gives them a full house), costing you more.

**How much implied odds do you need?** When direct equity falls short, calculate how much extra you must win when you hit:

```
Extra needed = call ÷ equity − (current pot + bet + call)
```

Example: if your opponent overbets 400 (2× pot), you need 40% equity, but only have 32.6%. When you hit, you still need to win: 400 ÷ 0.326 − (200 + 400 + 400) ≈ **227**. Does your opponent have enough behind, and will they pay you off? That's the question.

<!-- check: potOdds(200,400)=0.4 -->
<!-- check: 2*200=400 -->
<!-- check: 200+400+400=1000 -->
<!-- check: impliedNeeded(400,0.326,600)=227 -->

### Mistake 2: Assuming you must always take the slightly higher EV option

In our example hand, the solver splits roughly half call and 40% raise because their EVs are nearly identical. That's a **mixed strategy**: in GTO, actions mixed together have equal EV (solvers only differ slightly due to finite precision). Either play is right — **the key is not picking the same one 100% of the time**, or observant opponents can exploit you.

### Mistake 3: Forgetting that raising creates fold equity

The ledger only checked calling. Raising adds a second way to win: **your opponent can fold right now and give you the pot uncontested.** Raising EV combines the times they fold with the times they call while you still hold 15 outs — which is why both raising and calling work here.

### Mistake 4: Using b ÷ (p + b) for pot odds

Remember to include your own call in the denominator: b ÷ (p + 2b).

---

## 7. Exercises

1. Pot is 100, opponent bets 50. What minimum equity do you need to call?
2. Pot is 300, opponent bets 300 (pot-sized). What equity do you need, expressed as a frequency?
3. On the flop you have an open-ended straight draw (8 outs) and you're all-in seeing both cards. Estimate with ×4 and compare to the exact figure.
4. On the turn you have a flush draw (9 outs), pot is 200, opponent bets 100. On this street alone, should you call? If not, how much extra must you win on the river to break even?
5. Pot is 200, opponent bets 100, you call 100 with 40% equity. What is the EV of calling?

### Answers

1. 50 ÷ (100 + 2 × 50) = 50 ÷ 200 = **25%** (2.5 in 10).
   <!-- check: potOdds(100,50)=0.25 -->
   <!-- check: 100+2*50=200 -->
   <!-- check: 10*potOdds(100,50)=2.5 -->
2. 300 ÷ (300 + 600) = **33.3%**, or **1 in 3**.
   <!-- check: potOdds(300,300)=0.333 -->
   <!-- check: 2*300=600 -->
   <!-- check: 3*potOdds(300,300)=1 -->
3. Rule of 4: 8 × 4 = **32%**. Exact: 1 − (39 ÷ 47) × (38 ÷ 46) ≈ 1 − 0.6855 = **31.5%**. Practically identical.
   <!-- check: ruleOf24(8,4)=0.32 -->
   <!-- check: (39/47)*(38/46)=0.6855 -->
   <!-- check: outsEquityTwo(8,47)=0.3145 -->
   <!-- check: 1-0.6855=0.3145 -->
4. You need 100 ÷ (200 + 200) = **25%**, and you have 9 ÷ 46 ≈ **19.6%** — not enough on this street alone, so **no direct call**. Extra needed when you hit: 100 ÷ 0.196 − (200 + 100 + 100) ≈ 511 − 400 = **about 111**.
   <!-- check: potOdds(200,100)=0.25 -->
   <!-- check: 200+200=400 -->
   <!-- check: outsEquityOne(9,46)=0.1957 -->
   <!-- check: 100/outsEquityOne(9,46)=511.1 -->
   <!-- check: 200+100+100=400 -->
   <!-- check: impliedNeeded(100,outsEquityOne(9,46),300)=111 -->
5. You win 300 (pot 200 + bet 100) when ahead and lose 100 when behind: EV = 0.4 × 300 − 0.6 × 100 = 120 − 60 = **+60**.
   <!-- check: 200+100=300 -->
   <!-- check: evCall(0.4,300,100)=60 -->
   <!-- check: 0.4*300=120 -->
   <!-- check: 1-0.4=0.6 -->
   <!-- check: 120-60=60 -->

---

## Key Takeaways

> **Your equity > required equity → profitable call.**
> **Required equity = call ÷ final pot.**
> **EV = P(win) × amount won − P(lose) × amount lost; folding is always 0.**
