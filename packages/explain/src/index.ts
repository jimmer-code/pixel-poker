// @pp/explain：Advice → 讲解视图（PLAN 6.5）。纯函数包。
// 2026-11-14 共享约定：下面两个函数的签名固定（T-28 实现，T-29/T-30 调用）。
// 所有面向用户的句子都在 data/coach/explain.zh.yaml（{n:id}/{s:name}/{t:概念|名} 占位），
// 口诀在 data/coach/mantras.yaml；数字一律由 @pp/strategy 公式 / @pp/evaluator 计算，
// 每个都以 NumberRef 登记（公式 + 代入 + 来源），代码不内嵌文案、不手搓数字。
//
// ── 前端接入（T-29/T-30 必读）────────────────────────────────────────────
// explain()/explainDecision() 是同步函数，讲解数据必须先就位：
//   - Node：什么都不用做（getExplainData() 同步读 data/coach/*.yaml 兜底）。
//   - 浏览器：调用前先 `await loadExplainData()` 一次性预载，
//     或 `registerExplainData(kind, yamlText)` 注册全部 5 个 kind
//     （"grading" | "reasons" | "concepts" | "mantras" | "templates"），
//     否则同步函数会因数据未就位抛错（错误信息里带缺的 kind 名）。
// loadExplainData() 的取数地址：
//   new URL("../../../data/coach/<file>.yaml", import.meta.url)
//   即相对本模块 URL 回退到仓库根的 data/coach/。开发期若 dev server 以仓库根
//   为静态根，它 fetch 的是 "/data/coach/<file>.yaml"。生产/打包环境没有
//   对应的静态路径时，改用 registerExplainData + vite `?raw` 导入，例如：
//     import tpl from "../../../../data/coach/explain.zh.yaml?raw";
//     registerExplainData("templates", tpl);
//   或把 data/coach/*.yaml 拷进应用 public/ 目录后 fetch 注册。
import type { Advice } from "@pp/advisor";
import { tr } from "@pp/i18n";
import {
  actionLabel,
  grade,
  hasEv,
  limpedPreflopInfo,
  matchPlayerAction,
  type ActionStat,
  type GradingConfig,
  type PlayerAction,
  type StrategyActionView,
} from "@pp/coach";
import type { Action, Observation, SeatIndex } from "@pp/engine";
import {
  describeHand,
  equityVsRanges,
  handClassOf,
  rankIndex,
  seededRng,
  type Card,
  type HandClass,
  type Rng,
  type WeightedCombo,
} from "@pp/evaluator";
import {
  classifyPreflopSpot,
  getPreflopTable,
  mdf as mdfOf,
  outsEquityOne,
  outsEquityTwo,
  preflopFrequencies,
  ruleOf24,
  spr as sprOf,
} from "@pp/strategy";
import { getExplainData, type ExplainData, type MantraWhen } from "./data";
import { NumberBag, renderSegs, segsToText, type RenderCtx } from "./display";
import { bePhrase, madeHandText } from "./handtext";
import { CATEGORY_RANK, enumerateOuts, flushDrawSuit, outsIgnoringFlushDraw } from "./outs";
import { compareRanges, hasFlushDraw, hasStraightDraw } from "./rangetiers";
import type {
  ChainStep,
  DecisionReview,
  ExplainMode,
  Explanation,
  Ledger,
  NumberRef,
  TextSeg,
} from "./types";

export * from "./types";
export {
  getExplainData,
  loadExplainData,
  parseExplainYaml,
  parseMantrasYaml,
  registerExplainData,
  type ExplainData,
  type ExplainDataKind,
  type Mantra,
  type MantraWhen,
} from "./data";
export { formatDecisionLoss, segsToText } from "./display";
export { enumerateOuts, outsIgnoringFlushDraw } from "./outs";
export { boardTier, compareRanges, tierShares } from "./rangetiers";

export interface ExplainOptions {
  mode?: ExplainMode;
  /** 已经讲明白过的概念 id（PLAN 6.5.4：首次讲明白之后才点名术语）。 */
  knownConcepts?: ReadonlySet<string>;
  /** 抽样用随机源；缺省按 obs.handId 派生的确定性种子（禁止 Math.random）。 */
  rng?: Rng;
  /** 评级阈值；缺省读 data/coach/grading.yaml。 */
  grading?: GradingConfig;
  /** 当前局面的大盲；提供后，讲解里的筹码数字显示为 bb。 */
  bigBlind?: number;
}

// ---------------------------------------------------------------------------
// 公共小工具
// ---------------------------------------------------------------------------

/** 仍在池中的对手座位。 */
function oppSeats(obs: Observation): SeatIndex[] {
  return obs.seats
    .filter((s) => s.seat !== obs.seat && s.inHand && !s.folded)
    .map((s) => s.seat);
}

/** hero 底牌确定性随机源（flop/preflop 胜率抽样的默认种子，禁用 Math.random）。 */
function defaultRng(obs: Observation): Rng {
  let seed = (obs.handId * 2654435761) >>> 0;
  for (const c of obs.board) seed = (seed ^ (rankIndex(c) * 4 + "cdhs".indexOf(c[1]!))) >>> 0;
  return seededRng(seed);
}

/** spot.actions 里频率最高的动作。 */
function topAction(spot: Advice["spot"]): ActionStat | null {
  let best: ActionStat | null = null;
  for (const a of spot.actions) if (!best || a.freq > best.freq) best = a;
  return best;
}

/**
 * 句子里念出来的动作名：bet 带上「底池」（"下注 75% 底池"，不念成"下注 75%"），
 * raise 的标签本来就带「（150% 底池）」，fold/check/call/allin/定数额不变。
 * freqBar 的紧凑图例仍用原始 actionLabel。
 */
function talkLabel(a: StrategyActionView): string {
  return bbLabel(actionLabel(a))
    .replace(/^下注 (\d+(?:\.\d+)?)%$/, "下注 $1% 底池")
    .replace(/^Bet (\d+(?:\.\d+)?)%$/, "Bet $1% pot");
}

/**
 * 当前这次 explain()/explainDecision() 的大盲（筹码）。两个入口都是同步函数，
 * 进入时设置，用来把「加注到 250」这类定数额念成「加注到 2.5bb」（和牌桌同一口径）。
 */
let labelBigBlind = 0;

function bbLabel(label: string): string {
  if (labelBigBlind <= 0) return label;
  return label.replace(
    /(到|to) (\d+)$/,
    (_m, prep: string, n: string) => `${prep} ${Math.round((Number(n) / labelBigBlind) * 10) / 10}bb`,
  );
}

/**
 * 把 advisor 的技术近似说明翻成白话：simple 模式下把每条映射到一句普通人
 * 能懂的短语并去重；pro 模式原样拼接（保留映射/权重等细节供排查）。
 */
