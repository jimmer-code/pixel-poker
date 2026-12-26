# Poker Handbook · Vol. 3: Position and Preflop Ranges

> This volume answers: **"From this seat in this spot, should I play this hand — and how?"**
> All range numbers come from the repository's preflop charts (`@pp/strategy`, 6-max 100bb rake-free),
> sourced from Leakproof Preflop Ranges v1.0.0 (CC BY 4.0, Leakproof/a-hanamoto, see `data/preflop/README.md`).
> Automated tests verify every number against the charts. One hand carries the whole volume.

---

## 0. The Example Hand

6-max cash, 100bb effective. You are dealt **K♦Q♦** (KQs).

Same hand, three spots:

- **Spot 1**: folded to you on the Button (BTN) — open or fold?
- **Spot 2**: Under the Gun (UTG) opens, you're on the BTN — call, 3-bet, or fold?
- **Spot 3**: you open from the BTN, the Big Blind (BB) 3-bets — what now?

Everything comes down to **position + range**.

---

## 1. Positional Value: Acting Last Wins

### In one sentence

**Position is acting order.** The later you act, the more information you see before putting money in, so the wider you can profitably play.

### Analogy

Like negotiating in a line: the first bidder names a price blindly; the last bidder sees everyone else's reaction first. The Button always acts last postflop; UTG acts first.

### Open-raising width by position

When it folds to you (RFI — raise first in), the chart frequencies are:

| Position | Open % | Open size |
|---|---|---|
| UTG | 18.2% | 2bb |
| HJ | 22.5% | 2bb |
| CO | 27.8% | 2.5bb |
| BTN | 42.5% | 2.5bb |
| SB | 43.7% | 3bb |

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

The pattern is unmistakable: **closer to the Button means wider opens.** UTG opens ~18%; BTN opens over 42%. Two reasons: fewer players left to wake up with a hand, and guaranteed postflop position. The Small Blind opens widest but sizes up to 3bb because it will always play out of position against the Big Blind, so it wants extra fold equity up front.

---

## 2. RFI: Entering the Pot First

### In one sentence

**When opening first, raise or fold — don't limp.** Look up open ranges by seat.

### Math on the example hand

With K♦Q♦ (KQs):

- From **UTG**: 100% open-raise;
- From **BTN**: 100% open-raise.

The real difference lives at the bottom of the range. On the BTN, even 22 and A2o open 100%, Q2s mixes 50/50 raise/fold, and K2o folds. From UTG, 22 opens only ~16.7% (one in six), A9o mixes 50%, 76s folds, and A9s is the lowest suited Ace that always opens.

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

> Mixed strategies matter: Q2s on the BTN raises half the time and folds half the time. GTO charts are frequencies, not rigid rules — borderline hands have nearly identical EV either way, so mixing keeps you unreadable.

---

## 3. Facing an Open: 3-Bet, Call, or Fold

### In one sentence

**When someone opens before you, ask three things: where am I, who opened, and which tier is my hand in?**

### Analogy

Like returning serve: serve speed (opener's position) and court position (your seat) decide whether to defend or counterattack. The earlier the opener, the stronger their range and the tighter you must play.

### Math on the example hand (Spot 2)

UTG opens to 2bb, you hold K♦Q♦ on the BTN: the chart says **100% 3-bet** (to 6bb).

<!-- check: pfFreq("vs-rfi","BTN","UTG","KQs","raise")=1 -->
<!-- check: pfSize("vs-rfi","BTN","UTG")=6 -->

Overall BTN response vs a UTG open: fold 84.6%, call 6.0%, 3-bet 9.4% — **continuing only ~15% of hands.**

<!-- check: pfShare("vs-rfi","BTN","UTG","fold")=0.846 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","call")=0.060 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","raise")=0.094 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","call")+pfShare("vs-rfi","BTN","UTG","raise")=0.154 -->
<!-- check: pfShare("vs-rfi","BTN","UTG","fold")+pfShare("vs-rfi","BTN","UTG","call")+pfShare("vs-rfi","BTN","UTG","raise")=1 -->

Why so tight? UTG opens only 18.2% — a very strong range — so flatting too wide leaves you dominated even in position. Representative hands:

