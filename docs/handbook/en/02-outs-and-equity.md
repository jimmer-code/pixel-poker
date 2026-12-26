# Poker Handbook · Vol. 2: Outs and Equity

> This volume answers: **"How likely is my draw to get there?"**
> Three levels: count outs → estimate with the Rule of 2 and 4 → check with exact math and the evaluator.
> One example hand carries the whole volume, and automated tests verify every number.

<!-- check: ruleOf24(8,2)=0.16 -->
<!-- check: ruleOf24(8,4)=0.32 -->

---

## 0. The Example Hand

- 6-max game. You hold **J♥T♥**.
- Flop **9♣8♣2♦**: an open-ended straight draw — any Q or 7 makes a straight.
- Notice two clubs on board: if your opponent has a club flush draw, some of your outs help them more than you.
- Pot is 100. Two scenarios:
  - **Scenario A**: opponent jams all-in. If you call, you see **both** turn and river.
  - **Scenario B**: opponent makes a small bet. Start by counting just the **next card**.

---

## 1. Outs: Cards That Put You Ahead

### In one sentence

**Outs are the cards that make you the winner if they come.** Count them first, then convert to equity.

### Analogy

Think of a raffle: a 52-card deck has 5 cards already visible (your 2 hole cards + 3 flop cards), leaving 47 unseen cards. Outs are the winning tickets inside those 47 — the more tickets, the better your odds.

### Counting outs on the example hand

| Cards that help | Count | Hand made |
|---|---|---|
| Q♣ Q♦ Q♥ Q♠ | 4 | Straight (Q-high) |
| 7♣ 7♦ 7♥ 7♠ | 4 | Straight (T-high) |
| **Total** | **8** | Open-ended straight draw |

<!-- check: countCards("QcQdQhQs")=4 -->
<!-- check: countCards("7c7d7h7s")=4 -->
<!-- check: 4+4=8 -->

Iron rule of counting outs: **never count the same card twice.** If a card completes both a flush and a straight (like the 15-out hand in Vol. 1), count it only once.

<!-- check: countCards("AdQdJd7d6d5d4d3d2dJcJhJs7c7h7s")=15 -->

### Dirty outs: cards that help them too

Outs only count when hitting actually wins. If your opponent has a flush draw:

- **Q♣**: gives you a straight, but completes their flush — you still lose;
- **7♣**: same problem.

So out of 8 nominal outs, only **6** are clean: Q♦ Q♥ Q♠ and 7♦ 7♥ 7♠.

<!-- check: countCards("QcQdQhQs7c7d7h7s")=8 -->
<!-- check: countCards("Qc7c")=2 -->
<!-- check: countCards("QdQhQs7d7h7s")=6 -->

---

## 2. Shortcut: The Rule of 2 and 4

### In one sentence

**Multiply outs by 2 or 4 to get your approximate hit percentage.** Fast in your head, accurate enough at the table.

### The rule

- **One card to come** (turn to river, or flop seeing only the turn): outs × **2**
- **Two cards to come** (all-in on the flop, seeing turn and river free): outs × **4**

### Math on the example hand

- Scenario A (all-in, two cards): 8 × 4 = **32%**; exact is **31.5%** — nearly exact.
- Scenario B (one card): 8 × 2 = **16%**; exact is **17.4%** — slightly low.

<!-- check: ruleOf24(8,4)=0.32 -->
<!-- check: outsEquityTwo(8,47)=0.3145 -->
<!-- check: ruleOf24(8,2)=0.16 -->
<!-- check: outsEquityOne(8,46)=0.1739 -->

### Accuracy of the Rule of 2 and 4

| Spot | Rule of 2/4 | Exact | Error |
|---|---|---|---|
| 1 card, 4 outs (gutshot) | 8% | 8.7% | Low by 0.7% |
| 1 card, 8 outs (open-ender) | 16% | 17.4% | Low by 1.4% |
| 1 card, 9 outs (flush draw) | 18% | 19.6% | Low by 1.6% |
| 1 card, 15 outs | 30% | 32.6% | Low by 2.6% |
| 2 cards, 4 outs | 16% | 16.5% | Low by 0.5% |
| 2 cards, 8 outs | 32% | 31.5% | High by 0.5% |
| 2 cards, 9 outs | 36% | 35.0% | High by 1.0% |
| 2 cards, 12 outs | 48% | 45.0% | High by 3.0% |
| 2 cards, 15 outs | 60% | 54.1% | High by 5.9% |