const APPROX_PLAIN: readonly [RegExp, string, string][] = [
  [/近似翻牌/, "approximate flop solve used", "翻牌面用了近似解"],
  [/不在解库范围/, "hand is outside the solver range", "这手牌不在求解范围里"],
  [/翻前/, "preflop spot not in charts", "这个翻前局面表里没有"],
  [/解库树未覆盖|未覆盖/, "decision point not in the solve library", "这个决策点不在解库里"],
  [/多人底池/, "no exact solve for multiway pots", "多人底池没有精确解"],
  [/溜入底池启发式表/, "limped-pot heuristic table approximation", "溜入底池用启发式表近似"],
  [/溜入|limp/i, "limping is off the GTO mainline", "溜入不在 GTO 主线里"],
  [/不在表内/, "action not in chart, approximated", "这个动作不在表里，按近似处理"],
  [/尺度近似/, "bet sizing approximated", "下注尺度做了近似"],
  [/展开深度|停止收窄/, "line exceeded solver depth", "行动线超出了求解深度"],
  [/偏离/, "line deviated from GTO mainline", "行动线偏离了 GTO 主线"],
  [/未完全收敛|可剥削度/, "solve not fully converged, limited accuracy", "求解没有完全收敛，精度有限"],
];

function approxText(approximations: readonly string[], mode: ExplainMode): string {
  const sep = tr("; ", "；");
  const fallback = tr("uncovered spot", "未覆盖局面");
  if (mode === "pro") return approximations.join(sep) || fallback;
  const phrases = new Set<string>();
  for (const a of approximations) {
    for (const [re, en, zh] of APPROX_PLAIN) {
      if (re.test(a)) {
        phrases.add(tr(en, zh));
        break;
      }
    }
  }
  return [...phrases].join(sep) || fallback;
}

/** 本街对手最后一个下注类事件（判断「下注」还是「加注到」）。 */
function villainWagerKind(obs: Observation): "bet" | "raise" {
  let kind: "bet" | "raise" = "bet";
  for (const e of obs.events) {
    if (e.type === "action" && e.street === obs.street && e.seat !== obs.seat) {
      if (e.action.type === "bet") kind = "bet";
      else if (e.action.type === "raise") kind = "raise";
    }
  }
  return kind;
}

// ---------------------------------------------------------------------------
// 上下文（模板渲染 + 数字登记）
// ---------------------------------------------------------------------------

interface Ctx {
  data: ExplainData;
  nums: NumberBag;
  known: Set<string>;
  render: (key: string, params?: Record<string, string>) => TextSeg[];
  phrase: (group: string, key: string) => string;
  step: (id: string, key: string, params?: Record<string, string>, extra?: Partial<ChainStep>) => ChainStep;
}

function makeCtx(data: ExplainData, opts: ExplainOptions): Ctx {
  const nums = new NumberBag(opts.bigBlind);
  const known = new Set(opts.knownConcepts ?? []);
  const rctx = (params: Record<string, string>): RenderCtx => ({
    numbers: nums.map,
    params,
    conceptIds: data.conceptIds,
    known,
  });
  const render = (key: string, params: Record<string, string> = {}) => {
    const tpl = data.templates.templates[key];
    if (tpl === undefined) throw new Error(`explain: 缺模板 ${key}`);
    return renderSegs(tpl, rctx(params));
  };
  const phrase = (group: string, key: string) => data.templates.phrases[group]?.[key] ?? key;
  const step = (
    id: string,
    key: string,
    params: Record<string, string> = {},
    extra: Partial<ChainStep> = {},
  ): ChainStep => ({ id, text: render(key, params), ...extra });
  return { data, nums, known, render, phrase, step };
}

/** 口诀命中判定：when 里给定的字段全部满足才命中。 */
interface MantraCtx {
  facing: "bet" | "none";
  street: string;
  layer: string;
  outs: number;
  equityBeatsOdds?: boolean;
  raisePresent: boolean;
  betPresent: boolean;
  rangeAdvantage?: boolean;
  nutAdvantage?: boolean;
  heroEquity?: number;
  multiway: boolean;
  spr?: number;
  topAction: string;
  mixed: boolean;
}

function mantraHit(w: MantraWhen, c: MantraCtx): boolean {
  if (w.facing !== undefined && w.facing !== c.facing) return false;
  if (w.street !== undefined && w.street !== c.street) return false;
  if (w.layer !== undefined && w.layer !== c.layer) return false;
  if (w.minOuts !== undefined && c.outs < w.minOuts) return false;
  if (w.equityBeatsOdds !== undefined && c.equityBeatsOdds !== w.equityBeatsOdds) return false;
  if (w.raisePresent === true && !c.raisePresent) return false;
  if (w.betPresent === true && !c.betPresent) return false;
  if (w.rangeAdvantage === true && c.rangeAdvantage !== true) return false;
  if (w.nutAdvantage === true && c.nutAdvantage !== true) return false;
  if (w.heroEquityBelow !== undefined && !(c.heroEquity !== undefined && c.heroEquity < w.heroEquityBelow)) return false;
  if (w.multiway === true && !c.multiway) return false;
  if (w.sprBelow !== undefined && !(c.spr !== undefined && c.spr < w.sprBelow)) return false;
  if (w.topAction !== undefined && w.topAction !== c.topAction) return false;
  if (w.topActionNot !== undefined && w.topActionNot === c.topAction) return false;
  if (w.mixed === true && !c.mixed) return false;
  return true;
}

function pickMantra(data: ExplainData, c: MantraCtx): { id: string; text: string } | undefined {
  for (const m of data.mantras) if (mantraHit(m.when, c)) return { id: m.id, text: m.text };
  return undefined;
}

// ---------------------------------------------------------------------------
// 子件
// ---------------------------------------------------------------------------

function freqBarOf(spot: Advice["spot"]): Explanation["freqBar"] {
  const bb = Math.max(1, spot.bigBlind);
  return spot.actions.map((s) => ({
    action: s.action,
    kind: s.action.kind,
    // 图例里的定数额（「加注到 450」）换成 bb，和牌桌/按钮同一口径
    label: actionLabel(s.action).replace(
      /(到|to) (\d+)$/,
      (_m, prep: string, n: string) => `${prep} ${Math.round((Number(n) / bb) * 10) / 10}bb`,
    ),
    freq: s.freq,
    ev: s.ev,
    evBb: s.ev === null ? null : s.ev / bb,
  }));
}

/** 结算式 headline：top + 偶尔第二 + （可弃牌但频率≈0）「别弃牌」。 */
function buildHeadline(
  ctx: Ctx,
  spot: Advice["spot"],
  opts: { facingBet: boolean },
): string {
  const sorted = [...spot.actions].sort((a, b) => b.freq - a.freq);
  const top = sorted[0];
  if (!top) return "";
  const rest = sorted.slice(1).filter((s) => s.freq >= 0.03);
  const noFold =
    opts.facingBet &&
    sorted.some((s) => s.action.kind === "fold" && s.freq < 0.01);
  const label = (s: ActionStat) => talkLabel(s.action);
  const occ = ctx.phrase("aux", "occasionally");
  let segs: TextSeg[];
  if (rest.length > 0 && top.freq < 0.6 && rest[0]!.freq >= 0.3) {
    segs = ctx.render("hl.even", { top: label(top), second: label(rest[0]!) });
  } else if (rest.length > 0) {
    segs = ctx.render("hl.topSecond", {
      top: label(top),
      second: rest
        .map((s) => tr(`${occ.trim()} ${label(s)}`, `${occ}${label(s)}`))
        .join(tr(", ", "、")),
    });
  } else {
    segs = ctx.render("hl.topOnly", { top: label(top) });
  }
  let text = segsToText(segs, ctx.nums.map);
  if (noFold) {
    const tail = segsToText(ctx.render("hl.noFoldTail"), ctx.nums.map);
    text = text.replace(/([。.])$/, `${tail}$1`);
  }
  return text;
}