<!-- check: rfiPct("UTG")=0.182 -->

| Hand | BTN vs UTG |
|---|---|
| QQ | 3-bet ~83%, call ~17% |
| TT | 100% 3-bet |
| AQo | 100% 3-bet |
| AJs | 3-bet ~75%, call ~25% |
| 77 | call ~67%, 3-bet ~33% |
| A5s | 3-bet ~75%, fold ~25% |
| 87s | fold |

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

### From the Big Blind's perspective

BTN opens to 2.5bb, action on you in the BB: fold 50.3%, call 37.6%, 3-bet 12.1% (to 14bb) — **defending nearly half of all hands.** You already have 1bb invested and get a great price, so even K2s calls, while K2o folds: suitedness draws the exact line here.

<!-- check: pfShare("vs-rfi","BB","BTN","fold")=0.503 -->
<!-- check: pfShare("vs-rfi","BB","BTN","call")=0.376 -->
<!-- check: pfShare("vs-rfi","BB","BTN","raise")=0.121 -->
<!-- check: pfSize("vs-rfi","BB","BTN")=14 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","K2s","call")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","K2o","fold")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","A5s","call")=1 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","AJo","call")=0.25 -->
<!-- check: pfFreq("vs-rfi","BB","BTN","AJo","raise")=0.75 -->

The Small Blind facing a BTN open has **no calling range** in these charts — fold 84.2%, 3-bet 15.8% (to 11.5bb). Flatting puts you out of position against both the BTN and potentially a squeezing BB, so it plays 3-bet or fold.

<!-- check: pfShare("vs-rfi","SB","BTN","call")=0 -->
<!-- check: pfShare("vs-rfi","SB","BTN","fold")=0.842 -->
<!-- check: pfShare("vs-rfi","SB","BTN","raise")=0.158 -->
<!-- check: pfSize("vs-rfi","SB","BTN")=11.5 -->

---

## 4. Facing a 3-Bet: Your Second Preflop Choice

### In one sentence

**When your open gets 3-bet, know how wide you must defend, then sort your hand into 4-bet, jam, call, or fold.**

### Math on the example hand (Spot 3)

You open BTN to 2.5bb and BB 3-bets to 14bb. K♦Q♦ is a **100% jam** — the 4-bet size is already 29.5bb, and KQs is too strong to fold or play awkwardly shallow, so shipping it simplifies the spot cleanly.

<!-- check: pfFreq("vs-3bet","BTN","BB","KQs","allin")=1 -->
<!-- check: pfSize("vs-3bet","BTN","BB")=29.5 -->

Overall opener response facing a 3-bet (conditional on having opened):

| Spot | Fold | Call | 4-bet | All-in |
|---|---|---|---|---|
| UTG opens, HJ 3-bets | 51.5% | 29.0% | 14.1% | 5.4% |
| BTN opens, BB 3-bets | 66.1% | 20.2% | 5.0% | 8.7% |

<!-- check: pfCond("vs-3bet","UTG","HJ","fold")=0.515 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","call")=0.290 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","raise")=0.141 -->
<!-- check: pfCond("vs-3bet","UTG","HJ","allin")=0.054 -->
<!-- check: pfCond("vs-3bet","BTN","BB","fold")=0.661 -->
<!-- check: pfCond("vs-3bet","BTN","BB","call")=0.202 -->
<!-- check: pfCond("vs-3bet","BTN","BB","raise")=0.050 -->
<!-- check: pfCond("vs-3bet","BTN","BB","allin")=0.087 -->

UTG continues almost half the time; BTN continues only about a third — because BTN opened much wider (42.5%) and has to fold all that extra fat facing a big 3-bet.

<!-- check: 1-pfCond("vs-3bet","UTG","HJ","fold")=0.485 -->
<!-- check: 1-pfCond("vs-3bet","BTN","BB","fold")=0.339 -->
<!-- check: rfiPct("BTN")=0.425 -->

Representative UTG hands facing an HJ 3-bet:

| Hand | UTG play |
|---|---|
| AA | 100% 4-bet (to 16bb) |
| KK | 50% 4-bet, 50% all-in |
| AKo | ~25% 4-bet, ~75% all-in |
| AQs / KQs | 100% call |
| TT | ~83% call, ~17% 4-bet |
| 77 | 100% call |
| A5s | ~75% fold, ~25% all-in |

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

