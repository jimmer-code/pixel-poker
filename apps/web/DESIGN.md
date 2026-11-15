---
name: pixel-poker
description: A 1920s Art Deco card salon at night for one player drilling GTO poker.
colors:
  lacquer-deep: "#080e0c"
  lacquer: "#0e1713"
  lacquer-raised: "#16231c"
  lacquer-hover: "#1d2e25"
  felt: "#123d2d"
  felt-light: "#174a36"
  felt-edge: "#246149"
  ivory: "#f2eddf"
  ivory-2: "#d2caba"
  ivory-3: "#a49e91"
  ivory-4: "#77756c"
  brass: "#c6a66b"
  brass-soft: "#8d7447"
  brass-faint: "rgba(198, 166, 107, 0.34)"
  slate: "#768797"
  slate-deep: "#566575"
  jade: "#3c9a75"
  vermilion: "#c44a36"
  oxblood: "#7f2a23"
  suit-spade: "#111815"
  suit-heart: "#d25242"
  suit-diamond: "#6b9bc9"
  suit-club: "#62ad86"
typography:
  display:
    fontFamily: "Josefin Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(2.5rem, 7vw, 4rem)"
    fontWeight: 600
    lineHeight: 0.98
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Josefin Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.6rem, 3vw, 2.6rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Josefin Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.1
  title-sm:
    fontFamily: "Josefin Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.2
  body:
    fontFamily: "PingFang SC, Hiragino Sans GB, Noto Sans SC, Microsoft YaHei, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.01em"
  body-sm:
    fontFamily: "PingFang SC, Hiragino Sans GB, Noto Sans SC, Microsoft YaHei, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "PingFang SC, Hiragino Sans GB, Noto Sans SC, Microsoft YaHei, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.2
  numeral:
    fontFamily: "Josefin Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.2
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
rounded:
  card: "3px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
components:
  button-action-fold:
    backgroundColor: "{colors.slate-deep}"
    textColor: "{colors.ivory}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "64px"
  button-action-call:
    backgroundColor: "{colors.jade}"
    textColor: "{colors.lacquer-deep}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "64px"
  button-action-raise:
    backgroundColor: "{colors.vermilion}"
    textColor: "{colors.ivory}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "64px"
  button-confirm:
    backgroundColor: "{colors.brass}"
    textColor: "{colors.lacquer-deep}"
    rounded: "{rounded.sm}"
    height: "52px"
  button-ghost:
    backgroundColor: "{colors.lacquer}"
    textColor: "{colors.ivory-2}"
    rounded: "{rounded.sm}"
    height: "52px"
  chip-preset:
    backgroundColor: "{colors.lacquer}"
    textColor: "{colors.ivory-2}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "40px"
  chip-preset-on:
    backgroundColor: "{colors.brass}"
    textColor: "{colors.lacquer-deep}"
    rounded: "{rounded.sm}"
  chip-source:
    backgroundColor: "{colors.brass}"
    textColor: "{colors.lacquer-deep}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "2px 6px"
  chip-speed:
    backgroundColor: "{colors.lacquer}"
    textColor: "{colors.ivory-2}"
    rounded: "{rounded.pill}"
    padding: "0 10px"
    height: "34px"
  panel:
    backgroundColor: "{colors.lacquer-raised}"
    textColor: "{colors.ivory}"
    rounded: "{rounded.md}"
  input-field:
    backgroundColor: "{colors.lacquer}"
    textColor: "{colors.ivory}"
    typography: "{typography.numeral}"
    rounded: "{rounded.sm}"
    padding: "6px 9px"
    height: "44px"
  topbar:
    backgroundColor: "{colors.lacquer-deep}"
    textColor: "{colors.ivory}"
    height: "56px"
  mini-card:
    backgroundColor: "{colors.ivory}"
    textColor: "{colors.lacquer-deep}"
    rounded: "{rounded.card}"
    padding: "2px 5px"
  inlay-bar:
    backgroundColor: "{colors.lacquer-deep}"
    textColor: "{colors.lacquer-deep}"
    typography: "{typography.label}"
    height: "24px"