<!-- check: outsEquityOne(4,46)=0.087 -->
<!-- check: outsEquityOne(9,46)=0.1957 -->
<!-- check: outsEquityOne(15,46)=0.3261 -->
<!-- check: ruleOf24(9,2)=0.18 -->
<!-- check: ruleOf24(15,2)=0.30 -->
<!-- check: outsEquityTwo(4,47)=0.1647 -->
<!-- check: outsEquityTwo(9,47)=0.3497 -->
<!-- check: outsEquityTwo(12,47)=0.4496 -->
<!-- check: outsEquityTwo(15,47)=0.5412 -->
<!-- check: ruleOf24(9,4)=0.36 -->
<!-- check: ruleOf24(12,4)=0.48 -->
<!-- check: ruleOf24(15,4)=0.60 -->
<!-- check: outsEquityOne(9,46)-ruleOf24(9,2)=0.016 -->
<!-- check: ruleOf24(15,4)-outsEquityTwo(15,47)=0.059 -->

Remember one thing: **above 12 outs with two cards to come, ×4 noticeably overestimates — adjust downward.**

---

## 3. Exact Formulas

### Formulas

```
One card to come: outs ÷ unseen cards
Two cards to come (flop to river): 1 − C(unseen − outs, 2) ÷ C(unseen, 2)
```

The second formula flips the probability that **neither** card helps — C(n, 2) is the number of ways to choose 2 cards from n.

### Math on the example hand

- Scenario A: 47 unseen cards on the flop. Probability both miss = C(39,2) ÷ C(47,2) = 741 ÷ 1081 ≈ 68.5%, so hitting at least one = **31.5%**.
- Scenario B: after a blank turn (say 3♠), 46 unseen cards remain. 8 ÷ 46 ≈ **17.4%**.

<!-- check: 52-5=47 -->
<!-- check: 2+3=5 -->
<!-- check: C(39,2)=741 -->
<!-- check: C(47,2)=1081 -->
<!-- check: 741/1081=0.6855 -->
<!-- check: 1-741/1081=0.3145 -->
<!-- check: 52-6=46 -->
<!-- check: outsEquityOne(8,46)=0.1739 -->

> Why 47 in Scenario A and 46 in Scenario B? On the flop you've seen 5 cards (2 hole + 3 board); on the turn you've seen 6. Your opponent's hole cards stay inside the unseen pool — since you don't know them, every unseen card is equally likely.

---

## 4. Hitting ≠ Winning: Outs Are Chances, Equity Is the Answer

### In one sentence

**Outs count how often you make your hand; equity counts how often you actually win the pot.** Your opponent's hand sits in between.

### Math on the example hand

Running `equityExact` over every possible runout shows how wildly the same 8 outs vary against different hands:

| Opponent's hand | Exact equity | Why |
|---|---|---|
| A♣K♣ (flush draw + two overcards) | 28.4% | Both dirty outs die, pulling you below 31.5% |
| 9♠9♦ (set of Nines) | 25.9% | Even when you straighten, they redraw to a full house |
| A♥A♦ (overpair) | 34.2% | Higher than 31.5%: running J/T can make two pair or trips |
| 7♦7♥ (small pocket pair) | 43.5% | Both your overcards are live outs — nearly a coin flip |

<!-- check: equity("JhTh","AcKc","9c8c2d")=0.2838 -->
<!-- check: equity("JhTh","9s9d","9c8c2d")=0.2586 -->
<!-- check: equity("JhTh","AhAd","9c8c2d")=0.3424 -->
<!-- check: equity("JhTh","7d7h","9c8c2d")=0.4354 -->
<!-- check: outsEquityTwo(8,47)=0.3145 -->
<!-- check: countCards("Qc7c")=2 -->

After a 3♠ turn with one card to come against A♣K♣: 8 nominal outs suggest 17.4%, yet your true equity is **22.7%** — because pairing a J or T also beats A♣K♣, and those pair outs aren't counted in the 8 straight outs.

<!-- check: outsEquityOne(8,46)=0.1739 -->
<!-- check: equity("JhTh","AcKc","9c8c2d3s")=0.2273 -->

> Bottom line: **clean outs give a conservative floor.** Real equity is often slightly higher (pair outs and backdoors), except against bigger draws or sets where you lose big redraws.

---

## 5. Common Mistakes

### Mistake 1: Counting dirty outs as clean

You have 8 straight outs here, yet against A♣K♣ both Q♣ and 7♣ lose your stack to a flush. Always ask: **does any out give my opponent an even better hand?**

