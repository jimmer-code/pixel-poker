// 浏览器端加载课程数据：YAML 用 Vite 的 ?raw 打进 bundle，再交给
// @pp/coach / @pp/progress 的解析器（不重复实现解析和校验）。
// 用 register* 的同一套 parser，避免运行时 fetch 仓库外的数据文件。
import conceptsYaml from "../../../../data/coach/concepts.yaml?raw";
import masteryYaml from "../../../../data/curriculum/mastery.yaml?raw";
import { coachParsers, indexConcepts, type ConceptNode } from "@pp/coach";
import { curriculumParsers, type EvalContext } from "@pp/progress";
import { tr } from "../i18n";

const nodes: ConceptNode[] = coachParsers.concepts(conceptsYaml);
const config = curriculumParsers.mastery(masteryYaml);
const concepts = indexConcepts(nodes);

/** 概念树（id 索引），顺序与 data/coach/concepts.yaml 一致。 */
export const CONCEPTS = concepts;

/** 全部概念节点（按文件顺序）。 */
export const CONCEPT_NODES: readonly ConceptNode[] = nodes;

/** 能力模型参数（data/curriculum/mastery.yaml）。 */
export const MASTERY_CONFIG = config;

/** 构造求值上下文；now 显式传入，保证熟练度计算可复现。 */
export function makeContext(now = Date.now()): EvalContext {
  return { concepts, config, now };
}

const CONCEPT_NAME_EN: Record<string, string> = {
  basics: "Rules & hand strength",
  "basics.hand-strength": "Hand strength",
  "basics.position": "Position",
  "position.ip": "In position (IP)",
  "position.oop": "Out of position (OOP)",
  preflop: "Preflop strategy",
  "preflop.position": "Positional value",
  "preflop.rfi": "Open-raising (RFI)",
  "preflop.rfi.UTG": "UTG RFI range",
  "preflop.rfi.HJ": "HJ RFI range",
  "preflop.rfi.CO": "CO RFI range",
  "preflop.rfi.BTN": "BTN RFI range",
  "preflop.rfi.SB": "SB RFI range",
  odds: "Odds & draws",
  "odds.outs": "Counting outs",
  "odds.rule-24": "Rule of 2 and 4",
  "odds.pot-odds": "Pot odds",
  "odds.implied": "Implied odds",
  draw: "Draws",
  "draw.flush": "Flush draw",
  "preflop.vs-rfi": "Facing an open-raise",
  "preflop.bb-defense": "Big blind defense",
  "preflop.3bet": "3-bet / 4-bet",
  "preflop.vs3bet": "Facing a 3-bet",
  "preflop.4bet": "4-bet",
  "preflop.vs4bet": "Facing a 4-bet",
  "preflop.vs5bet": "Facing a 5-bet",
  range: "Ranges & equity",
  "range.equity": "Equity",
  "range.vs-range": "Range vs range",
  "range.realization": "Equity realization",
  "range.advantage": "Range advantage",
  "range.nut-advantage": "Nut advantage",
  flop: "Flop play",
  texture: "Board texture",
  "texture.dry": "Dry boards",
  "texture.wet": "Wet boards",
  "texture.paired": "Paired boards",
  "texture.monotone": "Monotone boards",
  cbet: "Continuation bet (c-bet)",
  "flop.cbet": "Flop c-bet",
  "flop.cbet.dry": "Dry-board c-bet",
  "flop.cbet.wet": "Wet-board c-bet",
  "flop.vs-cbet": "Facing a c-bet",
  mdf: "Minimum defense frequency (MDF)",
  sizing: "Bet sizing",
  "sizing.polarized": "Polarized vs linear ranges",
  "sizing.mapped": "Size mapping (abstraction)",
  turn: "Turn play",
  river: "River play",
  "river.bluffcatch": "River bluff-catching",
  "river.blocker": "Blockers",
  "river.value-bluff-ratio": "Value-to-bluff ratio",
  "check-raise": "Check-raise",
  multiway: "Multiway pots",
  "multiway.value-up": "Multiway value threshold",
  "multiway.spr-low": "Multiway low SPR",
  spr: "SPR (stack-to-pot ratio)",
  "spr.low": "Low SPR",
  heuristic: "Heuristic advice (L4)",
  exploit: "Exploitative play",
  "exploit.player-type": "Player archetypes",
  "exploit.deviation": "Deviating from GTO",
  exam: "Graduation exam",
  "ev-loss": "EV loss",
};

/** 概念 id → 本地化名称。 */
export function conceptName(id: string): string {
  const zh = concepts.get(id)?.name ?? id;
  const en = CONCEPT_NAME_EN[id];
  return en ? tr(en, zh) : zh;
}

/** 一组概念 id（去重）→ 本地化名称列表。 */
export function conceptNames(ids: readonly string[]): string[] {
  return [...new Set(ids)].map(conceptName);
}