---

# Design System: pixel-poker

## Overview

**Creative North Star: "The Card Salon at Night"**

A 1920s Art Deco card room after dark: black-green lacquer walls, one jade table under a warm lamp, ivory type, and a single metal, brushed brass, drawn as hairlines. The table is the room; the coach is a quiet ledger beside it. Every screen (home, table, drills, wrongbook, review, handbook, calculator) sits on the same lacquer ground with the same brass hairline joinery, so the app reads as one place rather than a set of dashboards.

The system replaced a pixel-art identity. It refuses both the pixel toy and the white-card SaaS dashboard: surfaces are dark and flat, divided by 1px brass lines rather than boxed in cards, figures are set large as type rather than drawn as chips, and motion exists only to deal and flip cards.

Density is moderate and decision-first. The table and the action dock own the viewport; coaching is one glance away (right column on desktop, a collapsible sheet on phone).

**Key Characteristics:**
- Lacquer black-green ground on every screen; jade felt appears only on the poker table.
- Ivory text in four steps; brass only as 1px hairlines, joints, selected state and the one confirm action.
- Four fixed action colours: fold slate, call jade, raise vermilion, all-in oxblood.
- Geometric Josefin Sans for numerals and Latin; system CJK sans for Chinese.
- One shared signature component, the brass InlayBar, for every frequency, loss and leak figure.
- 120–200ms deal/flip motion only; none under 极速 or reduced motion.

## Colors

A low-key night palette: three lacquer greens, one felt green, warm ivory, one brass, and four action colours that double as the strategy-frequency palette.

### Primary
- **Brushed Brass** (brass): the only metal. 1px rails and joints (inlay segment joints, action-dock top rule, focus ring), the selected state of every segmented control and preset, the trusted-source chip (L1–L3), the 极速 speed chip, and the single confirm button on a surface (开始今天的训练, 揭晓, pro/action buttons, `big-btn`). Never a gradient, glow or large fill.
- **Brass Soft** (brass-soft): borders of action buttons, amount box, inputs and mini cards; the dashed border of the 近似 tag.
- **Brass Faint** (brass-faint, 34% brass): the default hairline. Panel borders, row dividers, top-bar bottom rule, segmented-control separators.

### Secondary (action and strategy colours)
- **Jade** (jade): call / check action button and frequency segment; positive outcomes (best grade, won result, correct answer, seven-day loss bars).
- **Vermilion** (vermilion): raise / bet action button and frequency segment; leak-report loss segments; mistake / blunder grades and error states (`error` token aliases it).
- **Oxblood** (oxblood): all-in frequency segment; blunder grade chip in the hand review.
- **Slate** (slate): fold frequency segment. The fold *button* fill is the deeper **Slate Deep** (slate-deep) so its near-ivory label holds contrast.

### Tertiary (the table)
- **Felt / Felt Light / Felt Edge** (felt, felt-light, felt-edge): reserved for the poker table. The Pixi renderer draws the oval itself with its own constants (dark felt `0x0d2a20`, a lamp highlight ellipse `0x2a7354` at 26% and a warm `0xb8844f` at 9%, rail `0x071a14`, brass rail hairlines at 95% and 26% alpha).

### Neutral
- **Lacquer Deep** (lacquer-deep): top bars, action dock, inlay track, text on brass and jade fills, `html` background.
- **Lacquer** (lacquer): app/body ground, ghost buttons, preset chips, segmented controls, inputs.
- **Lacquer Raised** (lacquer-raised): coach panel, dialogs, result panels, calc sections, learn cards.
- **Lacquer Hover** (lacquer-hover): hover fill on secondary controls.
- **Ivory / Ivory 2 / 3 / 4** (ivory → ivory-4): primary text, secondary text, captions and units, disabled/dead text.