<!-- check: countCards("QcQdQhQs7c7d7h7s")=8 -->

### Mistake 2: Treating hit rate as win rate

"31.5% to make a straight" does not mean "31.5% to win." Against a set of Nines, your straight can still lose to a boat (only 25.9% equity).

<!-- check: equity("JhTh","9s9d","9c8c2d")=0.2586 -->

### Mistake 3: Using ×4 when you aren't guaranteed two cards

×4 requires seeing both turn and river with no further betting — usually an all-in. If your opponent bets small on the flop and can barrel the turn, calculate one card at a time (×2) and weigh implied odds separately (Vol. 1).

### Mistake 4: Forgetting the denominator changes by street

On the flop there are 47 unseen cards; on the turn, 46. The same 8 outs give 8 ÷ 47 ≈ 17.0% for one card on the flop vs 8 ÷ 46 ≈ 17.4% on the turn.

<!-- check: 8/47=0.170 -->
<!-- check: outsEquityOne(8,46)=0.1739 -->

---

## 6. Exercises

1. You hold A♦5♦ on a K♦9♦4♣ flop. Count your flush outs.
2. You hold 6♠5♠ on a 7♣8♦2♥ flop. How many open-ended straight outs? Estimate with ×4 and compare to exact.
3. You hold K♣Q♣ on a J♣T♦3♠ flop, turn 5♥. Count your outs (flush + straight) and estimate river hit rate with ×2.
4. Pot is 200, opponent bets 50 (1/4 pot). You have 9 clean outs and see one card only. Using Vol. 1, is calling profitable on this street?
5. You hold Q♠J♠ on a T♥9♥2♦ flop. How many straight outs do you have, and which ones are dirty?
6. With 15 outs all-in on the flop, what does ×4 give? What is the exact probability, and how many points off is ×4?

### Answers

1. Removing A♦, 5♦, K♦, and 9♦ leaves **9 diamonds** — 9 outs.
   <!-- check: countCards("QdJdTd8d7d6d4d3d2d")=9 -->
2. Four 4s + four 9s = **8 outs**; ×4 = 32%; exact 1 − C(39,2)/C(47,2) = 31.5%. Almost identical.
   <!-- check: countCards("4c4d4h4s9c9d9h9s")=8 -->
   <!-- check: ruleOf24(8,4)=0.32 -->
   <!-- check: C(39,2)=741 -->
   <!-- check: outsEquityTwo(8,47)=0.3145 -->
3. 10 club outs (13 minus K♣, Q♣, J♣) + 3 non-club Aces = **13 outs**; ×2 = 26%; exact 13 ÷ 46 ≈ 28.3%.
   <!-- check: countCards("AcTc9c8c7c6c5c4c3c2c")=10 -->
   <!-- check: countCards("AdAhAs")=3 -->
   <!-- check: 10+3=13 -->
   <!-- check: ruleOf24(13,2)=0.26 -->
   <!-- check: outsEquityOne(13,46)=0.2826 -->
4. Required equity = 50 ÷ (200 + 2 × 50) = 50 ÷ 300 ≈ 16.7%; your hit rate is 9 ÷ 46 ≈ 19.6%. Since 19.6% > 16.7%, calling is profitable.
   <!-- check: potOdds(200,50)=0.1667 -->
   <!-- check: 200+2*50=300 -->
   <!-- check: outsEquityOne(9,46)=0.1957 -->
5. 8 straight outs (four Kings + four 8s). K♥ and 8♥ bring a third heart and complete flush draws, so they are dirty — leaving **6 clean outs**.
   <!-- check: countCards("KcKdKhKs8c8d8h8s")=8 -->
   <!-- check: countCards("Kh8h")=2 -->
   <!-- check: 8-2=6 -->
6. 15 × 4 = 60%; exact 1 − C(32,2)/C(47,2) = 1 − 496 ÷ 1081 ≈ 54.1%; ×4 overestimates by about **5.9 percentage points**.
   <!-- check: ruleOf24(15,4)=0.60 -->
   <!-- check: C(32,2)=496 -->
   <!-- check: C(47,2)=1081 -->
   <!-- check: outsEquityTwo(15,47)=0.5412 -->
   <!-- check: 100*(ruleOf24(15,4)-outsEquityTwo(15,47))=5.9 -->

---

## Key Takeaways

> **Count outs first, then filter out the dirty ones; ×2 for one card, ×4 for two.**
> **With more than 12 outs and two cards to come, discount ×4.**
> **Outs measure hitting a draw — equity measures winning the pot.**
