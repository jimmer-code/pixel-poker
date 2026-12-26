# Poker Handbook · Vol. 4: Ranges, Equity, and Board Texture

> This volume answers: **"Who does this flop favor, and how strong is my hand really?"**
> Time to upgrade from hand-vs-hand to **range-vs-range**: equity, equity realization, range advantage, nut advantage, and dry vs wet boards.
> One spot carries the whole volume; equity numbers come straight from `@pp/evaluator`, and ranges come from Vol. 3's preflop charts.

---

## 0. The Example Hand

6-max, 100bb. You are on the **BTN** with **A♦Q♦**, open to 2.5bb, and the **BB** calls.

From Vol. 3, this is a classic single-raised pot (SRP, BTN vs BB):

- Your range: BTN open-raise range (42.5% of all hands);
- Opponent's range: BB calling range vs BTN open (37.6% of all hands).

<!-- check: rfiPct("BTN")=0.425 -->
<!-- check: pfShare("vs-rfi","BB","BTN","call")=0.376 -->

Two completely different flops:

- **Dry board**: K♦7♠2♣ — no flush draws, almost no straight connectivity;
- **Wet board**: T♦9♦6♥ — flush draws and straight draws everywhere (our Vol. 1 board).

---

## 1. Hand vs Hand → Range vs Range

### In one sentence

**Postflop you never see your opponent's exact cards, so evaluate your hand (or your range) against their entire range.** Equity is your average share of the pot if all remaining cards were dealt out.

### Analogy

Like comparing team depth: hand-vs-hand pits one star against one star; range-vs-range pits both full rosters together. A♦Q♦ is one strong player, yet strategy depends on how the entire roster matches up.

### Math on the example hand

Running `rangeVsRange` with BTN's open range vs BB's calling range (weighted by preflop frequency):

| Flop | BTN range equity | BB range equity |
|---|---|---|
| K♦7♠2♣ (dry) | 57.1% | 42.9% |
| T♦9♦6♥ (wet) | 52.6% | 47.4% |
| A♠8♦3♣ (A-high dry) | 58.5% | 41.5% |

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.429 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.474 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","As8d3c")=0.5855 -->
<!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","As8d3c")=0.4145 -->

Your specific hand A♦Q♦ against BB's calling range:

| Board | A♦Q♦ vs BB call range |
|---|---|
| K♦7♠2♣ | 58.1% |
| T♦9♦6♥ | 67.6% (nut flush draw + two overs) |
| T♦9♦6♥ turn Q♣ | 80.5% (top pair, top kicker + nut flush draw) |

<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6h")=0.676 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6hQc")=0.805 -->

> Notice the contradiction that isn't actually one: on the wet board your **range** loses equity, yet your **specific hand** spikes to 67.6% because A♦Q♦ is the exact kind of combo draw that thrives there.

---

## 2. Equity and Equity Realization

### In one sentence

**Equity is your theoretical share of the pot at showdown; equity realization is the fraction you actually capture in real play.** Some hands struggle to collect what they "owe."

### Analogy

Equity is gross salary; realization is take-home pay after taxes. Being out of position, dominated, or passive raises your tax rate.

### High equity ≠ easy to play

On K♦7♠2♣ against BB's calling range:

| Hand | Equity | Why it plays harder or easier |
|---|---|---|
| 7♥6♥ (middle pair, weak kicker) | 64.1% | Often wins small pots and loses big ones across three streets |
| Q♥J♥ (two overcards) | 39.7% | Lower raw equity, yet IP with backdoors lets it over-realize |
| A♦Q♦ | 58.1% | Overcards + backdoor nut flush draw realize very well |

<!-- check: equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")=0.641 -->
<!-- check: equityVs("QhJh","vs-rfi/BB/BTN/call","Kd7s2c")=0.397 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->

7♥6♥ has about 6 percentage points more raw equity than A♦Q♦, yet it's harder to realize: tough to face raises, awkward on overcard turns and rivers. Meanwhile A♦Q♦ leverages position and strong redraws to capture more than its raw share.

<!-- check: 100*(equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")-equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c"))=6 -->

---

## 3. Range Advantage and Nut Advantage

### In one sentence

**Range advantage asks whose entire range is stronger overall; nut advantage asks who holds more of the very strongest hands.** Together they govern betting frequency and sizing.

### Analogy

Range advantage is average team strength; nut advantage is how many superstars sit on the bench. A weaker overall roster can still steal games with more superstars.

### Math on the example hand

Comparing hand-strength tiers across both weighted ranges:

**K♦7♠2♣ (dry)**

| Hand tier | BTN range | BB range |
|---|---|---|
| Two pair+ | 4.0% | 3.1% |
| Trips+ | 1.8% | 0.7% |
| Straight+ | 0.0% | 0.0% |

<!-- check: tierShare("rfi/BTN","Kd7s2c","two-pair")=0.040 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","two-pair")=0.031 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","trips")=0.018 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","trips")=0.007 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","straight")=0 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","straight")=0 -->

**T♦9♦6♥ (wet)**

| Hand tier | BTN range | BB range |
|---|---|---|
| Two pair+ | 4.2% | 3.2% |
| Trips+ | 2.4% | 1.6% |
| Straight+ | 0.6% | 0.9% |

<!-- check: tierShare("rfi/BTN","Td9d6h","two-pair")=0.042 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","two-pair")=0.032 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","trips")=0.024 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","trips")=0.016 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","straight")=0.006 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->