### Suits
- **Spade** (suit-spade, near-black), **Heart** (suit-heart, red), **Diamond** (suit-diamond, blue), **Club** (suit-club, green): a four-colour deck on ivory card faces. Spades stay near-black on ivory, never ivory-on-ivory.

### Named Rules
**The Felt Is Furniture Rule.** Jade felt colours only the poker table. Screens, panels and cards sit on lacquer.

**The One Metal Rule.** Brass is the only metal and appears as 1px lines, the selected state, and at most one confirm action per surface. No brass gradients, glows or decorative fills.

**The Four Actions Rule.** Fold is slate, call/check is jade, raise/bet is vermilion, all-in is oxblood, on the action buttons and on every frequency segment alike.

**The Single Alarm Rule.** Vermilion means "raise" or "you lost EV here". No other UI element is red.

## Typography

**Display / Numeral Font:** Josefin Sans SemiBold 600 (self-hosted `/fonts/josefin-sans-semibold.woff2`, OFL; fallback Helvetica Neue, Arial)
**Body Font:** system CJK sans (PingFang SC, Hiragino Sans GB, Noto Sans SC, Microsoft YaHei, system-ui)

**Character:** A geometric deco Latin face carries the figures (pot, stacks, bb, percentages, step numbers) and the few Latin headings; Chinese is set in the platform's native sans so it stays crisp and light. `font-synthesis: none` keeps the single 600 weight honest.

### Hierarchy
- **Display** (600, clamp(2.5rem, 7vw, 4rem), 0.98, -0.035em): the home title only (牌室德州, with 德州 in brass).
- **Headline** (600, clamp(1.6rem, 3vw, 2.6rem), 1.0): the home focus card and daily-flow card headings.
- **Title** (600, 1.5rem, 1.1): section headings (漏洞报告, 近 7 天平均亏损) and the HUD verdict (clamp 1.25–1.75rem).
- **Title Small** (600, 1.25rem, 1.2): HUD title, top-bar titles, action-button labels.
- **Body** (400, 1rem, 1.5, -0.01em): default text; HUD explanation runs at 0.875rem/1.5.
- **Label** (0.75rem): source chips, inlay meta, units, button hints.
- **Numeral** (Josefin 600, tabular + lining figures): every `[data-number]`, `.tabular-nums`, amount box, stat cell, pot and stack figure. On the Pixi table: pot 22px (17px phone), stacks 15px, bet amounts 13px, with "bb" set smaller in brass/gold.

### Named Rules
**The Figures Are Type Rule.** Pot, stack, bet and EV figures are set large in tabular Josefin; there are no chip graphics on the table.

**The Two Scripts Rule.** Josefin for numerals and Latin, system CJK for Chinese. Do not set Chinese in Josefin or add a third family.

## Layout

A 4px rhythm (spacing 1–8 = 4–32px), rem type, and three viewport classes driven by `max-width: 639px` (phone), `640–980px` (tablet/foldable) and wider (desktop); content screens also collapse at 760px, the calculator widens to two columns at 900px.

- **Table screen, desktop:** 56px lacquer-deep top bar (menu left, table name + blinds centre, hand no. + speed chip + settings right) → main row with the Pixi table stage (~64%) and the coach panel (`min(36%, 520px)`) → full-width action dock, brass top rule, three action buttons left and presets + slider + amount box right (`1.35fr / 0.65fr`).
- **Phone:** 52px top bar, vertical table (270×480 base), coach as a collapsible 96px sheet that expands to `min(46vh, 420px)`, action dock in thumb reach with presets above the three buttons; buttons 58px tall. Inputs are forced to 1rem to stop iOS zoom.
- **Content screens** (home, daily, review, learn, practice): a single column up to 1120px wide, sections separated by brass-faint rules rather than boxed cards. Explanatory prose is capped at 42–65ch.
- Safe-area insets are respected on the top bar and action dock.

