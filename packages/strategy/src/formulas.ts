// 教学公式库：PLAN.md 附录 A 的全部公式，《扑克手册》与训练场共用。
// 全部为纯函数。约定：p = 下注前的底池（不含对手下注），b = 对手下注额；
// 胜率、频率、占比一律返回 [0,1] 的分数，不是百分比。

function checkPos(x: number, name: string): void {
  if (!Number.isFinite(x) || x <= 0) {
    throw new Error(`formulas: ${name} must be a positive finite number, got ${String(x)}`);
  }
}

function checkProb(x: number, name: string): void {
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new Error(`formulas: ${name} must be in [0,1], got ${String(x)}`);
  }
}

function checkOuts(outs: number, unseen: number): void {
  if (!Number.isInteger(outs) || outs < 0) {
    throw new Error(`formulas: outs must be a non-negative integer, got ${String(outs)}`);
  }
  if (!Number.isInteger(unseen) || unseen <= 0 || outs > unseen) {
    throw new Error(`formulas: need 0 <= outs <= unseen, got outs=${String(outs)} unseen=${String(unseen)}`);
  }
}

function nCr(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * 底池赔率（所需胜率）：面对下注 b，跟注 b 去争夺跟注后的底池 p + 2b。
 * 公式 b / (p + 2b)；例 p=100、b=50 → 50/200 = 0.25。
 */
export function potOdds(p: number, b: number): number {
  checkPos(p, "p");
  checkPos(b, "b");
  return b / (p + 2 * b);
}

/**
 * MDF（最小防守频率）：防守方至少要用范围的多大比例继续（跟注或加注），
 * 对手的任意诈唬才不会立刻赚钱。公式 p / (p + b)；例 p=100、b=50 ≈ 0.6667。
 */
export function mdf(p: number, b: number): number {
  checkPos(p, "p");
  checkPos(b, "b");
  return p / (p + b);
}

/**
 * alpha：纯诈唬下注 b 想立刻回本，需要对手的最低弃牌率。
 * 公式 b / (p + b)；例 p=100、b=50 ≈ 0.3333。与 MDF 互补：alpha = 1 − MDF。
 */
export function alpha(p: number, b: number): number {
  checkPos(p, "p");
  checkPos(b, "b");
  return b / (p + b);
}

/**
 * 河牌极化下注范围中诈唬的占比：下注范围只含"稳赢"和"稳输"两种牌时，
 * 让对手跟注无差异的诈唬比例。公式 b / (p + 2b)（与底池赔率同形）。
 * 例 p=100、b=50 → 0.25。
 */
export function polarizedBluffShare(p: number, b: number): number {
  return potOdds(p, b);
}

/**
 * 河牌极化下注范围中价值牌的占比：(p + b) / (p + 2b)。
 * 与 polarizedBluffShare 互补；价值 : 诈唬 = (p + b) : b。
 * 例 p=100、b=50 → 0.75。
 */
export function polarizedValueShare(p: number, b: number): number {
  checkPos(p, "p");
  checkPos(b, "b");
  return (p + b) / (p + 2 * b);
}

/**
 * 2/4 法则（估算）：per=2 表示"只看下一张牌"（转牌看河牌或翻牌看转牌），
 * per=4 表示"翻牌圈还能看到转牌和河牌两张"（通常是全下）。
 * 返回 outs × per / 100 的分数形式；例 9 outs → 0.36 / 0.18。
 * 注意是估算：outs 多且看两张牌时 ×4 明显高估（精确值用 outsEquityTwo）。
 */
export function ruleOf24(outs: number, per: 2 | 4): number {
  if (per !== 2 && per !== 4) {
    throw new Error(`formulas: ruleOf24 per must be 2 or 4, got ${String(per)}`);
  }
  if (!Number.isInteger(outs) || outs < 0) {
    throw new Error(`formulas: outs must be a non-negative integer, got ${String(outs)}`);
  }
  return (outs * per) / 100;
}

/**
 * SPR（筹码底池比）：翻牌圈有效筹码 / 翻牌圈底池。
 * 例 stack=300、pot=60 → 5。
 */
export function spr(stack: number, pot: number): number {
  if (!Number.isFinite(stack) || stack < 0) {
    throw new Error(`formulas: stack must be a non-negative finite number, got ${String(stack)}`);
  }
  checkPos(pot, "pot");
  return stack / pot;
}

/**
 * 隐含赔率所需的后续收益：当前跟注额 call、成牌概率 equity、
 * 当前底池 pot（含对手下注、不含你的跟注）时，成牌后还需要再赢多少
 * 才能让这次跟注不亏。公式 call / equity − (pot + call)。
 * 例 call=50、equity=0.18、pot=150 → 50/0.18 − 200 ≈ 77.8。
 */
export function impliedNeeded(call: number, equity: number, pot: number): number {
  checkPos(call, "call");
  checkProb(equity, "equity");
  if (equity === 0) throw new Error("formulas: impliedNeeded needs equity > 0");
  if (!Number.isFinite(pot) || pot < 0) {
    throw new Error(`formulas: pot must be a non-negative finite number, got ${String(pot)}`);
  }
  return call / equity - (pot + call);
}

/**
 * 只看下一张牌的精确 outs 胜率：outs / 剩余没见过的牌数。
 * 例转牌圈 15 outs、46 张未知牌 → 15/46 ≈ 0.3261。
 */
export function outsEquityOne(outs: number, unseen: number): number {
  checkOuts(outs, unseen);
  return outs / unseen;
}

/**
 * 翻牌圈看到河牌（转牌+河牌两张）的精确 outs 胜率：
 * 1 − C(unseen − outs, 2) / C(unseen, 2)。
 * 例 9 outs、47 张未知牌 → 1 − C(38,2)/C(47,2) ≈ 0.3497。
 */
export function outsEquityTwo(outs: number, unseen: number): number {
  checkOuts(outs, unseen);
  if (unseen < 2) {
    throw new Error(`formulas: outsEquityTwo needs unseen >= 2, got ${String(unseen)}`);
  }
  return 1 - nCr(unseen - outs, 2) / nCr(unseen, 2);
}

/**
 * 跟注的 EV：equity 概率赢下当前底池 pot（含对手下注、不含你的跟注），
 * 否则输掉跟注额 call。公式 equity × pot − (1 − equity) × call。
 * 例 equity=0.326、pot=350、call=150 → 0.326×350 − 0.674×150 ≈ 13.0。
 * 弃牌的 EV 恒为 0，所以 EV > 0 的跟注优于弃牌。
 */
export function evCall(equity: number, pot: number, call: number): number {
  checkProb(equity, "equity");
  if (!Number.isFinite(pot) || pot < 0) {
    throw new Error(`formulas: pot must be a non-negative finite number, got ${String(pot)}`);
  }
  if (!Number.isFinite(call) || call < 0) {
    throw new Error(`formulas: call must be a non-negative finite number, got ${String(call)}`);
  }
  return equity * pot - (1 - equity) * call;
}