You hold range advantage on both flops (57.1% / 52.6%) and lead in two pair+ overall. Yet look at the bottom line on the wet board: **BB actually holds more flopped straights (0.9% vs 0.6%)** because their calling range is denser in suited connectors. That's how nut advantage can shift — you're still ahead overall, but BB's dense straights give their check-raises real teeth.

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->

---

## 4. Dry vs Wet Boards: Where Betting Tendencies Come From

### In one sentence

**Dry boards (high, disconnected, few draws) favor frequent small c-bets; wet boards (draw-heavy, tight equities) push strategies toward larger, lower-frequency bets and more checks.**

### Side-by-side comparison

| | K♦7♠2♣ (dry) | T♦9♦6♥ (wet) |
|---|---|---|
| BTN range equity | 57.1% | 52.6% |
| BTN two pair+ share | 4.0% | 4.2% |
| BB flopped straight share | 0.0% | 0.9% |
| A♦Q♦ vs BB range | 58.1% | 67.6% |

<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
<!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
<!-- check: tierShare("rfi/BTN","Kd7s2c","two-pair")=0.040 -->
<!-- check: tierShare("rfi/BTN","Td9d6h","two-pair")=0.042 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Kd7s2c","straight")=0 -->
<!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
<!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Td9d6h")=0.676 -->

Strategy chain:

- **Dry board**: big range lead and very little pushback → small, high-frequency c-bets apply cheap pressure across your whole range;
- **Wet board**: narrower lead and opponent holds more straights → polarize with larger bets at lower frequency to charge draws while checking back hands that want pot control.

Exact sizings and frequencies belong in Vol. 5 and solver outputs — remember the chain **texture → advantage → tendency**.

---

## 5. Common Mistakes

### Mistake 1: Treating one hand's equity as the whole range

"I have 67% equity" describes A♦Q♦, not BTN's full range (52.6%). Your range still has to check frequently on wet boards even when your exact combo is loving life.

### Mistake 2: Forgetting ranges are weighted

BB doesn't play all 37.6% equally — combos carry preflop frequencies. Both equity and nut shares must be weighted properly, which is why this volume pulls straight from `rangeOf`.

### Mistake 3: Equating nut advantage with range advantage

On T♦9♦6♥, BTN leads overall equity (52.6%) yet trails in flopped straights (0.6% vs 0.9%). A strong middle doesn't automatically beat a denser top end.

### Mistake 4: Blindly barreling raw equity

7♥6♥ holds 64.1% raw equity on K♦7♠2♣, yet a weak middle pair struggles to realize equity across three streets. Always ask whether your hand can actually collect it.

---

## 6. Exercises

1. Why think range-vs-range postflop instead of hand-vs-hand?
2. On K♦7♠2♣, who holds the range advantage (BTN open vs BB call), and by how much?
3. Switch to T♦9♦6♥ — how does the range lead shift, and who has more flopped straights?
4. Define equity vs equity realization using one example each from this volume.
5. Describe a dry board vs a wet board, and the default c-bet tendency on each.
6. What is A♦Q♦'s equity vs BB on K♦7♠2♣? Does a blank 3♠ turn raise or lower it, and why?

### Answers

1. Because you can't see your opponent's exact cards, you have to weigh every hand they could hold. A single combo is just one sample.
2. BTN leads **57.1% to 42.9%** — roughly a **14-point** range advantage.
   <!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.571 -->
   <!-- check: 1-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")=0.429 -->
   <!-- check: 100*(2*rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")-1)=14.2 -->
3. BTN's equity drops to **52.6%** (~4.5 points lower), and BB takes the lead in flopped straights (**0.9% vs 0.6%**).
   <!-- check: rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h")=0.526 -->
   <!-- check: 100*(rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Kd7s2c")-rangeVs("rfi/BTN","vs-rfi/BB/BTN/call","Td9d6h"))=4.5 -->
   <!-- check: tierShare("vs-rfi/BB/BTN/call","Td9d6h","straight")=0.009 -->
   <!-- check: tierShare("rfi/BTN","Td9d6h","straight")=0.006 -->
4. Equity is your average showdown share; realization is what you actually capture. Example: 7♥6♥ has 64.1% raw equity on K♦7♠2♣ yet under-realizes as a weak middle pair; Q♥J♥ has 39.7% yet over-realizes IP with strong redraws.
   <!-- check: equityVs("7h6h","vs-rfi/BB/BTN/call","Kd7s2c")=0.641 -->
   <!-- check: equityVs("QhJh","vs-rfi/BB/BTN/call","Kd7s2c")=0.397 -->
5. Dry: high, disconnected, draw-light (K♦7♠2♣) → small, frequent c-bets. Wet: dense straight and flush draws (T♦9♦6♥) → larger, lower-frequency bets with more checks.
6. **58.1%** on K♦7♠2♣, dropping to **~52.3%** on a blank 3♠ turn: A♦Q♦ is still Ace-high, and with one fewer card to come, its chance to improve shrinks.
   <!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c")=0.581 -->
   <!-- check: equityVs("AdQd","vs-rfi/BB/BTN/call","Kd7s2c3s")=0.5233 -->

---

## Key Takeaways

> **Always think range vs range postflop — a single hand is just one sample.**
> **Equity is on paper; realization depends on position, draws, and initiative.**
> **Range advantage drives frequency; nut advantage drives sizing. Small and often on dry boards, bigger and selective on wet boards.**
