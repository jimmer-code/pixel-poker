// 概念标签（PLAN 6.3）：每个决策点自动打概念 id 列表，能力模型据此累积熟练度。
// 概念树写在 data/coach/concepts.yaml（id、中文名、所属章节 0–10、父节点）。
// tagDecision 只发树里存在的 id；未加载树时返回原始 id 列表（方便测试）。
import type { Observation, SeatIndex } from "@pp/engine";
import { describeHand, type Card, type HandCategory } from "@pp/evaluator";
import { classifyPreflopSpot } from "@pp/strategy";
import { classifyTexture } from "./texture";
import type { SpotStrategy } from "./types";

/** data/coach/concepts.yaml 里的一个概念节点。 */
export interface ConceptNode {
  /** 概念 id，例如 "preflop.rfi.BTN"、"flop.cbet.dry"。 */
  id: string;
  /** 中文名。 */
  name: string;
  /** 英文名（data/coach/concepts.yaml 的 nameEn 字段）。 */
  nameEn?: string;
  /** 所属章节（PLAN 6.2 课程大纲 0–10）。 */
  chapter: number;
  /** 父概念 id；章节根节点为 null。 */
  parent: string | null;
}

export type ConceptIndex = Map<string, ConceptNode>;

/** ConceptNode[] → 按 id 索引。 */
export function indexConcepts(nodes: readonly ConceptNode[]): ConceptIndex {
  return new Map(nodes.map((n) => [n.id, n]));
}

/** id → 根节点的祖先链（含自身，根在前）；未知 id 返回空数组。 */
export function conceptAncestors(idx: ConceptIndex, id: string): ConceptNode[] {
  const path: ConceptNode[] = [];
  let cur = idx.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parent ? idx.get(cur.parent) : undefined;
  }
  return path;
}

/** 翻前最后一个加注者（cbet 的攻击方认定）。无加注返回 null。 */
function lastPreflopAggressor(obs: Observation): SeatIndex | null {
  let seat: SeatIndex | null = null;
  for (const e of obs.events) {
    if (e.type === "action" && e.street === "preflop" && (e.action.type === "raise" || e.action.type === "bet")) {
      seat = e.seat;
    }
  }
  return seat;
}

function streetBetHappened(obs: Observation, street: string): boolean {
  return obs.events.some(
    (e) => e.type === "action" && e.street === street && (e.action.type === "bet" || e.action.type === "raise"),
  );
}

/** 仍在底池里的座位（参与本手且未弃牌）。 */
function liveSeats(obs: Observation): number[] {
  return obs.seats.filter((s) => s.inHand && !s.folded).map((s) => s.seat);
}

/** hero 的有效筹码：min(hero 剩余筹码, 仍在池中对手的最大剩余筹码)。 */
function effectiveStack(obs: Observation): number {
  const hero = obs.seats.find((s) => s.seat === obs.seat);
  if (!hero) return 0;
  const others = obs.seats.filter((s) => s.inHand && !s.folded && s.seat !== obs.seat);
  const maxVillain = others.reduce((m, s) => Math.max(m, s.stack), 0);
  return Math.min(hero.stack, maxVillain);
}

/** hero 翻后是否有位置（在仍在池中的玩家里行动顺序最靠后）。 */
function heroIsIp(obs: Observation): boolean | null {
  const live = liveSeats(obs);
  if (live.length < 2 || !live.includes(obs.seat)) return null;
  const modulus = Math.max(...live, obs.button) + 1;
  // 翻后顺序从按钮左侧第一家开始顺时针，按钮本身（dist=0）最后行动
  const order = (s: number) => {
    const d = (s - obs.button + modulus) % modulus;
    return d === 0 ? modulus : d;
  };
  const heroOrder = order(obs.seat);
  return live.every((s) => order(s) <= heroOrder);
}

/** hero 是否有四张同花（同花听牌）。 */
function heroHasFlushDraw(obs: Observation): boolean {
  if (!obs.holeCards || obs.board.length < 3) return false;
  const all: Card[] = [...obs.holeCards, ...obs.board];
  const counts = new Map<string, number>();
  for (const c of all) counts.set(c[1]!, (counts.get(c[1]!) ?? 0) + 1);
  // 必须是 hero 至少贡献一张的同花听牌
  for (const hole of obs.holeCards) {
    if ((counts.get(hole[1]!) ?? 0) === 4) return true;
  }
  return false;
}

