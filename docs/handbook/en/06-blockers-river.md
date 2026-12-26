# Poker Handbook · Vol. 6: Blockers and River Play

> This volume answers three questions: **How do your hole cards remove opponent combos? How many river bluffs should you pick? When do you check-raise?**
> Picking up where Vol. 5's river toy game left off; every combo count is computed by `@pp/evaluator`.

---

## 0. The Example Hand

River (continuing from Vol. 5): board **K♦7♠2♣4♦9♦** (three diamonds), pot **100**.

You bet from the Button and missed your draw — zero showdown value, bluff or give up. You estimate your opponent's **continuing range** is:

- Top pair: K9s–KQs, AKs, KTo–KQo, AKo;
- Sets: 77, 22, 44, 99;
- Flushes: any two diamonds;
- Everything else folds.

One question remains: **which bluff hand shrinks that continuing range the most?**

---

## 1. Blockers: Card Removal Cuts Combos

### In one sentence

**Every hand your opponent could hold is a 2-card combination from the 52-card deck — and they can't hold the cards already in your hand.** That's card removal (blockers).

### How combos disappear

There are C(52,2) = 1,326 total starting combos. Within each hand class:

- Pocket pair: choose 2 of 4 suits = C(4,2) = **6** combos;
- Suited hand: 4 suits = **4** combos;
- Offsuit hand: 4 × 4 − 4 = **12** combos.

<!-- check: C(52,2)=1326 -->
<!-- check: C(4,2)=6 -->
<!-- check: combos("AA")=6 -->
<!-- check: combos("AKs")=4 -->
<!-- check: combos("AKo")=12 -->
<!-- check: 4*4-4=12 -->

Hold just the **A♦**, and your opponent's range shrinks instantly:

| Opponent hand | Before | After you hold A♦ | Left |
|---|---|---|---|
| AA | 6 | 2 of 3 live Aces = C(3,2) | 3 (cut 50%) |
| AKs | 4 | only the 3 non-diamond suits | 3 |
| AKo | 12 | 3 live Aces × 4 Kings − 3 suited | 9 (75% left) |

<!-- check: unblocked("AA","Ad")=3 -->
<!-- check: C(3,2)=3 -->
<!-- check: 3/6=0.5 -->
<!-- check: unblocked("AKs","Ad")=3 -->
<!-- check: unblocked("AKo","Ad")=9 -->
<!-- check: 3*4-3=9 -->
<!-- check: 9/12=0.75 -->

Pattern: **holding one rank cuts its pocket pairs in half (6 → 3) and trims unpaired hands from 16 → 12.** Pairs take the biggest percentage hit.

<!-- check: combos("AKs")+combos("AKo")=16 -->
<!-- check: combos("AA")-unblocked("AA","Ad")=3 -->
<!-- check: combos("AKs")+combos("AKo")-unblocked("AKs AKo","Ad")=4 -->

### Counting villain's continuing combos

Adding up every piece of the continuing range on **K♦7♠2♣4♦9♦**:

| Segment | Calculation | Combos |
|---|---|---|
| K9s–KQs (4 classes) | 4 each minus K♦X♦ on board | 4 × 3 = 12 |
| AKs | same | 3 |
| KTo–KQo, AKo (4 classes) | 12 each minus 3 with K♦ | 4 × 9 = 36 |
| Sets: 77, 22, 44, 99 | 6 each minus 3 matching the board card | 4 × 3 = 12 |
| Any two diamonds | 13 − 3 visible = 10 live, choose 2 | C(10,2) = 45 |
| **Total** | | **108** |