/** hero 对全部对手范围的胜率（无对手范围返回 null；turn/river 走精确枚举）。 */
function heroEquity(
  hole: readonly [Card, Card],
  board: readonly Card[],
  oppRanges: readonly (readonly WeightedCombo[])[],
  rng: Rng,
): { equity: number; exact: boolean } | null {
  const ranges = oppRanges.filter((r) => r.length > 0);
  if (ranges.length === 0) return null;
  const res = equityVsRanges(hole, ranges, board, { rng });
  return { equity: res.equity[0] ?? 0, exact: res.exact };
}

/** 账本（PLAN 6.5.4 B）：「跟注 10 次」的钱数推演。 */
function buildLedger(equity: number, winAmount: number, loseAmount: number, scope: string): Ledger {
  const trials = 10;
  const wins = trials * equity;
  const losses = trials - wins;
  const plus = wins * winAmount;
  const minus = losses * loseAmount;
  return {
    trials,
    wins,
    losses,
    winAmount,
    loseAmount,
    plus,
    minus,
    net: plus - minus,
    perTrial: (plus - minus) / trials,
    scope,
  };
}

/** outs 分组的概要文本：「9 张方块 → 同花、6 张 J、7 → 顺子」。 */
function outsSummary(ctx: Ctx, groups: readonly { key: string; cards: string[] }[]): string {
  const parts: string[] = [];
  for (const g of groups) {
    const catLabel = ctx.phrase("category", g.key);
    if (g.key === "flush" || g.key === "straight-flush") {
      // 同花组：outs 同花色，报花色名
      const suit = g.cards[0]?.[1] ?? "s";
      const suitName = ctx.phrase("suit", suit);
      parts.push(
        tr(
          `${g.cards.length} ${suitName} → ${catLabel}`,
          `${g.cards.length} 张${suitName} → ${catLabel}`,
        ),
      );
    } else {
      const ranks = [...new Set(g.cards.map((c) => c[0]!))].join(tr(", ", "、"));
      parts.push(
        tr(
          `${g.cards.length} (${ranks}) → ${catLabel}`,
          `${g.cards.length} 张 ${ranks} → ${catLabel}`,
        ),
      );
    }
  }
  return parts.join(tr(", ", "，"));
}

// ---------------------------------------------------------------------------
// explain()
// ---------------------------------------------------------------------------

