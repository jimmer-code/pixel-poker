# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Jimmy, a recreational live (in-person) Texas Hold'em player who wants to get better fast. Plays 6-max against bots alone, drills spots, and reviews mistakes. Cannot compute EV or equity at the table yet and uses the app to build that intuition. Uses phone and desktop about equally: phone for short daily sessions and between live hands, desktop for longer practice and review.

## Product Purpose

A single-player GTO training app. Every hero decision at the table or in a drill is graded against a trusted strategy, tagged with concepts, and fed into a leak report and an SM-2 wrongbook; the daily flow (review due mistakes, 20 leak drills, 30 hands, summary) turns those leaks into practice. Success: Jimmy plays measurably better live, and the app is pleasant enough to open every day.

## Positioning

Grades against real solver output, not heuristics: L1 preflop tables, L2 flop solve library (8 scenarios × 150 flops), L3 in-browser WASM solver; L4 heuristics are never presented as a trusted answer. Everything runs in the browser; no account, no server.

## Operating Context

- Screens: home (daily training entry, leak report), 6-max table vs bots with live coach HUD (L1–L3 levels, simple/pro view), spot drills (SpotTrainer), practice/daily flow, wrongbook, review/replay, learn/handbook, calculator + mental-math drills (`/calc.html`), settings, about.
- Sessions are short and repeated; decision speed matters. Stacks reset to 100bb each hand on training tables; results in bb.
- Data lives in the browser (IndexedDB/localStorage), per device.

## Capabilities and Constraints

- React 19 + Vite; the table is a DOM/CSS component (`src/table/`), shared by every screen that shows cards. COOP/COEP required (SharedArrayBuffer for the solver).
- Chinese UI (简体中文). Amounts shown in bb.
- 9-max table is planned for a later batch; online mode exists in code but is not deployed.
- The pixel-art identity is retired. Jimmy chose the club-felt direction (prototype A, 2026-11-15); see DESIGN.md and PLAN.md §10.1.

## Brand Commitments

Name: pixel-poker (repo / domain poker.acity.me). Visual identity: club felt — dark room, green felt, ivory four-colour cards, brass accent.

## Evidence on Hand

Real strategy data: preflop tables, 1200 solved flops, concept taxonomy (`data/coach/concepts.yaml`), grading rules. No users, testimonials, or benchmarks; do not invent any.

## Product Principles

1. The trusted answer is the product: always show which layer an answer came from, never dress a heuristic as GTO.
2. Table first (Jimmy's rule): anything involving cards is shown on a real table, and nothing the table already shows is repeated as text. The table and the action buttons own the screen; GTO frequencies live on the buttons; coaching answers "why" and stays one glance away.
3. Fast loops: no motion or ceremony that slows a decision or a drill.
4. Feels like a poker room, not an admin dashboard.
5. Equal quality on phone and desktop.

## Accessibility & Inclusion

Suits must stay distinguishable without relying on red/black alone (four-color deck or shape); tap targets sized for one-handed phone use.
