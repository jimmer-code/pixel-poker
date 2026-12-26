# Preflop Table Cross-Check Report (6max 100bb No-Rake)

Run command:

```sh
node data/preflop/crosscheck/crosscheck.mjs
```

> **Disclaimer:** `reference-rfi.json` is an **approximate reference**, NOT a solver output.
> It encodes a consensus of widely published mainstream 100bb 6-max low/no-rake (ChipEV) GTO RFI charts
> rounded to 0.25 increments. It is used solely to flag large structural discrepancies (`|diff| > 50%`)
> against Leakproof Preflop Ranges v1.0.0 (`data/preflop/6max-100bb/*.json`).

## Summary

- Tables checked: **78** (5 RFI + 73 facing-action tables)
- RFI cells with `|Leakproof - Reference| > 50%`: **61**
- RFI borderline cells (`|diff| = 50%`, informational only): **25**
- Hard internal dominance violations (`> 25%`, reach `>= 10%`): **0**
- Suspect cells written to `suspect.json`: **61** across **5** table(s)

## RFI Per-Position Summary

| Position | Table | Raise | Leakproof VPIP | Ref VPIP | Ref Target | Disputed (`|diff|>50%`) | Leakproof Higher | Ref Higher | Borderline (`=50%`) | Mean Abs Diff |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| UTG | `rfi-UTG` | 2bb | 18.2% | 18.9% | 16–20% | **3** | 0 | 3 | 6 | 4.7% |
| HJ | `rfi-HJ` | 2bb | 22.5% | 22.9% | 21–25% | **8** | 3 | 5 | 6 | 7.6% |
| CO | `rfi-CO` | 2.5bb | 27.8% | 30.9% | 28–33% | **18** | 2 | 16 | 4 | 12.5% |
| BTN | `rfi-BTN` | 2.5bb | 42.5% | 49.5% | 43–50% | **18** | 0 | 18 | 5 | 12.1% |
| SB | `rfi-SB` | 3bb | 43.7% | 47.4% | 40–46% | **14** | 1 | 13 | 4 | 10.2% |

## Key Structural Pattern

Leakproof's overall VPIP percentages per position are close to mainstream 100bb 6-max ranges, and every table passes strict monotonic dominance checks. However, Leakproof systematically **under-opens suited connectors and low suited gappers** (flagged suited hands include `Q9s`, `J9s`, `T9s`, `K5s`, `Q8s`, `98s`, `87s`, `K2s`, `Q7s`, `Q6s`, `J8s`, `J7s`, `T8s`, `76s`, `K4s`, `K3s`, `65s`, `54s`, …) while **over-opening offsuit high-card hands** (HJ A8o/A9o/A7o; CO A7o/A6o; SB K5o).

## RFI Cells With `|diff| > 50%` (Included in `suspect.json`)

| Position | Hand | Leakproof Open | Reference Open | Diff (Leakproof - Ref) |
|---|---|---:|---:|---:|
| UTG | `Q9s` | 0% | 100% | -100% |
| UTG | `J9s` | 0% | 100% | -100% |
| UTG | `T9s` | 0% | 100% | -100% |
| HJ | `K5s` | 0% | 100% | -100% |
| HJ | `Q8s` | 0% | 100% | -100% |
| HJ | `J9s` | 0% | 100% | -100% |
| HJ | `98s` | 0% | 100% | -100% |
| HJ | `A8o` | 100% | 0% | +100% |
| HJ | `A9o` | 100% | 25% | +75% |
| HJ | `87s` | 0% | 75% | -75% |
| HJ | `A7o` | 75% | 0% | +75% |
| CO | `K2s` | 0% | 100% | -100% |
| CO | `Q7s` | 0% | 100% | -100% |
| CO | `Q6s` | 0% | 100% | -100% |
| CO | `J8s` | 0% | 100% | -100% |
| CO | `J7s` | 0% | 100% | -100% |
| CO | `T8s` | 0% | 100% | -100% |
| CO | `98s` | 0% | 100% | -100% |
| CO | `87s` | 0% | 100% | -100% |
| CO | `A7o` | 100% | 0% | +100% |
| CO | `76s` | 0% | 100% | -100% |
| CO | `A6o` | 100% | 0% | +100% |
| CO | `33` | 17% | 100% | -83% |
| CO | `K4s` | 25% | 100% | -75% |
| CO | `K3s` | 25% | 100% | -75% |
| CO | `JTo` | 25% | 100% | -75% |
| CO | `65s` | 0% | 75% | -75% |
| CO | `54s` | 0% | 75% | -75% |
| CO | `22` | 17% | 75% | -58% |
| BTN | `J4s` | 0% | 100% | -100% |
| BTN | `J3s` | 0% | 100% | -100% |
| BTN | `T6s` | 0% | 100% | -100% |
| BTN | `96s` | 0% | 100% | -100% |
| BTN | `86s` | 0% | 100% | -100% |
| BTN | `85s` | 0% | 100% | -100% |
| BTN | `76s` | 0% | 100% | -100% |
| BTN | `75s` | 0% | 100% | -100% |
| BTN | `65s` | 0% | 100% | -100% |
| BTN | `64s` | 0% | 100% | -100% |
| BTN | `54s` | 0% | 100% | -100% |
| BTN | `J2s` | 0% | 75% | -75% |
| BTN | `T5s` | 0% | 75% | -75% |
| BTN | `95s` | 0% | 75% | -75% |
| BTN | `J8o` | 0% | 75% | -75% |
| BTN | `T8o` | 0% | 75% | -75% |
| BTN | `74s` | 0% | 75% | -75% |
| BTN | `53s` | 0% | 75% | -75% |
| SB | `J4s` | 0% | 100% | -100% |
| SB | `J3s` | 0% | 100% | -100% |
| SB | `T6s` | 0% | 100% | -100% |
| SB | `96s` | 0% | 100% | -100% |
| SB | `86s` | 0% | 100% | -100% |
| SB | `76s` | 0% | 100% | -100% |
| SB | `75s` | 0% | 100% | -100% |
| SB | `65s` | 0% | 100% | -100% |
| SB | `54s` | 0% | 100% | -100% |
| SB | `Q2s` | 25% | 100% | -75% |
| SB | `J5s` | 25% | 100% | -75% |
| SB | `85s` | 0% | 75% | -75% |
| SB | `64s` | 0% | 75% | -75% |
| SB | `K5o` | 100% | 25% | +75% |