/** 实时 HUD 讲解。obs 必须是 hero 视角且轮到 hero（与 advisor.advise 的入参同一个）。 */
export function explain(advice: Advice, obs: Observation, opts: ExplainOptions = {}): Explanation {
  const data = getExplainData();
  const grading = opts.grading ?? data.grading;
  const spot = advice.spot;
  const mode = opts.mode ?? "simple";
  const pro = mode === "pro";
  labelBigBlind = opts.bigBlind ?? obs.bigBlind;
  const ctx = makeCtx(data, { ...opts, bigBlind: opts.bigBlind ?? obs.bigBlind });
  const hole = obs.holeCards;
  const rng = opts.rng ?? defaultRng(obs);
  const opponents = oppSeats(obs);
  const oppRanges = opponents.map((s) => advice.ranges[s] ?? []);
  const multiway = opponents.length >= 2;
  const mixed = spot.actions.filter((s) => s.freq >= grading.mixedMinFreq).length >= 2;
  const facing = (obs.legal?.callAmount ?? 0) > 0;
  const top = topAction(spot);

  const chain: ChainStep[] = [];
  let headline = "";
  let reason = "";
  let counterfactual: TextSeg[] | undefined;

  // 口诀上下文（逐局面补字段）
  const mc: MantraCtx = {
    // facing:bet 是翻后语义；翻前 callAmount 只是大盲/开池尺度，不算「面对下注」
    facing: obs.street === "preflop" ? "none" : facing ? "bet" : "none",
    street: obs.street,
    layer: advice.layer,
    outs: 0,
    raisePresent: spot.actions.some(
      (s) => (s.action.kind === "raise" || s.action.kind === "allin") && s.freq >= grading.mixedMinFreq,
    ),
    betPresent: spot.actions.some(
      (s) =>
        (s.action.kind === "bet" || s.action.kind === "raise" || s.action.kind === "allin") &&
        s.freq >= grading.mixedMinFreq,
    ),
    multiway,
    topAction: top?.action.kind ?? "fold",
    mixed,
  };
  {
    // SPR：有效筹码（各在局玩家剩余筹码最小者）/ 底池
    const stacks = obs.seats
      .filter((s) => s.inHand && !s.folded)
      .map((s) => s.stack + s.committedThisStreet);
    if (stacks.length > 0 && obs.pot > 0) mc.spr = sprOf(Math.min(...stacks), obs.pot);
  }

  const heroRange = advice.ranges[obs.seat] ?? [];

  const isFallback = advice.fallback === true || spot.fallback === true;
  if (isFallback) {
    const ruleText =
      advice.ruleOfThumb ??
      tr(
        "This spot isn't in the solver library — rule of thumb: fold most weak hands facing a raise, call playable hands in position, and raise mostly strong value hands.",
        "这个局面不在解库里——经验参考：面对加注时多数弱牌弃牌，有位置时跟注可打的牌，加注以强价值牌为主。",
      );
    const explanation: Explanation = {
      headline: ruleText,
      reason: tr(
        "No solver percentages, grade, or EV are shown for this spot.",
        "这个局面不显示求解百分比、评级或 EV。",
      ),
      freqBar: [],
      mixed: false,
      chain: [{ id: "l4.fallback", text: [{ t: "text", text: ruleText }] }],
      numbers: ctx.nums.map,
      source: advice.layer,
      approx: true,
      approximations: advice.approximations,
      fallback: true,
      ruleOfThumb: ruleText,
    };
    return explanation;
  }

  if (advice.layer === "L4") {
    // —— L4 启发式：结论照给，说明是启发式近似，不给求解器数字 ——
    const why = approxText(advice.approximations, mode);
    headline = buildHeadline(ctx, spot, { facingBet: facing });
    chain.push(ctx.step("l4.note", "l4.note", { why }));
    // 溜入底池（T-43）：教练侧命中 limped 表时，用专门模板讲「为什么隔离 / 跟着溜入 /
    // 弃牌 / 大盲过牌」；数字（溜入人数）与位置都来自引擎，仍标「启发式」。
    const limp =
      obs.street === "preflop" && advice.approximations.some((a) => a.includes("溜入底池启发式表") || a.includes("Limped pot heuristic chart"))
        ? limpedPreflopInfo(obs)
        : null;
    const limpKind = top?.action.kind;
    const limpWhy =
      limpKind === "raise" || limpKind === "allin"
        ? "iso"
        : limpKind === "call"
          ? "call"
          : limpKind === "fold"
            ? "fold"
            : limpKind === "check"
              ? "check"
              : null;
    if (limp && limp.heroPos && limpWhy) {
      const pos = ctx.phrase("position", limp.heroPos);
      ctx.nums.add(
        "limpers",
        "count",
        limp.limpers,
        tr("Observation (public events)", "Observation（公开事件）"),
        tr("Non-blind seats that limped (called) before hero", "hero 之前平跟（call）的非盲注座位数"),
        tr(`${limp.limpers}`, `${limp.limpers} 个`),
      );
      const params = { pos, why: ctx.phrase("limpWhy", limpWhy) };
      reason = segsToText(ctx.render("r.l4.limp", params), ctx.nums.map, mode);
      chain.push(ctx.step("l4.limp", "r.l4.limp", params));
    } else {
      reason = segsToText(ctx.render("r.l4.approx", { why }), ctx.nums.map, mode);
    }
    if (top) chain.push(ctx.step("l4.freq", "l4.freq", { top: talkLabel(top.action) }));
  } else if (obs.street === "preflop") {
    // —— 翻前 L1：位置 + 表频率，不编 EV ——
    const ps = classifyPreflopSpot(obs);
    const table = ps ? getPreflopTable(ps) : null;
    const posName = ps && "hero" in ps ? ps.hero : "?";
    const tableTitle = table ? `${table.source.title} ${table.id}` : tr("Preflop chart", "翻前范围表");
    headline = buildHeadline(ctx, spot, { facingBet: facing });
    const sorted = [...spot.actions].sort((a, b) => b.freq - a.freq);
    const t1 = sorted[0];
    const t2 = sorted[1];
    const src = table ? tr(`Preflop chart ${table.id}`, `翻前表 ${table.id}`) : tr("Preflop chart", "翻前表");
    if (t1) {
      ctx.nums.add("freqTop", "prob", t1.freq, src, tr("Action frequency for this hand class in chart", "表里该类别的动作频率"), `${(t1.freq * 100).toFixed(1)}%`);
      if (t2 && t2.freq >= 0.01) {
        ctx.nums.add("freqSecond", "prob", t2.freq, src, tr("Action frequency for this hand class in chart", "表里该类别的动作频率"), `${(t2.freq * 100).toFixed(1)}%`);
        // 两个频率放在一起比较：同一分母
        ctx.nums.pairProb(["freqTop", "freqSecond"]);
      }
      reason = segsToText(
        ctx.render("r.pf.table", { pos: posName, topLabel: talkLabel(t1.action) }),
        ctx.nums.map,
        mode,
      );
    }
    if (ps) {
      chain.push(
        ctx.step("pf.pos", "pf.pos", {
          pos: posName,
          situation: ctx.phrase("situation", ps.kind),
        }),
      );
    }
    if (t1) {
      const key = t2 && t2.freq >= 0.01 ? "pf.table.mixed" : "pf.table.pure";
      chain.push(
        ctx.step("pf.table", key, {
          tableTitle,
          topLabel: talkLabel(t1.action),
          secondLabel: t2 ? talkLabel(t2.action) : "",
        }),
      );
    }
    chain.push(ctx.step("pf.note", "pf.note"));
    // 反事实：同点数异花色的类别在表里是不是另一番打法
    if (ps && hole && table) {
      const hc = handClassOf(hole[0], hole[1]) as HandClass;
      if (hc.length === 3) {
        const other = `${hc[0]}${hc[1]}${hc[2] === "s" ? "o" : "s"}` as HandClass;
        const of = preflopFrequencies(ps, other);
        const topOf = (Object.entries(of) as [string, number][]).sort((a, b) => b[1] - a[1])[0];
        const heroTopKind = t1?.action.kind;
        if (topOf && topOf[1] > 0 && topOf[0] !== heroTopKind) {
          const otherAct = actionLabel({ kind: topOf[0] as StrategyActionView["kind"] });
          counterfactual = ctx.render("pf.variant", {
            rankText: hc.slice(0, 2),
            otherClass: other,
            otherDesc: tr(`pure ${otherAct.toLowerCase()}`, `纯${otherAct}`),
          });
        }
      }
    }
  } else if (facing && hole) {
    // —— 面对下注：底池赔率 → outs/胜率 → 判定 →（加注）弃牌收益 ——
    const villainCommitted = Math.max(
      0,
      ...opponents.map((s) => obs.seats[s]?.committedThisStreet ?? 0),
    );
    const p = Math.max(0, obs.pot - villainCommitted);
    const b = obs.legal!.callAmount;
    const potTotal = obs.pot + b;
    const need = b / potTotal;
    const heroCommitted = obs.seats[obs.seat]?.committedThisStreet ?? 0;
    const wager = heroCommitted > 0 || villainWagerKind(obs) === "raise" ? tr("raises to", "加注到") : tr("bets", "下注");
    const src = `Observation + @pp/strategy`;

    ctx.nums.add("pot", "chips", p, "Observation", tr("Pot at start of this street", "本街开始时的底池"), `${p}`);
    ctx.nums.add("bet", "chips", villainCommitted, "Observation", tr("Villain bet/raise this street", "对手本街下注/加注额"), `${villainCommitted}`);
    ctx.nums.add("call", "chips", b, "Observation", tr("Chips needed to call", "你跟注要补的筹码"), `${b}`);
    ctx.nums.add("potTotal", "chips", potTotal, src, "p + 2b", `${p} + 2×${b} = ${potTotal}`);
    ctx.nums.add(
      "need",
      "prob",
      need,
      "@pp/strategy potOdds",
      "b / (p + 2b)",
      `${b} / (${p} + 2×${b}) = ${(need * 100).toFixed(1)}%`,
    );
    ctx.nums.add(
      "mdf",
      "prob",
      mdfOf(p, villainCommitted > 0 ? villainCommitted : b),
      "@pp/strategy mdf",
      "p / (p + b)",
      `${p} / (${p} + ${villainCommitted > 0 ? villainCommitted : b}) = ${(mdfOf(p, villainCommitted > 0 ? villainCommitted : b) * 100).toFixed(1)}%`,
    );

    chain.push(ctx.step("fb.pot", "fb.pot", { betVerb: wager }));
    chain.push(ctx.step("fb.call", "fb.call"));
    chain.push(ctx.step("fb.odds", "fb.odds"));
    // mdf 不进 chain（讲范围防守不是这手牌）：NumberRef 留在 numbers 里供专业视图/术语弹窗

    // 胜率口径：outs 给出成牌率（只算「能追到什么」）；
    // 判定用对对手范围的胜率（含现有牌力的摊牌赢面），没有范围数据时才退回成牌率。
    const outs = enumerateOuts(hole, obs.board);
    mc.outs = outs.total;
    let outsEq: number | null = null;
    if (outs.total > 0) {
      outsEq =
        obs.board.length === 3
          ? outsEquityTwo(outs.total, outs.unseen)
          : outsEquityOne(outs.total, outs.unseen);
      const eq = outsEq;
      const unseen = outs.unseen;
      ctx.nums.add("outs", "count", outs.total, tr("@pp/evaluator hand evaluation", "@pp/evaluator 牌力枚举"), tr("Straight or better counts as made hand", "顺子及以上才算成牌"), tr(`${outs.total} outs`, `${outs.total} 张`));
      ctx.nums.add("unseen", "count", unseen, "Observation", tr("52 − hole cards − board cards", "52 − 底牌 − 公共牌"), `52 − 2 − ${obs.board.length} = ${unseen}`);
      ctx.nums.add(
        "outsEq",
        "prob",
        eq,
        obs.board.length === 3 ? "@pp/strategy outsEquityTwo" : "@pp/strategy outsEquityOne",
        obs.board.length === 3 ? "1 − C(unseen−outs,2) / C(unseen,2)" : "outs / unseen",
        obs.board.length === 3
          ? `1 − C(${unseen}−${outs.total},2) / C(${unseen},2) = ${(eq * 100).toFixed(1)}%`
          : `${outs.total} / ${unseen} = ${(eq * 100).toFixed(1)}%`,
      );
      const per = obs.board.length === 3 ? 4 : 2;
      ctx.nums.add(
        "rule24",
        "prob",
        ruleOf24(outs.total, per as 2 | 4),
        "@pp/strategy ruleOf24",
        `outs × ${per}`,
        `${outs.total} × ${per} = ${(ruleOf24(outs.total, per as 2 | 4) * 100).toFixed(0)}%`,
      );
      // 脏 outs 并进这一步：句子里带过 + detail 分组里单列（PLAN 6.5.4 的 6 步链）
      const dirtyNote = outs.dirty.length > 0;
      if (dirtyNote) {
        ctx.nums.add("dirtyCount", "count", outs.dirty.length, tr("@pp/evaluator hand evaluation", "@pp/evaluator 牌力枚举"), tr("Outs that pair the board", "会让牌面成对的 outs"), tr(`${outs.dirty.length} outs`, `${outs.dirty.length} 张`));
      }
      chain.push(
        ctx.step(
          "fb.outs",
          dirtyNote ? "fb.outsDirty" : "fb.outs",
          {
            outsSummary: outsSummary(ctx, outs.groups),
            dirtyCards: outs.dirty.join(tr(", ", "、")),
          },
          { detail: { kind: "outs", groups: outs.groups, unseen } },
        ),
      );
    }
    // 对对手范围的胜率（L2/L3 有范围数据才算）：有成牌也要讲——outs 只算
    // 「能追到什么」，范围胜率才涵盖已经领先的摊牌赢面（如三条 + 葫芦 outs）。
    let eqRange: number | null = null;
    const eqRes = heroEquity(hole, obs.board, oppRanges, rng);
    if (eqRes) {
      eqRange = eqRes.equity;
      mc.heroEquity = eqRange;
      ctx.nums.add(
        "eqRange",
        "prob",
        eqRange,
        eqRes.exact
          ? tr("@pp/evaluator equityVsRanges (exact)", "@pp/evaluator equityVsRanges（精确枚举）")
          : tr("@pp/evaluator equityVsRanges (Monte Carlo)", "@pp/evaluator equityVsRanges（蒙特卡洛）"),
        tr("hero vs villain weighted range", "hero vs 对手加权范围"),
        `${(eqRange * 100).toFixed(1)}%`,
      );
      chain.push(ctx.step("fb.equity", "fb.equity"));
    }

    const eqForVerdict = eqRange ?? outsEq;
    const useOutsEq = eqRange === null;

    if (eqForVerdict !== null) {
      // 判定比较用概率本体：simple 自然频数（"10 次里约 3.3 次 > 3 次"）、pro 百分比（"32.6% > 30.0%"）
      ctx.nums.add("eqV", "prob", eqForVerdict, useOutsEq ? "@pp/strategy outsEquity" : "@pp/evaluator equityVsRanges", tr("Equity used for verdict", "判定用胜率"), `${(eqForVerdict * 100).toFixed(1)}%`);
      ctx.nums.add("needS", "probShort", need, "@pp/strategy potOdds", "b / (p + 2b)", `${b} / (${p} + 2×${b}) = ${(need * 100).toFixed(1)}%`);
      const callOk = eqForVerdict >= need;
      mc.equityBeatsOdds = callOk;
      const scope =
        eqRange !== null
          ? tr("This street using equity vs villain's range", "用对对手范围的胜率算这一街")
          : obs.board.length === 3
            ? tr("Run out to the river (two cards), no future bets", "算到河牌两张都发出，不含后续下注")
            : tr("Next card only, no future bets", "只算下一张牌，不含后续下注");
      const ledger = buildLedger(eqForVerdict, obs.pot, b, scope);
      // 账本数字也登记为可点开（pro 面板用）
      ctx.nums.add("ledger.plus", "chips", ledger.plus, "@pp/strategy evCall", "wins × winAmount", `${ledger.wins.toFixed(2)} × ${ledger.winAmount} = ${ledger.plus.toFixed(2)}`);
      ctx.nums.add("ledger.minus", "chips", ledger.minus, "@pp/strategy evCall", "losses × loseAmount", `${ledger.losses.toFixed(2)} × ${ledger.loseAmount} = ${ledger.minus.toFixed(2)}`);
      ctx.nums.add("ledger.net", "chips", ledger.net, "@pp/strategy evCall", "plus − minus", `${ledger.plus.toFixed(2)} − ${ledger.minus.toFixed(2)} = ${ledger.net.toFixed(2)}`);
      ctx.nums.add("ledger.per", "chips", ledger.perTrial, "@pp/strategy evCall", "net / trials", `${ledger.net.toFixed(2)} / 10 = ${ledger.perTrial.toFixed(2)}`);
      chain.push(
        ctx.step("fb.verdict", callOk ? "fb.verdictCall" : "fb.verdictFold", {}, {
          verdict: true,
          detail: { kind: "ledger", ledger },
        }),
      );
      // 一句话原因：hero 未成牌时 outs 是叙事主角（成牌率够/不够）；
      // 已成牌时摊牌赢面才是主线（如三条、顺子带 outs），用范围胜率叙事。
      const heroMadeRank = CATEGORY_RANK[describeHand([...hole, ...obs.board]).category];
      const drawStory = heroMadeRank < CATEGORY_RANK["straight"];
      const reasonKey = callOk
        ? (drawStory && outsEq !== null && outsEq >= need) || eqRange === null
          ? "r.fb.outsCall"
          : "r.fb.equityCall"
        : (drawStory && outsEq !== null && outsEq < need) || eqRange === null
          ? "r.fb.outsFold"
          : "r.fb.foldShort";
      reason = segsToText(ctx.render(reasonKey), ctx.nums.map, mode);
      // 加注 step：solver 给了加注频率就提一句弃牌收益
      const raise = spot.actions.find(
        (s) => (s.action.kind === "raise" || s.action.kind === "allin") && s.freq > 0.005,
      );
      if (raise) chain.push(ctx.step("fb.raise", "fb.raise"));

      // 反事实
      const cfOuts0 = flushDrawSuit(hole, obs.board)
        ? outsIgnoringFlushDraw(hole, obs.board)
        : null;
      const cfOuts = cfOuts0 !== null && cfOuts0 < outs.total ? cfOuts0 : null;
      const cfEq = cfOuts !== null ? outsEquityOne(cfOuts, outs.unseen) : null;
      // 「没了这个听牌就该弃」只在 hero 全靠听牌时成立——有成牌的手牌去掉听牌
      // 仍有摊牌赢面，不能断言该弃。
      const airHand = heroMadeRank === CATEGORY_RANK["high-card"];
      if (cfOuts !== null && cfEq !== null && cfEq < need && eqForVerdict >= need && airHand) {
        ctx.nums.add("cfOuts", "count", cfOuts, tr("@pp/evaluator hand evaluation", "@pp/evaluator 牌力枚举"), tr("Recounted without flush draw", "去掉同花听牌重数"), tr(`${cfOuts} outs`, `${cfOuts} 张`));
        ctx.nums.add("cfEq", "prob", cfEq, "@pp/strategy outsEquityOne", "cf outs / unseen", `${cfOuts} / ${outs.unseen} = ${(cfEq * 100).toFixed(1)}%`);
        counterfactual = ctx.render("cf.noDraw", {
          drawLabel: ctx.phrase("drawGroup", "flush"),
        });
      } else if (outs.total > 0 && eqForVerdict !== null && eqForVerdict < need) {
        // 已经不够：outs 减半更该弃牌 —— 不需要反事实（结论本来就是弃）
      } else if (outs.total === 0 && eqForVerdict < need) {
        // 河牌无 outs 也不够：给「对手再大一点就该弃」没意义，略
      } else if (eqForVerdict > need && outs.total > 0) {
        // 能跟但临界：下注再大就开始亏
        const crit = eqForVerdict < 0.5 ? (eqForVerdict * p) / (1 - 2 * eqForVerdict) : Infinity;
        if (Number.isFinite(crit) && crit > b * 1.05) {
          ctx.nums.add("cfBet", "chips", Math.round(crit), tr("@pp/strategy evCall=0 break-even", "@pp/strategy evCall=0 解"), tr("b where eq·(p+b) = (1−eq)·b", "eq·(p+b) = (1−eq)·b 的 b"), `${(eqForVerdict * 100).toFixed(1)}% × ${p} / ${(1 - 2 * eqForVerdict).toFixed(3)}`);
          counterfactual = ctx.render("cf.biggerBet");
        }
      }
      // 同一句里被比较的概率用同一分母（谁小跟谁），读者不用换算。
      // 只绑比较句里出现的：outs 叙事比 outsEq、胜率叙事比 eqRange；
      // outsEq 单独出现在 fb.outs 步时不拖低整组分母。
      const cmpEqId =
        reasonKey === "r.fb.equityCall" || reasonKey === "r.fb.foldShort" ? "eqRange" : "outsEq";
      ctx.nums.pairProb(["need", "needS", "eqV", cmpEqId, "cfEq"]);
    } else {
      reason = segsToText(
        ctx.render("r.pa.freq", { top: top ? talkLabel(top.action) : "" }),
        ctx.nums.map,
        mode,
      );
    }
    headline = buildHeadline(ctx, spot, { facingBet: true });
  } else if (hole) {
    // —— 主动下注 / 过牌：范围分档对比 → hero 牌力 → EV/频率 ——
    const src = "Observation + @pp/evaluator";
    ctx.nums.add("pot", "chips", obs.pot, "Observation", tr("Current pot", "当前底池"), `${obs.pot}`);
    const villainChecked = obs.events.some(
      (e) =>
        e.type === "action" &&
        e.street === obs.street &&
        e.seat !== obs.seat &&
        e.action.type === "check",
    );
    chain.push(
      ctx.step("pa.pot", "pa.pot", { prelude: villainChecked ? tr("villain checked, ", "对手过牌，") : "" }),
    );

    // 范围档位对比
    const cmp =
      heroRange.length > 0 && oppRanges.some((r) => r.length > 0)
        ? compareRanges(heroRange, oppRanges.find((r) => r.length > 0)!, obs.board)
        : null;
    if (cmp) {
      mc.rangeAdvantage = cmp.rangeAdvantage;
      mc.nutAdvantage = cmp.nutAdvantage;
      ctx.nums.add("advHero", "prob", cmp.heroStrong, tr("@pp/evaluator tier share", "@pp/evaluator 牌力分档"), tr("nuts+strong weight share", "nuts+strong 权重占比"), `${(cmp.heroStrong * 100).toFixed(1)}%`);
      ctx.nums.add("advVillain", "prob", cmp.villainStrong, tr("@pp/evaluator tier share", "@pp/evaluator 牌力分档"), tr("nuts+strong weight share", "nuts+strong 权重占比"), `${(cmp.villainStrong * 100).toFixed(1)}%`);
      ctx.nums.add("advNutsHero", "prob", cmp.heroNuts, tr("@pp/evaluator tier share", "@pp/evaluator 牌力分档"), tr("nuts weight share", "nuts 权重占比"), `${(cmp.heroNuts * 100).toFixed(1)}%`);
      ctx.nums.add("advNutsVillain", "prob", cmp.villainNuts, tr("@pp/evaluator tier share", "@pp/evaluator 牌力分档"), tr("nuts weight share", "nuts 权重占比"), `${(cmp.villainNuts * 100).toFixed(1)}%`);
      // 同一句里被比较的概率用同一分母
      ctx.nums.pairProb(["advHero", "advVillain"]);
      ctx.nums.pairProb(["advNutsHero", "advNutsVillain"]);
      // 五档措辞跟阈值走：优 / 略优 / 差不多 / 略劣 / 劣（坚果优势只在优势或持平时补充）
      const rk =
        cmp.verdict === "heroAdvantage"
          ? cmp.nutAdvantage
            ? "rangeAdvNut"
            : "rangeAdv"
          : cmp.verdict === "heroSlight"
            ? "rangeSlight"
            : cmp.verdict === "villainSlight"
              ? "rangeVSlight"
              : cmp.verdict === "villainAdvantage"
                ? "rangeVAdv"
                : cmp.nutAdvantage
                  ? "rangeEvenNut"
                  : "rangeEven";
      chain.push(ctx.step("pa.range", `pa.${rk}`));
    }
    // hero 牌力 + 胜率（成牌名用口语说法：顶对/口袋对/暗三条…）
    const made = describeHand([...hole, ...obs.board]);
    let handDesc = bePhrase(madeHandText(made.label, hole, obs.board));
    // 听牌只在还有牌可发时有意义：河牌再提「带听牌」是误导
    const canDraw = obs.board.length < 5;
    const fd = canDraw && !["flush", "straight-flush"].includes(made.category) && hasFlushDraw(hole, obs.board);
    const sd = canDraw && made.category !== "straight" && hasStraightDraw(hole, obs.board);
    if (fd && sd) handDesc += tr(", with flush and straight draws", "，带同花和顺子两头听牌");
    else if (fd) handDesc += tr(", with a flush draw", "，带同花听牌");
    else if (sd) handDesc += tr(", with a straight draw", "，带顺子听牌");
    const eqRes = heroEquity(hole, obs.board, oppRanges, rng);
    if (eqRes) {
      mc.heroEquity = eqRes.equity;
      ctx.nums.add(
        "eqRange",
        "prob",
        eqRes.equity,
        eqRes.exact
          ? tr("@pp/evaluator equityVsRanges (exact)", "@pp/evaluator equityVsRanges（精确枚举）")
          : tr("@pp/evaluator equityVsRanges (Monte Carlo)", "@pp/evaluator equityVsRanges（蒙特卡洛）"),
        tr("hero vs villain weighted range", "hero vs 对手加权范围"),
        `${(eqRes.equity * 100).toFixed(1)}%`,
      );
      chain.push(ctx.step("pa.hero", "pa.hero", { handDesc }));
    } else {
      chain.push(ctx.step("pa.hero", "pa.heroNoEq", { handDesc }));
    }

    // EV 对比：方向化——下注更赚 / 过牌更赚 / 差不多混合。
    // simple 只说差值；pro 两个 EV 都给并说明口径（模板按 mode 选）。
    const bets = spot.actions.filter(
      (s) => s.action.kind === "bet" || s.action.kind === "raise" || s.action.kind === "allin",
    );
    const check = spot.actions.find((s) => s.action.kind === "check");
    const topBet = bets.sort((a, b) => b.freq - a.freq)[0];
    if (topBet && check && topBet.ev !== null && check.ev !== null) {
      const betLabel = talkLabel(topBet.action);
      const checkLabel = talkLabel(check.action);
      const diff = topBet.ev - check.ev;
      ctx.nums.add("evBet", "chips", topBet.ev, tr("Solver node EV", "求解器节点 EV"), tr("Action EV: expected chips returned from the pot (incl. invested share)", "动作 EV：期望从底池拿回的筹码（含投入份额）"), `${topBet.ev.toFixed(1)}`);
      ctx.nums.add("evCheck", "chips", check.ev, tr("Solver node EV", "求解器节点 EV"), tr("Action EV: expected chips returned from the pot (incl. invested share)", "动作 EV：期望从底池拿回的筹码（含投入份额）"), `${check.ev.toFixed(1)}`);
      ctx.nums.add("evDiff", "chips", Math.abs(diff), tr("Solver node EV", "求解器节点 EV"), "|evBet − evCheck|", `|${topBet.ev.toFixed(1)} − ${check.ev.toFixed(1)}| = ${Math.abs(diff).toFixed(1)}`);
      const dir = diff > obs.pot * 0.005 ? "Bet" : diff < -obs.pot * 0.005 ? "Check" : "Close";
      chain.push(
        ctx.step(
          "pa.ev",
          `pa.ev${dir}${pro ? "Pro" : ""}`,
          { betLabel, checkLabel },
          { verdict: true },
        ),
      );
      reason = segsToText(
        dir === "Bet"
          ? cmp?.rangeAdvantage
            ? ctx.render("r.pa.rangeAdv")
            : ctx.render("r.pa.ev", { betLabel, checkLabel })
          : dir === "Check"
            ? cmp?.rangeAdvantage
              ? ctx.render("r.pa.rangeAdvCheck")
              : ctx.render("r.pa.evCheck", { betLabel, checkLabel })
            : ctx.render("r.pa.evClose", { betLabel, checkLabel }),
        ctx.nums.map,
        mode,
      );
    } else if (top) {
      ctx.nums.add("topFreq", "prob", top.freq, src, tr("Action frequency", "动作频率"), `${(top.freq * 100).toFixed(1)}%`);
      chain.push(ctx.step("pa.freqOnly", "pa.freqOnly", { topLabel: talkLabel(top.action) }, { verdict: true }));
      reason = segsToText(ctx.render("r.pa.freq", { top: talkLabel(top.action) }), ctx.nums.map, mode);
    }
    // 河牌摊牌难赢时的诈唬说明（弃牌收益阈值 alpha）
    if (obs.street === "river" && mc.heroEquity !== undefined && mc.heroEquity < 0.35 && topBet) {
      const betSize = topBet.action.to ?? Math.round((topBet.action.potPct ?? 0) * obs.pot);
      if (betSize > 0) {
        const a = betSize / (obs.pot + betSize);
        ctx.nums.add("alpha", "prob", a, "@pp/strategy alpha", "b / (p + b)", `${betSize} / (${obs.pot} + ${betSize}) = ${(a * 100).toFixed(1)}%`);
        chain.push(ctx.step("pa.bluff", "pa.bluff"));
        // 反事实：对手从不弃牌时这个下注亏不亏（simple 说亏损额，pro 给净期望）
        const noFoldEv = (eqRes?.equity ?? 0) * (obs.pot + betSize) - (1 - (eqRes?.equity ?? 0)) * betSize;
        ctx.nums.add("cfBetEv", "chips", noFoldEv, "equity×(p+b) − (1−equity)×b", tr("Net EV of this bet if villain never folds", "对手从不弃牌时这笔下注的净期望"), `${((eqRes?.equity ?? 0) * 100).toFixed(1)}% × ${obs.pot + betSize} − ${(100 - (eqRes?.equity ?? 0) * 100).toFixed(1)}% × ${betSize} = ${noFoldEv.toFixed(1)}`);
        if (noFoldEv < 0) {
          ctx.nums.add("cfBetEvLoss", "chips", -noFoldEv, "−(equity×(p+b) − (1−equity)×b)", tr("Average loss of this bet if villain never folds", "对手从不弃牌时这笔下注的平均亏损"), `−(${noFoldEv.toFixed(1)}) = ${(-noFoldEv).toFixed(1)}`);
          counterfactual = ctx.render(pro ? "cf.noFoldEquityPro" : "cf.noFoldEquity");
        }
      }
    }
    headline = buildHeadline(ctx, spot, { facingBet: false });
  } else {
    // —— 兜底（没有底牌信息等）：只给结论 ——
    headline = buildHeadline(ctx, spot, { facingBet: facing });
    reason = "";
  }

  const explanation: Explanation = {
    headline,
    reason,
    freqBar: freqBarOf(spot),
    mixed,
    chain,
    numbers: ctx.nums.map,
    source: advice.layer,
    approx: advice.approx,
    approximations: advice.approximations,
  };
  const mantra = pickMantra(data, mc);
  if (mantra) explanation.mantra = mantra;
  if (counterfactual) explanation.counterfactual = counterfactual;
  return explanation;
}