## Elevation & Depth

Mostly flat tonal layering: lacquer-deep for chrome (top bar, dock), lacquer for the ground, lacquer-raised for panels. Depth on the table comes from the lamp: stacked ellipses on the felt (warm highlight, dark vignette) inside a brass double hairline. Soft blurred shadows exist as two tokens but are used sparingly on panels and buttons; home, daily and practice surfaces explicitly drop them.

### Shadow Vocabulary
- **Ambient Small** (`box-shadow: 0 2px 8px rgba(0,0,0,0.28)`): action buttons, coach panel, calc sections, learn cards.
- **Ambient Medium** (`box-shadow: 0 8px 24px rgba(0,0,0,0.38)`): the home focus card and modal-level containers.
- **Focus Ring** (`box-shadow: 0 0 0 2px #080e0c, 0 0 0 4px #c6a66b`): every `:focus-visible`.

### Named Rules
**The Lamp Not The Lift Rule.** Depth comes from tone and the table lamp, not from lifting cards off the page. Shadows are soft and blurred; no offset hard shadows.

## Shapes

Gently squared: 4px on controls, 6px on panels, 8px on the largest containers, 3px on playing-card faces, a pill only for the speed chip. Borders are 1px throughout. The one geometric flourish is the **stepped deco chamfer**: the InlayBar track is clipped with 8px stepped corners (`clip-path` polygon), a brass triangle notch marks the hero's choice. The table rail is an ellipse with a brass inner hairline and a fainter second hairline 5px inside it. On phone the table stage itself becomes an ellipse (`border-radius: 50% / 22%`).

**The Dash Means Doubt Rule.** A dashed brass border means "approximation": the HUD 近似 chip and the InlayBar 近似 tag. Solid lines mean trusted (L1–L3).

## Components

### Buttons
- **Action buttons** (fold / call / raise): 64px tall (52px tablet, 58px phone), 4px radius, brass-soft 1px border, Ambient Small shadow. Label at 1.25rem with a 0.75rem key hint beneath (`F · fold`). Fold slate-deep with near-ivory text, call jade with lacquer-deep text, raise vermilion with ivory text.
- **Confirm button:** brass fill, lacquer-deep text, 1px brass border, 44–56px tall. One per surface.
- **Ghost / secondary:** lacquer fill, brass-faint border, ivory-2 text; hover lifts to lacquer-hover.
- **Home menu rows:** borderless rows with a brass-faint bottom rule; hover tints with 8% brass.
- Reduced motion removes button transitions.

### Chips and segmented controls
- **Preset chips** (1/3 池 … 全下): 40px, brass-faint border, lacquer fill; `.on` is brass fill.
- **Segmented controls** (简明/专业, L1/L2/L3/自动, calc tabs, board count): one brass-faint outline with brass-faint dividers; the active segment is solid brass with lacquer-deep text.
- **Source chip:** solid brass for L1–L3; the 近似 chip is transparent with a dashed brass border and brass text.
- **Speed chip:** pill, brass-faint border; 极速 (`max`) is solid brass.
- **Grade chips** (best / ok / mistake / blunder): small filled tags with a brass-faint border; best is jade, blunder is oxblood.

### Cards / Containers
- **Corner Style:** 6px (8px for the focus card and coach panel on large layouts).
- **Background:** lacquer-raised; inner blocks (HUD verdict, review, familiarity) step back to lacquer.
- **Shadow Strategy:** Ambient Small at most; content screens use rules instead of boxes.
- **Border:** 1px brass-faint; the HUD review block and familiarity prompt use full brass to mark the live item.
- **Internal Padding:** 16px (24–48px for page-level cards).

### Inputs / Fields
- **Style:** lacquer fill, 1px brass-soft border, 4px radius, ivory Josefin figures right-aligned, min 44px tall.
- **Focus:** the global brass focus ring; selected card slots add a 2px brass outline.
- **Error:** 1px vermilion border on a 12% vermilion wash; correct answers use the jade equivalent.