<!-- check: unblocked("K9s-KQs","Kd7s2c4d9d")=12 -->
<!-- check: unblocked("AKs","Kd7s2c4d9d")=3 -->
<!-- check: unblocked("KTo-KQo AKo","Kd7s2c4d9d")=36 -->
<!-- check: unblocked("77 22 44 99","Kd7s2c4d9d")=12 -->
<!-- check: combos("77")=6 -->
<!-- check: suitCombos("d","Kd7s2c4d9d")=45 -->
<!-- check: 13-3=10 -->
<!-- check: C(10,2)=45 -->
<!-- check: 4*3=12 -->
<!-- check: 4*9=36 -->
<!-- check: 12+3+36+12+45=108 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d")=63 -->
<!-- check: 63+45=108 -->

108 combos stand between your bluff and the pot. Let's see how each candidate slices through that wall.

---

## 2. Which Bluff Blocks the Most?

Testing candidates against those 108 continuing combos:

| Bluff hand | Combos blocked | Remaining | What it blocks |
|---|---|---|---|
| 6♠5♠ | 0 | 108 | Nothing in the continue range |
| Q♥T♥ | 6 | 102 | Trims a few KQ / KT combos |
| 5♦6♥ | 9 | 99 | Flushes only |
| A♦4♥ | 14 | 94 | 9 nut flushes + 3 AKo + 2 sets of 44 |
| K♣Q♥ | **19** | **89** | Huge chunk of Kx top pairs |

<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d6s5s")+suitCombos("d","Kd7s2c4d9d6s5s")=108 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9dQhTh")+suitCombos("d","Kd7s2c4d9dQhTh")=102 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d5d6h")+suitCombos("d","Kd7s2c4d9d5d6h")=99 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9dAd4h")+suitCombos("d","Kd7s2c4d9dAd4h")=94 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9dKcQh")+suitCombos("d","Kd7s2c4d9dKcQh")=89 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d6s5s")+suitCombos("d","Kd7s2c4d9d6s5s")-108=0 -->
<!-- check: 108-102=6 -->
<!-- check: 108-99=9 -->
<!-- check: 108-94=14 -->
<!-- check: 108-89=19 -->

Breaking down what each hand removes:

- **A♦4♥**: cuts remaining diamonds from 10 to 9, dropping flushes from 45 → 36; all 9 removed combos are **nut flushes**, plus 3 AKo and 2 combos of 44.
- **K♣Q♥**: leaves all 45 flushes untouched, yet slashes Kx top pair from 51 → 32 (K♣ cuts 1 suited + 3 offsuit per K class, and Q♥ also removes K♥Q♥ and K♠Q♥).
- **5♦6♥**: trims flushes only (45 → 36), leaving Kx and sets untouched.

<!-- check: suitCombos("d","Kd7s2c4d9d")=45 -->
<!-- check: suitCombos("d","Kd7s2c4d9d")-suitCombos("d","Kd7s2c4d9dAd4h")=9 -->
<!-- check: C(9,2)=36 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo","Kd7s2c4d9d")=51 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo","Kd7s2c4d9dKcQh")=32 -->
<!-- check: 51-32=19 -->
<!-- check: unblocked("KQs","Kd7s2c4d9dKcQh")=1 -->
<!-- check: unblocked("77 22 44 99","Kd7s2c4d9dAd4h")=10 -->
<!-- check: 12-10=2 -->
<!-- check: unblocked("AKo","Kd7s2c4d9dAd4h")=6 -->
<!-- check: 9-6=3 -->
<!-- check: suitCombos("d","Kd7s2c4d9d5d6h")=36 -->
<!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d5d6h")=63 -->

### Quantity vs quality

By raw count, K♣Q♥ (19) > A♦4♥ (14) > 5♦6♥ (9). Yet in real play **A♦4♥ is often the favorite bluff** — it removes the **strongest** part of villain's range (all nut flushes), capping their ability to raise or snap-call comfortably.

Priority order when picking river bluffs:

1. Block the **top of their continuing range** (nuts, sets);
2. Block the **bulk of their calls** (top pair);
3. Avoid blocking their **folding range** (e.g., 6♠5♠ blocks villain's own busted 65s draws that would have folded anyway).

<!-- check: unblocked("65s","Kd7s2c4d9d6s5s")=3 -->

> Memory hook: **bluffs want to block calls; value bets want to block folds.** Holding a King when value-betting Kx blocks the very top-pair calls you want to get paid by — which is why nut flushes extract bigger value than Kx.

---

## 3. Value-to-Bluff Ratio on the River

### In one sentence

**In a polarized bet, bluff share equals your opponent's pot odds** — making them indifferent to bluff-catching.

### Quota first, selection second

Pot is 100, you bet 75. From Vol. 5: 30% bluffs and 70% value — 7 value bets for every 3 bluffs.

<!-- check: polarizedBluffShare(100,75)=0.30 -->
<!-- check: polarizedValueShare(100,75)=0.70 -->
<!-- check: 75/(100+2*75)=0.30 -->

With 7 value combos and bluff candidates like 6♠5♠, A♦4♥, and K♣Q♥, pick **A♦4♥** (blocks nuts) and **K♣Q♥** (blocks the most top pair) over 6♠5♠ (blocks nothing).

<!-- check: 0.3*10=3 -->
<!-- check: 0.7*10=7 -->

Two clean steps: **the ratio decides how many times you bluff; blockers decide which hands do the bluffing.**

<!-- check: polarizedBluffShare(100,75)+polarizedValueShare(100,75)=1 -->

---

## 4. Check-Raising: Bigger Bullets Need More Folds

### In one sentence

**Check-raising puts more chips at risk than leading out, so it needs more fold equity — making blockers even more critical.**

### Fold equity needed for a river check-raise

Flip seats: you're in the BB, BTN bets 50 into a pot of 100, and you check-raise to **175** — risking 175 to win the 150 already in the middle:

```
Break-even fold rate = raise ÷ (pot + bet + raise) = 175 ÷ 325 ≈ 53.8%
```

<!-- check: 175/(100+50+175)=0.5385 -->
<!-- check: 100+50=150 -->
<!-- check: 175/325=0.5385 -->
<!-- check: evBluff(150,175,0.5385)=0 -->
<!-- check: evBluff(150,175,0.5)=-12.5 -->
<!-- check: evBluff(150,175,0.55)=3.75 -->
<!-- check: evBluff(150,175,0.6)=20 -->

Compare that with betting 75 straight into 100 (42.9% fold equity needed). Check-raising to 175 costs 100 more and demands **~11 extra percentage points** of folds — save those bluffs for premium blockers like A♦ or key Kx.

<!-- check: alpha(100,75)=0.4286 -->
<!-- check: 175-75=100 -->
<!-- check: 100*(0.5385-0.4286)=11 -->

Facing your raise, BTN must call 125 more (175 − 50) to win a final pot of 450. By the same polarized math, ~27.8% of your check-raise range should be bluffs (125 ÷ 450).

<!-- check: 175-50=125 -->
<!-- check: 100+50+175+125=450 -->
<!-- check: 125/450=0.2778 -->

### When to check-raise

- **Nutted value hands**: sets and flushes drive the range; bluffs balance them;
- **Over-stabbing opponents**: tax players who bet far too often (Vol. 7);
- **Nut advantage**: boards where you hold more sets and flushes than the bettor.

---

## 5. Common Mistakes

### Mistake 1: Over-bluffing just because you have a blocker

Blockers pick **which** hands bluff, not **how often** — stay inside Vol. 5's bluff budget or opponents can snap-call profitably.

### Mistake 2: Counting quantity while ignoring quality

Blocking 19 top-pair combos (K♣Q♥) beats 14 (A♦4♥) on paper, yet deleting all nut flushes changes how aggressively villain can play back. Quality first, then quantity.

### Mistake 3: Forgetting blockers cut both ways

Your own cards also tell a story. Good opponents know which bluff combos show up most often — another reason GTO mixes rather than bluffing only one pattern.

### Mistake 4: Thinking check-raises are only for the nuts

Passive players check-raise only pure value — a massive, exploitable leak (Vol. 7). Balanced ranges pair value and bluffs in proportion to villain's call odds.

---

## 6. Exercises

1. With three diamonds on the river, you hold the A♦. How many "any two diamonds" flush combos drop?
2. On our example board, if you hold K♣Q♥, how many of villain's 108 continuing combos remain, and what did you mainly block?
3. Pot is 100, you bluff 75 with 6♠5♠ (blocks nothing). What fold % breaks even? What is EV if they fold 60%?
4. Opponent bets 50 into 100 and you check-raise to 250 (instead of 175). What is the new break-even fold rate?
5. Why do 5♦6♥ and 6♠5♠ differ by so many blocked combos despite changing only one suit?
6. When thin value-betting Kx against top pair, is it better to hold a King or not? Why?
7. Pot is 100, you bet 150 polarized on the river. What share of your betting range should be bluffs?

### Answers

1. **45 → 36** — 9 nut-flush combos removed.
   <!-- check: suitCombos("d","Kd7s2c4d9d")=45 -->
   <!-- check: suitCombos("d","Kd7s2c4d9dAd4h")=36 -->
   <!-- check: 45-36=9 -->
2. **89 remain** — 19 blocked, mainly Kx top pairs (Kx drops 51 → 32), while all 45 flushes remain.
   <!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9dKcQh")+suitCombos("d","Kd7s2c4d9dKcQh")=89 -->
   <!-- check: 108-89=19 -->
   <!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo","Kd7s2c4d9d")=51 -->
   <!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo","Kd7s2c4d9dKcQh")=32 -->
   <!-- check: suitCombos("d","Kd7s2c4d9dKcQh")=45 -->
3. alpha = 75 ÷ 175 ≈ **42.9%**; at 60% folds, EV = 0.6 × 100 − 0.4 × 75 = **+30**.
   <!-- check: alpha(100,75)=0.4286 -->
   <!-- check: 75/175=0.4286 -->
   <!-- check: evBluff(100,75,0.6)=30 -->
   <!-- check: 0.6*100-0.4*75=30 -->
4. 250 ÷ (100 + 50 + 250) = 250 ÷ 400 = **62.5%** — bigger raises need more folds.
   <!-- check: 250/(100+50+250)=0.625 -->
   <!-- check: 250/400=0.625 -->
   <!-- check: evBluff(150,250,0.625)=0 -->
   <!-- check: evBluff(150,250,0.6)=-10 -->
5. 5♦6♥ blocks **9 flush combos**; 6♠5♠ blocks **0**. Holding one diamond drops live flush combos from C(10,2) to C(9,2).
   <!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d5d6h")+suitCombos("d","Kd7s2c4d9d5d6h")=99 -->
   <!-- check: 108-99=9 -->
   <!-- check: unblocked("K9s-KQs AKs KTo-KQo AKo 77 22 44 99","Kd7s2c4d9d6s5s")+suitCombos("d","Kd7s2c4d9d6s5s")=108 -->
   <!-- check: C(10,2)-C(9,2)=9 -->
6. Better **not** to hold the extra blockers — holding a King removes villain's Kx calls. Value bets want villain's calling range full; bluffs want it thin.
7. 150 ÷ (100 + 2 × 150) = 150 ÷ 400 = **37.5%**.
   <!-- check: polarizedBluffShare(100,150)=0.375 -->
   <!-- check: 150/400=0.375 -->
   <!-- check: 100+2*150=400 -->

---

## Key Takeaways

> **Your cards can't be in your opponent's hand — block nuts first, then top pair, avoid blocking folds.**
> **The ratio decides how often you bluff; blockers decide which hands bluff.**
> **Check-raises cost more: break-even fold % = raise ÷ (pot + bet + raise).**