// ---------------------------------------------------------------------------
// explainDecision()
// ---------------------------------------------------------------------------

/** 行动后点评。advice 是 hero 行动前那一刻的建议，action 是 hero 实际动作。 */
export function explainDecision(
  advice: Advice,
  obs: Observation,
  action: Action,
  opts: ExplainOptions = {},
): DecisionReview {
  const data = getExplainData();
  const grading = opts.grading ?? data.grading;
  const spot = advice.spot;
  const pa: PlayerAction = (() => {
    if (action.type !== "bet" && action.type !== "raise") return { kind: action.type };
    const me = obs.seats.find((s) => s.seat === obs.seat);
    const maxTo = obs.legal?.betRange?.max ?? (me ? me.committedThisStreet + me.stack : undefined);
    const isAllIn = maxTo !== undefined && action.to >= maxTo;
    return { kind: isAllIn ? "allin" : action.type, to: action.to };
  })();
  const isFallback = advice.fallback === true || spot.fallback === true;
  const effectiveSpot = isFallback && !spot.fallback ? { ...spot, fallback: true } : spot;
  const gr = grade(effectiveSpot, pa, grading);
  labelBigBlind = opts.bigBlind ?? obs.bigBlind;
  const nums = new NumberBag(opts.bigBlind ?? obs.bigBlind);
  const kind = pa.kind;

  if (gr.grade === "ungraded" && gr.ungradedReason === "heuristic") {
    const ruleText =
      advice.ruleOfThumb ??
      tr(
        "This spot isn't in the solver library — not graded and no EV loss recorded.",
        "这个局面不在解库里，不评级、不计 EV 损失。",
      );
    return {
      grade: "ungraded",
      ungradedReason: "heuristic",
      mixed: false,
      heroAction: {
        kind,
        ...(pa.to !== undefined ? { to: pa.to } : {}),
        label: bbLabel(actionLabel({ kind, to: pa.to })),
      },
      bestLabel: "",
      reason: [{ t: "text", text: ruleText }],
      evLossBb: null,
      evLossBb100: null,
      evLossPotPct: null,
      numbers: nums.map,
      notes: [...gr.notes],
    };
  }

  const match = matchPlayerAction(effectiveSpot, pa);
  const heroFreq = match.stats.reduce((s, x, i) => s + x.freq * (match.weights[i] ?? 0), 0);
  const inMix = gr.mixed && match.stats.length === 1 && heroFreq >= grading.mixedMinFreq;

  const best = topAction(effectiveSpot);
  const src = `grade() · ${effectiveSpot.source}`;
  nums.add("freqHero", "prob", heroFreq, src, tr("Frequency of your action in the strategy", "你的动作在策略里的频率"), `${(heroFreq * 100).toFixed(1)}%`);
  if (best) {
    nums.add("freqBest", "prob", best.freq, src, tr("Frequency of the top GTO action", "GTO 最常选动作的频率"), `${(best.freq * 100).toFixed(1)}%`);
  }

  let evLossBb: NumberRef | null = null;
  let evLossBb100: NumberRef | null = null;
  let evLossPotPct: NumberRef | null = null;
  const notes = [...gr.notes];
  if (gr.evLossBb !== null && gr.evLossPotPct !== null) {
    const bbLoss = inMix ? 0 : gr.evLossBb;
    const bb100 = inMix ? 0 : gr.evLossBb * 100;
    const potPct = inMix ? 0 : gr.evLossPotPct;
    evLossBb = nums.add(
      "evLossBb",
      "bb",
      bbLoss,
      tr("grade() · solver EV", "grade() · 求解器 EV"),
      "evLoss / bigBlind",
      `${bbLoss.toFixed(2)} bb`,
    );
    evLossBb100 = nums.add(
      "evLossBb100",
      "bb100",
      bb100,
      tr("grade() · solver EV (bb lost per 100 hands if repeated)", "grade() · 求解器 EV（这个错误每手犯一次，每 100 手多输多少 bb）"),
      "evLossBb × 100",
      `${gr.evLossBb.toFixed(2)} × 100 = ${bb100.toFixed(1)} bb`,
    );
    evLossPotPct = nums.add(
      "evLossPotPct",
      "potPct",
      potPct,
      tr("grade() · solver EV", "grade() · 求解器 EV"),
      "evLoss / pot × 100",
      `${((gr.evLossBb * effectiveSpot.bigBlind) / Math.max(1, effectiveSpot.pot) * 100).toFixed(1)}%`,
    );
    if (inMix) notes.push(tr("Action inside mixed strategy: EV loss shown as 0", "混合策略内的动作：EV 损失按 0 显示"));
  }

  // —— reason：segs + {n:} 数字段（数字可点开）；无 EV 时按来源选话术 ——
  // grade() 的无 EV 分支统一给 l1.freq.* key：L1 才念「翻前范围表」；
  // L2/L3（转河未收敛等）念「只按频率看」，L4 念「启发式」。
  const drKey = gr.reasonKey.startsWith("l1.freq.")
    ? `dr.${effectiveSpot.source === "L1" ? "l1" : effectiveSpot.source === "L4" ? "l4" : "nc"}.${gr.reasonKey.slice("l1.freq.".length)}`
    : `dr.${gr.reasonKey}`;
  // 「更好的选择」参照动作：有 EV 比 EV（同 coach grade()），无 EV 比频率。
  const evBest = effectiveSpot.actions.reduce<ActionStat | null>(
    (b, s) => (b === null || (s.ev ?? -Infinity) > (b.ev ?? -Infinity) ? s : b),
    null,
  );
  const refBest = hasEv(effectiveSpot) ? evBest : best;
  const drTpl = data.templates.templates[drKey];
  if (drTpl === undefined) throw new Error(`explain: 缺模板 ${drKey}`);
  const reason = renderSegs(drTpl, {
    numbers: nums.map,
    params: {
      action: talkLabel({ kind, to: pa.to }),
      best: refBest ? talkLabel(refBest.action) : tr("another action", "另一个动作"),
    },
    conceptIds: data.conceptIds,
    known: new Set(opts.knownConcepts ?? []),
  });

  return {
    grade: gr.grade,
    ...(gr.ungradedReason ? { ungradedReason: gr.ungradedReason } : {}),
    mixed: inMix,
    ...(gr.disputed ? { disputed: true } : {}),
    heroAction: {
      kind,
      ...(pa.to !== undefined ? { to: pa.to } : {}),
      label: bbLabel(actionLabel({ kind, to: pa.to })),
    },
    bestLabel: best ? bbLabel(actionLabel(best.action)) : "",
    reason,
    evLossBb,
    evLossBb100,
    evLossPotPct,
    numbers: nums.map,
    notes,
  };
}