## Borderline RFI Cells (`|diff| = 50%`, Informational Only)

| Position | Hand | Leakproof Open | Reference Open | Diff |
|---|---|---:|---:|---:|
| UTG | `K7s` | 0% | 50% | -50% |
| UTG | `K6s` | 0% | 50% | -50% |
| UTG | `QJo` | 100% | 50% | +50% |
| UTG | `KTo` | 100% | 50% | +50% |
| UTG | `A9o` | 50% | 0% | +50% |
| UTG | `98s` | 0% | 50% | -50% |
| HJ | `K4s` | 0% | 50% | -50% |
| HJ | `T9s` | 50% | 100% | -50% |
| HJ | `T8s` | 0% | 50% | -50% |
| HJ | `76s` | 0% | 50% | -50% |
| HJ | `65s` | 0% | 50% | -50% |
| HJ | `54s` | 0% | 50% | -50% |
| CO | `Q5s` | 0% | 50% | -50% |
| CO | `Q4s` | 0% | 50% | -50% |
| CO | `T7s` | 0% | 50% | -50% |
| CO | `97s` | 0% | 50% | -50% |
| BTN | `Q2s` | 50% | 100% | -50% |
| BTN | `T4s` | 0% | 50% | -50% |
| BTN | `98o` | 0% | 50% | -50% |
| BTN | `K6o` | 100% | 50% | +50% |
| BTN | `43s` | 0% | 50% | -50% |
| SB | `Q3s` | 50% | 100% | -50% |
| SB | `J8o` | 0% | 50% | -50% |
| SB | `53s` | 0% | 50% | -50% |
| SB | `K4o` | 50% | 0% | +50% |

## Internal Consistency Checks (All 78 Tables)

Hard dominance checks (threshold `> 25%`, `reach >= 10%` on non-RFI/vs-RFI tables; violations added to `suspect.json`):

- Non-wheel suited same-high kicker (`XYs < XZs`): **0**
- Non-wheel offsuit same-high kicker (`XYo < XZo`): **0**
- Suited vs offsuit same ranks (`XYs < XYo`): **0**
- Pocket pair monotonicity (`AA < KK ... < 22`): **0**
- Cross-position RFI monotonicity (`UTG <= HJ <= CO <= BTN`): **0**

Informational inversions (NOT flagged as suspect — wheel blockers and connected hands can legitimately out-play higher gappers):

- Wheel-ace suited kicker inversions (`A6s–A9s < A5s–A2s`): **20**
- Same-low-card suited inversions (e.g. `J9s < T9s`): **74**
- Same-low-card offsuit inversions (e.g. `Q8o < T8o`): **47**

Sample same-low-card suited inversions (up to 10):

- `rfi-HJ`: `J9s` (0%) < `T9s` (50%)
- `vs-3bet-CO-vs-BTN`: `Q9s` (0%) < `T9s` (100%)
- `vs-3bet-CO-vs-BTN`: `J9s` (0%) < `T9s` (100%)
- `vs-3bet-HJ-vs-BTN`: `Q9s` (0%) < `T9s` (100%)
- `vs-3bet-HJ-vs-CO`: `K9s` (25%) < `T9s` (100%)
- `vs-3bet-HJ-vs-CO`: `Q9s` (0%) < `T9s` (100%)
- `vs-3bet-UTG-vs-BTN`: `QTs` (0%) < `JTs` (100%)
- `vs-3bet-UTG-vs-CO`: `QTs` (0%) < `JTs` (100%)
- `vs-3bet-UTG-vs-HJ`: `QTs` (0%) < `JTs` (100%)
- `vs-4bet-SB-vs-BTN`: `QTs` (50%) < `JTs` (100%)

## Notes on SB Comparison

Leakproof's `rfi-SB.json` uses a 3bb raise-only strategy (no limps). Full no-rake 6-max GTO solutions typically mix raising and limping from the SB. Both Leakproof and `reference-rfi.json` are compared on `open = 1 - fold`, with `reference-rfi.json` using an approximate raise-only-equivalent baseline (~43%).