Pattern: **suited broadways (AQs, KQs) call, top pairs 4-bet or jam, and wheel suited Aces (A5s) mix fold and jam bluffs.** Pocket pair strength drives the action; suitedness buys playability.

---

## 5. Common Mistakes

### Mistake 1: Limping first in

Our charts (Leakproof) use only raise or fold when opening first. (Some solvers mix SB limps — an advanced topic we skip here.) For most players, limping puts you on the back foot: facing an iso-raise forces you to play a bloated pot with a capped, passive range. Raise to enter, or fold.

### Mistake 2: Memorizing charts while ignoring bet size and stack depth

These charts assume **6-max, 100bb effective, no rake.** Shallower stacks or different open sizes shift every range — for instance, against a tiny 2bb UTG open, the BB calls **47.4%** of hands.

<!-- check: pfShare("vs-rfi","BB","UTG","call")=0.474 -->
<!-- check: pfSize("vs-rfi","BB","UTG")=11 -->

### Mistake 3: Thinking every hand has one single "right" action

Many chart frequencies are 0.5 or 0.25. That means the hand sits on a razor's edge — mixing keeps you balanced and unexploitable over a large sample.

### Mistake 4: Confusing continue frequency with hand strength

BTN continuing only 15% vs UTG doesn't mean the other 85% are junk — it means UTG's range is too strong to give marginal hands a profitable price.

---

## 6. Exercises

1. It folds to you in the CO. What is the CO open % and open size?
2. It folds to you with 22 on the BTN. Do you open? What about from UTG?
3. UTG opens and you hold AQo on the BTN. What's the play?
4. BB facing a 2.5bb BTN open: what do K2s and K2o each do? What does that teach?
5. In the SB facing a BTN open, can you call? What are the frequencies of all three actions?
6. You open UTG and HJ 3-bets. How do you play AA and A5s?

### Answers

1. CO opens **27.8%** to **2.5bb**.
   <!-- check: rfiPct("CO")=0.278 -->
   <!-- check: pfSize("rfi","CO","-")=2.5 -->
2. BTN opens 22 **100%**; UTG opens 22 only **~16.7%** (about one in six).
   <!-- check: pfFreq("rfi","BTN","-","22","raise")=1 -->
   <!-- check: pfFreq("rfi","UTG","-","22","raise")=0.1667 -->
3. AQo on the BTN vs a UTG open is a **100% 3-bet** (to 6bb).
   <!-- check: pfFreq("vs-rfi","BTN","UTG","AQo","raise")=1 -->
   <!-- check: pfSize("vs-rfi","BTN","UTG")=6 -->
4. K2s calls **100%**, K2o folds **100%**. Suitedness adds enough flush equity and playability to turn borderline folds into profitable calls.
   <!-- check: pfFreq("vs-rfi","BB","BTN","K2s","call")=1 -->
   <!-- check: pfFreq("vs-rfi","BB","BTN","K2o","fold")=1 -->
5. No calling (call = **0**): 3-bet **15.8%** or fold **84.2%**.
   <!-- check: pfShare("vs-rfi","SB","BTN","call")=0 -->
   <!-- check: pfShare("vs-rfi","SB","BTN","raise")=0.158 -->
   <!-- check: pfShare("vs-rfi","SB","BTN","fold")=0.842 -->
6. AA is a **100% 4-bet** (to 16bb); A5s folds **~75%** and jams **~25%**.
   <!-- check: pfFreq("vs-3bet","UTG","HJ","AA","raise")=1 -->
   <!-- check: pfSize("vs-3bet","UTG","HJ")=16 -->
   <!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","fold")=0.75 -->
   <!-- check: pfFreq("vs-3bet","UTG","HJ","A5s","allin")=0.25 -->

---

## Key Takeaways

> **Closer to the Button, open wider; raise first in, don't limp.**
> **Facing an open, check who opened and from where — suited hands earn extra life.**
> **Facing a 3-bet: 4-bet/jam the premiums, call strong suited broadways, drop the fringe.**