/** hero 的成牌类别（牌数不足返回 null）。 */
function heroMadeCategory(obs: Observation): HandCategory | null {
  if (!obs.holeCards) return null;
  const cards = [...obs.holeCards, ...obs.board];
  if (cards.length < 5) return null;
  return describeHand(cards).category;
}

/** hero 是否持有坚果同花阻断牌（公共牌 ≥3 同花的那个花色的 A）。 */
function heroHasNutFlushBlocker(obs: Observation): boolean {
  if (!obs.holeCards || obs.board.length < 3) return false;
  const counts = new Map<string, number>();
  for (const c of obs.board) counts.set(c[1]!, (counts.get(c[1]!) ?? 0) + 1);
  for (const [suit, n] of counts) {
    if (n >= 3 && obs.holeCards.some((c) => c === `A${suit}`)) return true;
  }
  return false;
}

/**
 * 给一个决策点打概念标签（PLAN 6.3）。
 * - obs：轮到玩家时的 Observation（或刚行动完的同一节点视图）。
 * - spot：可选的策略视图；L4 来源会打上 "heuristic"，尺度映射近似打 "sizing.mapped"。
 * - concepts：概念树（ConceptIndex 或节点数组）；提供时只输出树里存在的 id。
 * 返回去重后的概念 id 列表。
 */
export function tagDecision(
  obs: Observation,
  spot?: SpotStrategy | null,
  concepts?: ConceptIndex | readonly ConceptNode[],
): string[] {
  const idx: ConceptIndex | undefined =
    concepts === undefined
      ? undefined
      : concepts instanceof Map
        ? concepts
        : indexConcepts(concepts);
  const tags = new Set<string>();
  const add = (id: string) => {
    if (!idx || idx.has(id)) tags.add(id);
  };

  const live = liveSeats(obs);
  const facingBet = (obs.legal?.callAmount ?? 0) > 0;

  if (obs.street === "preflop") {
    add("preflop");
    const ps = classifyPreflopSpot(obs);
    if (ps) {
      switch (ps.kind) {
        case "rfi":
          add("preflop.rfi");
          add(`preflop.rfi.${ps.hero}`);
          break;
        case "vs-rfi":
          add("preflop.vs-rfi");
          if (ps.hero === "BB") add("preflop.bb-defense");
          break;
        case "vs-3bet":
          add("preflop.3bet");
          add("preflop.vs3bet");
          break;
        case "vs-4bet":
          add("preflop.4bet");
          add("preflop.vs4bet");
          break;
        case "vs-5bet":
          add("preflop.vs5bet");
          break;
      }
    }
  } else {
    add(obs.street); // flop / turn / river
    if (obs.board.length >= 3) {
      const tex = classifyTexture(obs.board);
      add(tex.dry ? "texture.dry" : "texture.wet");
      if (tex.paired) add("texture.paired");
      if (tex.suitPattern === "monotone") add("texture.monotone");
    }
    const ip = heroIsIp(obs);
    if (ip === true) add("position.ip");
    if (ip === false) add("position.oop");

    if (live.length >= 3) add("multiway");
    if (obs.pot > 0) {
      const spr = effectiveStack(obs) / obs.pot;
      if (spr < 3) {
        add("spr.low");
        if (live.length >= 3) add("multiway.spr-low");
      }
    }

    // cbet：翻前攻击方在翻牌圈的首个下注
    const aggressor = lastPreflopAggressor(obs);
    if (obs.street === "flop" && aggressor !== null) {
      const flopBet = streetBetHappened(obs, "flop");
      const tex = obs.board.length >= 3 ? classifyTexture(obs.board) : null;
      if (aggressor === obs.seat && !flopBet && (obs.legal?.betRange != null || obs.legal?.canCheck)) {
        add("flop.cbet");
        add(tex?.dry ? "flop.cbet.dry" : "flop.cbet.wet");
      } else if (aggressor !== obs.seat && flopBet) {
        add("flop.vs-cbet");
      }
    }

    if (facingBet) {
      add("odds.pot-odds");
      add("mdf");
    }
    if (heroHasFlushDraw(obs)) {
      add("draw.flush");
      add("odds.outs");
    }
    if (obs.street === "river") {
      const cat = heroMadeCategory(obs);
      if (facingBet && (cat === "high-card" || cat === "pair")) add("river.bluffcatch");
      if (heroHasNutFlushBlocker(obs)) add("river.blocker");
    }
  }

  if (spot?.source === "L4") {
    add("heuristic");
    add("multiway.value-up");
  }
  if (spot?.approximations.some((a) => a.includes("尺度近似") || a.includes("Approximated to"))) {
    add("sizing.mapped");
  }

  return [...tags];
}