### Navigation
- **Top bar:** lacquer-deep, brass-faint bottom rule, title in Josefin, blinds/hand count in ivory-3 tabular figures, 56px desktop / 52px phone.
- **Learn sidebar:** list items with a brass diamond marker; the active item is boxed in a 1px brass line.

### Playing cards
- **DOM mini cards:** ivory face, lacquer-deep rank, 1px brass-soft border, 3px radius, suit glyph in its suit colour.
- **Pixi cards:** ivory face `0xf4eee0` with a 1px brass stroke, rank top-left in Josefin 700, corner pip plus a large centred pip drawn as vector shapes; backs are dark teal with a brass inner frame and brass diamond.
- **Seat plates:** 106×42 lacquer plate, 4px radius, 1px brass stroke (ivory-3 when folded, at 48% opacity); name 11px, stack 15px tabular with small "bb"; acting seat and winner get an outer gold hairline; position badges are small brass-outlined tags.

### InlayBar (signature component)
The one bar for every strategy mix, EV loss and leak size: HUD frequency, drill summaries, leak report and hand review all render `src/ui/InlayBar.tsx`.
- **Track:** lacquer-deep, 1px brass border, 24px tall, 8px stepped deco chamfer at both ends.
- **Segments:** flex-sized by share, filled with the action colour (default jade), separated by 1px brass joints; the percentage prints inside in 0.75rem Josefin when the share is at least 12%.
- **Hero notch:** a 16×10px brass triangle above the track at the start of the hero's chosen segment; the chosen segment brightens 8%.
- **Meta row:** label left in ivory-3 0.75rem; when the source is not trusted, a dashed-brass **近似** tag on the right.
- **Loss mode:** leak report rows use a vermilion segment against a lacquer-deep remainder, sized on a fixed 1–5 tier ramp (≤0.5, ≤1, ≤2, ≤4, >4 bb lost) so magnitudes compare across rows.

### Motion
One grammar: exponential ease-out (`cubic-bezier(0.23, 1, 0.32, 1)`) at 120 / 160 / 200ms. On the table only the deal and board-card flight animate, 140ms scaled by the speed setting (慢 ×1.4, 正常 ×1, 快 ×0.5, 极速 ×0 = no animation); `prefers-reduced-motion` disables it and all CSS transitions. No flying chips, no idle animation.

## Do's and Don'ts

### Do:
- **Do** set every screen on lacquer (#0e1713) with lacquer-deep chrome and lacquer-raised panels.
- **Do** separate content with 1px brass-faint rules before reaching for a boxed card.
- **Do** colour actions and their frequency segments with the four fixed action colours: fold slate, call jade, raise vermilion, all-in oxblood.
- **Do** render every frequency, EV-loss or leak magnitude with the shared InlayBar, notch on the hero's choice, and pass `trusted={false}` for L4/approximate answers so the dashed 近似 tag appears.
- **Do** set all figures in Josefin Sans 600 with tabular lining numerals, and Chinese in the system CJK stack.
- **Do** keep spades near-black on ivory card faces and the other three suits in their own hues.
- **Do** keep tap targets at least 44px (action buttons 58–64px) and inputs at 1rem on phone.
- **Do** keep motion to 120–200ms deal/flip with exponential ease-out, scaled to zero by 极速 and reduced motion.

### Don't:
- **Don't** use jade felt anywhere but the poker table.
- **Don't** use brass as a gradient, glow or large decorative fill; it is a 1px line, a selected state, or the one confirm button.
- **Don't** use red for anything except raises and EV mistakes.
- **Don't** use dashed lines for decoration; a dash means "approximation".
- **Don't** draw chip stacks or animate chips; amounts are type.
- **Don't** add eyebrow/kicker labels above headings.
- **Don't** use offset hard shadows or 2px ivory frames.
- **Don't** add idle, looping or celebratory animation.
