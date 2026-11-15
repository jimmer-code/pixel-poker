---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/calc/App.tsx"]
---

# Surface brief: pixel-poker web app (all screens)

Scope: every screen of apps/web (home, 6-max table + coach HUD, daily/practice, spot drills, wrongbook/leak report, review/replay, learn/handbook, calculator + mental drills, settings, about). Mode: Operate. Build path: code-led. Replaces the retired pixel-art world.

Audience/job: one player training GTO alone, phone and desktop equally, short repeated sessions; make a decision, see the trusted answer, move on. Must not feel like a generic admin dashboard; motion must never slow a decision.

## Direction contract

THESIS: A 1920s card-salon at night: lacquer, jade felt, a single brass line. Refuses both the pixel toy and the white-card SaaS dashboard; the table is a room, the coach is a quiet ledger beside it.

OWN-WORLD: Dark ground of lacquer black-green; jade felt for the table only; ivory text; one metal, brushed brass, used only as 1px hairlines, joints and the active state, never as glow or gradient fill. Action colours: fold slate, call jade, raise vermilion, all-in oxblood. Vermilion is reserved for mistakes and raises; nothing else is red. Geometric deco display face for numerals and Latin labels (tabular figures), system CJK sans for Chinese. Corners 4–8px, stepped deco corners only on the table rail and the inlay bar.

STORY: Jimmy sits down, sees the table and his cards first, acts with one thumb, glances right (or up on phone) to see the solver answer and how far he was off, and leaves each session knowing which leak to drill next.

FIRST VIEWPORT: Table screen, 1440x900. 48px lacquer top bar: menu left, table name + blinds centre, hand no., speed, settings right. Left ~64%: jade oval with a brass rail hairline, six seat plates (name, stack in bb in large tabular numerals, position badge), board cards large at centre, pot in large numerals above. Right ~36%: coach panel: source chip (L1/L2/L3 solid brass, L4 dashed), the inlay mix bar, explanation at 65ch. Bottom full-width action dock: fold / call / raise as large buttons, sizing presets + slider. Phone 390x844: vertical oval in the top ~58%, coach as a collapsible sheet, action dock in thumb reach.

FORM: 1920s Art Deco gaming salon, position 6 of 7 on the grounded list (1 tournament felt room, 2 broadcast overlays, 3 card-printing letterpress, 4 strategy-book range grid, 5 clay-chip edge coding, 6 deco salon, 7 racing form). seed:62a4a90986bf7008. Signature move: the brass INLAY BAR: every strategy mix, EV loss and leak size is drawn as one stepped inlay strip whose segments are joined by brass hairline joints, with a brass notch marking the hero's choice; it is the same component on the HUD, drill result, leak report and review.
Raises: (from emission-line rail) trust is line form, not hue: L1–L3 inlay solid, L4 heuristic dashed and labelled 近似. (from gate board) vermilion is the single alert colour, reserved for 失误/大错. (from star atlas) EV loss uses a fixed magnitude ramp (dot/segment size) across leak report and review. (from metro tiles) pot, stack and bb figures are set large as type; no chip graphics.
Motion: one grammar, 120–200ms exponential ease-out, deal/flip only; no flying chips, no idle animation; honour reduced-motion and the 极速 setting.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
