// 《扑克手册》验算测试。
// docs/handbook/*.md 里用 <!-- check: 表达式=期望值 --> 标记要验算的数字，
// 本测试解析这些标记并逐条重算比对；期望值按写出的小数位数判定（四舍五入容差）。
// 另外，标题含「算」「数一下」「答案」的小节里出现的每一个数字，
// 都必须能被本节内某个 check 标记里的数字覆盖（按该数字写出的小数位数判容差）。
// 可用的函数：公式库全部函数 + equity / equityVs / rangeVs / tierShare /
// countCards / C + 翻前表查询（rfiPct / pfShare / pfCond / pfFreq / pfSize）。
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  combosOf,
  describeHand,
  equityExact,
  equityVsRanges,
  FULL_DECK,
  parseCards,
  parseRange,
  rangeVsRange,
  removeBlocked,
  seededRng,
  type Card,
  type HandCategory,
  type HandClass,
  type WeightedCombo,
} from "@pp/evaluator";
import {
  alpha,
  evCall,
  getPreflopTable,
  impliedNeeded,
  mdf,
  outsEquityOne,
  outsEquityTwo,
  polarizedBluffShare,
  polarizedValueShare,
  potOdds,
  preflopFrequencies,
  rangeOf,
  ruleOf24,
  spr,
} from "../src/index";
import type {
  Position6,
  PreflopActionName,
  PreflopSpot,
} from "../src/index";

const HANDBOOK_DIR = join(process.cwd(), "docs/handbook");
const TOTAL_COMBOS = 1326;

// ── 标记 DSL ───────────────────────────────────────────────────

type Arg = number | string;

const pair = (s: string): [Card, Card] => {
  const cs = parseCards(s);
  if (cs.length !== 2) throw new Error(`need 2 hole cards: ${s}`);
  return [cs[0]!, cs[1]!];
};
const cardsOf = (s: string): Card[] => parseCards(s);

function spotOf(kind: string, hero: string, vill: string): PreflopSpot {
  const h = hero as Position6;
  const v = vill as Position6;
  switch (kind) {
    case "rfi":
      return { kind: "rfi", hero: h };
    case "vs-rfi":
      return { kind: "vs-rfi", hero: h, opener: v };
    case "vs-3bet":
      return { kind: "vs-3bet", hero: h, threeBettor: v };
    case "vs-4bet":
      return { kind: "vs-4bet", hero: h, fourBettor: v };
    case "vs-5bet":
      return { kind: "vs-5bet", hero: h, fiveBettor: v };
    default:
      throw new Error(`unknown preflop spot kind "${kind}"`);
  }
}

/**
 * 范围描述："rfi/BTN[/raise]"、"vs-rfi/BB/BTN/call"、"vs-3bet/UTG/HJ/call"
 * → 翻前表的加权范围；否则按 parseRange 的文本范围解析。
 */
function rangeOfSpec(s: string): readonly WeightedCombo[] {
  if (!s.includes("/")) return parseRange(s);
  const p = s.split("/");
  if (p[0] === "rfi") {
    return rangeOf(
      { kind: "rfi", hero: p[1] as Position6 },
      (p[2] ?? "raise") as PreflopActionName,
    );
  }
  return rangeOf(
    spotOf(p[0]!, p[1]!, p[2]!),
    (p[3] ?? "raise") as PreflopActionName,
  );
}

/** 该局面下某动作占全部起手牌组合的比例（reach 不参与；rfi/vs-rfi 里 reach 恒为 1）。 */
function pfShare(kind: string, hero: string, vill: string, action: PreflopActionName): number {
  const table = getPreflopTable(spotOf(kind, hero, vill));
  if (!table) throw new Error(`no preflop table for ${kind}/${hero}/${vill}`);
  let sum = 0;
  for (const [hc, fr] of Object.entries(table.strategy)) {
    sum += comboCount(hc) * (fr[action] ?? 0);
  }
  return sum / TOTAL_COMBOS;
}

/** 该局面下某动作的条件频率（按 reach 加权，即"打到这个节点以后"的比例）。 */
function pfCond(kind: string, hero: string, vill: string, action: PreflopActionName): number {
  const table = getPreflopTable(spotOf(kind, hero, vill));
  if (!table) throw new Error(`no preflop table for ${kind}/${hero}/${vill}`);
  let num = 0;
  let den = 0;
  for (const [hc, fr] of Object.entries(table.strategy)) {
    const n = comboCount(hc);
    const reach = table.reach?.[hc] ?? 1;
    den += n * reach;
    num += n * reach * (fr[action] ?? 0);
  }
  if (den === 0) throw new Error(`empty reach range for ${kind}/${hero}/${vill}`);
  return num / den;
}

function comboCount(hc: string): number {
  return hc.length === 2 ? 6 : hc[2] === "s" ? 4 : 12;
}

const CATEGORY_ORDER: HandCategory[] = [
  "high-card",
  "pair",
  "two-pair",
  "trips",
  "straight",
  "flush",
  "full-house",
  "quads",
  "straight-flush",
];

/** 范围在该牌面上至少成 cat 档牌力的组合权重占比。 */
function tierShare(range: readonly WeightedCombo[], board: Card[], cat: string): number {
  const min = CATEGORY_ORDER.indexOf(cat as HandCategory);
  if (min < 0) throw new Error(`unknown category "${cat}"`);
  let tot = 0;
  let hit = 0;
  for (const wc of removeBlocked(range, board)) {
    tot += wc.weight;
    const c = describeHand([...wc.cards, ...board]).category;
    if (CATEGORY_ORDER.indexOf(c) >= min) hit += wc.weight;
  }
  if (tot === 0) throw new Error("empty range after removeBlocked");
  return hit / tot;
}

const FUNCS: Record<string, (a: Arg[]) => number> = {
  // ── 公式库（附录 A）──
  potOdds: (a) => potOdds(num(a, 0), num(a, 1)),
  mdf: (a) => mdf(num(a, 0), num(a, 1)),
  alpha: (a) => alpha(num(a, 0), num(a, 1)),
  polarizedBluffShare: (a) => polarizedBluffShare(num(a, 0), num(a, 1)),
  polarizedValueShare: (a) => polarizedValueShare(num(a, 0), num(a, 1)),
  ruleOf24: (a) => ruleOf24(num(a, 0), num(a, 1) as 2 | 4),
  spr: (a) => spr(num(a, 0), num(a, 1)),
  impliedNeeded: (a) => impliedNeeded(num(a, 0), num(a, 1), num(a, 2)),
  outsEquityOne: (a) => outsEquityOne(num(a, 0), num(a, 1)),
  outsEquityTwo: (a) => outsEquityTwo(num(a, 0), num(a, 1)),
  evCall: (a) => evCall(num(a, 0), num(a, 1), num(a, 2)),
  // ── 评估器 ──
  C: (a) => nCr(num(a, 0), num(a, 1)),
  countCards: (a) => new Set(parseCards(str(a, 0))).size,
  // 起手牌类别的组合数：对子 6 / 同花 4 / 不同花 12
  combos: (a) => combosOf(str(a, 0) as HandClass).length,
  // 范围（文本范围或 "rfi/BTN" 这类表范围）里不与 dead 冲突的组合数（不按权重）
  unblocked: (a) => removeBlocked(rangeOfSpec(str(a, 0)), cardsOf(str(a, 1))).length,
  // 某花色两手牌组合数（"任意两张 ♦"），去掉 dead 里的同花色牌
  suitCombos: (a) => {
    const dead = new Set(cardsOf(str(a, 1)));
    const liveSuit = FULL_DECK.filter((c) => c[1] === str(a, 0) && !dead.has(c));
    return nCr(liveSuit.length, 2);
  },
  // 含某个点数的组合数（"任意一张 K 配任意牌"），去掉 dead
  rankHit: (a) => {
    const dead = new Set(cardsOf(str(a, 1)));
    const liveCards = FULL_DECK.filter((c) => !dead.has(c));
    const ks = liveCards.filter((c) => c[0] === str(a, 0)).length;
    return ks * (liveCards.length - ks) + nCr(ks, 2);
  },
  // 纯诈唬的 EV：弃牌率 f 时赢 p，被跟注输 b（诈唬/加注诈唬通用）
  evBluff: (a) => num(a, 2) * num(a, 0) - (1 - num(a, 2)) * num(a, 1),
  equity: (a) =>
    equityExact([pair(str(a, 0)), pair(str(a, 1))], cardsOf(optStr(a, 2))).equity[0]!,
  equityVs: (a) =>
    equityVsRanges(pair(str(a, 0)), [rangeOfSpec(str(a, 1))], cardsOf(optStr(a, 2)), {
      rng: seededRng(1),
      iterations: a.length > 3 ? num(a, 3) : 20000,
    }).equity[0]!,
  rangeVs: (a) =>
    rangeVsRange(rangeOfSpec(str(a, 0)), rangeOfSpec(str(a, 1)), cardsOf(optStr(a, 2)), {
      rng: seededRng(123),
      iterations: a.length > 3 ? num(a, 3) : 30000,
    }).equity[0]!,
  tierShare: (a) => tierShare(rangeOfSpec(str(a, 0)), cardsOf(str(a, 1)), str(a, 2)),
  // ── 翻前表 ──
  rfiPct: (a) => pfShare("rfi", str(a, 0), "-", "raise"),
  pfShare: (a) => pfShare(str(a, 0), str(a, 1), str(a, 2), str(a, 3) as PreflopActionName),
  pfCond: (a) => pfCond(str(a, 0), str(a, 1), str(a, 2), str(a, 3) as PreflopActionName),
  pfFreq: (a) =>
    preflopFrequencies(spotOf(str(a, 0), str(a, 1), str(a, 2)), str(a, 3))[
      str(a, 4) as PreflopActionName
    ] ?? 0,
  pfSize: (a) => {
    const t = getPreflopTable(spotOf(str(a, 0), str(a, 1), str(a, 2)));
    if (t?.raiseSizeBb === undefined) throw new Error(`no raiseSizeBb for ${str(a, 0)}`);
    return t.raiseSizeBb;
  },
};

function nCr(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

function num(a: Arg[], i: number): number {
  const v = a[i];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new Error(`arg ${i} must be a number, got ${JSON.stringify(v)}`);
  }
  return v;
}
function str(a: Arg[], i: number): string {
  const v = a[i];
  if (typeof v !== "string") throw new Error(`arg ${i} must be a string, got ${JSON.stringify(v)}`);
  return v;
}
function optStr(a: Arg[], i: number): string {
  const v = a[i];
  return typeof v === "string" ? v : "";
}

/** 微型表达式求值：+ - * / × ÷、括号、数字（可带 %）、函数调用（字符串参数用引号）。 */
function evalExpr(expr: string): number {
  let i = 0;
  const skip = () => {
    while (i < expr.length && /\s/.test(expr[i]!)) i++;
  };
  const parseString = (): string => {
    const q = expr[i]!;
    i++;
    const st = i;
    while (i < expr.length && expr[i] !== q) i++;
    if (i >= expr.length) throw new Error(`unterminated string in "${expr}"`);
    const s = expr.slice(st, i);
    i++;
    return s;
  };
  const parseExpr = (): number => {
    let v = parseTerm();
    for (;;) {
      skip();
      const c = expr[i];
      if (c === "+") {
        i++;
        v += parseTerm();
      } else if (c === "-" || c === "−") {
        i++;
        v -= parseTerm();
      } else return v;
    }
  };
  const parseTerm = (): number => {
    let v = parseFactor();
    for (;;) {
      skip();
      const c = expr[i];
      if (c === "*" || c === "×") {
        i++;
        v *= parseFactor();
      } else if (c === "/" || c === "÷") {
        i++;
        v /= parseFactor();
      } else return v;
    }
  };
  const parseFactor = (): number => {
    skip();
    const c = expr[i];
    if (c === "-" || c === "−") {
      i++;
      return -parseFactor();
    }
    if (c === "+") {
      i++;
      return parseFactor();
    }
    if (c === "(") {
      i++;
      const v = parseExpr();
      skip();
      if (expr[i] !== ")") throw new Error(`missing ) in "${expr}"`);
      i++;
      return v;
    }
    if (c !== undefined && /[0-9.]/.test(c)) {
      const m = /^\d+(?:\.\d+)?%?/.exec(expr.slice(i))!;
      i += m[0].length;
      let v = parseFloat(m[0]);
      if (m[0].endsWith("%")) v /= 100;
      return v;
    }
    if (c !== undefined && /[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(i))!;
      i += m[0].length;
      skip();
      if (expr[i] !== "(") throw new Error(`unknown identifier "${m[0]}" in "${expr}"`);
      i++;
      const args: Arg[] = [];
      skip();
      if (expr[i] === ")") {
        i++;
      } else {
        for (;;) {
          skip();
          if (expr[i] === '"' || expr[i] === "'") args.push(parseString());
          else args.push(parseExpr());
          skip();
          if (expr[i] === ",") {
            i++;
            continue;
          }
          if (expr[i] === ")") {
            i++;
            break;
          }
          throw new Error(`expected , or ) in "${expr}"`);
        }
      }
      const fn = FUNCS[m[0]!];
      if (!fn) throw new Error(`unknown function "${m[0]}" in "${expr}"`);
      return fn(args);
    }
    throw new Error(`unexpected character "${c ?? ""}" in "${expr}"`);
  };
  const v = parseExpr();
  skip();
  if (i < expr.length) throw new Error(`trailing "${expr.slice(i)}" in "${expr}"`);
  return v;
}

// ── 数字 token ─────────────────────────────────────────────────

interface NumTok {
  value: number;
  tol: number;
  raw: string;
}

/** 数字字面量 → 值与按小数位数得到的四舍五入容差。 */
function numTok(raw: string): NumTok {
  const pct = raw.endsWith("%");
  const body = pct ? raw.slice(0, -1) : raw;
  const decimals = body.includes(".") ? body.split(".")[1]!.length : 0;
  const value = parseFloat(body) / (pct ? 100 : 1);
  // 百分号多两位小数："30%" = 0.30，"32.6%" = 0.326
  const tol = 0.5 * Math.pow(10, pct ? -(decimals + 2) : -decimals) + 1e-9;
  return { value, tol, raw };
}

const NUM_RE = /\d+(?:\.\d+)?%?/g;

/**
 * 从一段文本提取数字 token；先去掉非数字语义的部分。
 * mergeThousands：正文里把 "1,141" 并入 1141；check 表达式里的逗号是函数参数分隔符，绝不合并。
 */
function extractNums(text: string, mergeThousands = false): NumTok[] {
  let t = text;
  // 起手牌类别与具体牌：对子（相同点数，且后面不接数字/小数点/百分号）、
  // 非对子类别（"A5s"、"KQo"）、具体牌（"Kd"、"Q♣"、"9♦"）
  t = t.replace(/\b([2-9TJQKA])\1(?![\d.%])/g, " ");
  t = t.replace(/\b[2-9TJQKA][2-9TJQKA][so]\b/g, " ");
  t = t.replace(/[2-9TJQKA][cdhs♣♦♥♠]/g, " ");
  // "7："这样的单点数标注、3bet/4bet 术语、带 bb 的筹码量
  t = t.replace(/\b[2-9TJQKA](?=：)/g, " ");
  t = t.replace(/\d+bet\b/gi, " ");
  t = t.replace(/\d+(?:\.\d+)?bb\b/gi, " ");
  if (mergeThousands) t = t.replace(/\d{1,3}(,\d{3})+/g, (m) => m.replace(/,/g, ""));
  const out: NumTok[] = [];
  for (const m of t.matchAll(NUM_RE)) out.push(numTok(m[0]));
  return out;
}

// ── 手册扫描 ───────────────────────────────────────────────────

interface Check {
  file: string;
  line: number;
  offset: number;
  expr: string;
  expected: NumTok;
  raw: string;
}

interface Section {
  heading: string;
  start: number; // 文件内偏移（heading 行起点）
  bodyStart: number;
  end: number;
  text: string;
}

const files = readdirSync(HANDBOOK_DIR).filter((f) => f.endsWith(".md")).sort();

function splitSections(file: string, src: string): Section[] {
  const lines = src.split("\n");
  const heads: { lineIdx: number; offset: number; text: string }[] = [];
  let off = 0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    if (/^#{1,6}\s/.test(line)) heads.push({ lineIdx: li, offset: off, text: line });
    off += line.length + 1;
  }
  const sections: Section[] = [];
  for (let h = 0; h < heads.length; h++) {
    const start = heads[h]!.offset;
    const headingLine = lines[heads[h]!.lineIdx]!;
    const bodyStart = start + headingLine.length + 1;
    const end = h + 1 < heads.length ? heads[h + 1]!.offset : src.length;
    sections.push({
      heading: heads[h]!.text.replace(/^#+\s*/, "").trim(),
      start,
      bodyStart,
      end,
      text: src.slice(bodyStart, end),
    });
  }
  return sections;
}

function lineOf(src: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset; i++) if (src[i] === "\n") n++;
  return n;
}

const CHECK_RE = /<!--\s*check\s*:\s*(.+?)\s*-->/gs;
const EXPECTED_RE = /^(.*?)[=≈]\s*(-?\d+(?:\.\d+)?%?)\s*$/s;

function collectChecks(file: string, src: string): Check[] {
  const out: Check[] = [];
  for (const m of src.matchAll(CHECK_RE)) {
    const raw = m[1]!.trim();
    const em = EXPECTED_RE.exec(raw);
    if (!em) {
      out.push({
        file,
        line: lineOf(src, m.index!),
        offset: m.index!,
        expr: "",
        expected: numTok("0"),
        raw,
      });
      continue;
    }
    out.push({
      file,
      line: lineOf(src, m.index!),
      offset: m.index!,
      expr: em[1]!.trim(),
      expected: numTok(em[2]!),
      raw,
    });
  }
  return out;
}

// 小节标题命中这些词时，该小节内每个数字都必须被本节的 check 数字覆盖。
const ENFORCED_HEADING = /算|数一下|答案/;

function sectionTextNumbers(text: string): NumTok[] {
  // 去掉 HTML 注释、标题行的结构性编号（"1."、"2."）
  let t = text.replace(/<!--.*?-->/gs, " ");
  t = t
    .split("\n")
    .map((l) => l.replace(/^(\s*)\d+[.)]\s+/, "$1"))
    .join("\n");
  return extractNums(t, true);
}

function exprNums(raw: string): NumTok[] {
  // 去掉字符串参数（牌、范围、位置名）后再取数字
  const t = raw.replace(/"[^"]*"|'[^']*'/g, " ");
  return extractNums(t);
}

describe("《扑克手册》验算标记", () => {
  let total = 0;
  for (const file of files) {
    const src = readFileSync(join(HANDBOOK_DIR, file), "utf8");
    const checks = collectChecks(file, src);
    total += checks.length;
    it(`${file}：${checks.length} 个标记全部成立`, () => {
      const failures: string[] = [];
      for (const c of checks) {
        if (c.expr === "") {
          failures.push(`${file}:${c.line} 标记无法解析：check: ${c.raw}`);
          continue;
        }
        let v: number;
        try {
          v = evalExpr(c.expr);
        } catch (e) {
          failures.push(`${file}:${c.line} 求值失败 check: ${c.raw} — ${(e as Error).message}`);
          continue;
        }
        if (Math.abs(v - c.expected.value) > c.expected.tol) {
          failures.push(
            `${file}:${c.line} check: ${c.raw} → 实际 ${v.toFixed(6)}，期望 ${c.expected.raw}`,
          );
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it("验算标记总数不少于 80", () => {
    expect(total).toBeGreaterThanOrEqual(80);
  });
});

describe("「算一下 / 数一下 / 答案」小节数字覆盖", () => {
  for (const file of files) {
    const src = readFileSync(join(HANDBOOK_DIR, file), "utf8");
    const sections = splitSections(file, src);
    const checks = collectChecks(file, src);
    it(`${file}：强制小节内没有未标记的数字`, () => {
      const failures: string[] = [];
      for (const s of sections) {
        if (!ENFORCED_HEADING.test(s.heading)) continue;
        const inSection = checks.filter((c) => c.offset >= s.bodyStart && c.offset < s.end);
        const cover = inSection.flatMap((c) => exprNums(c.raw));
        for (const n of sectionTextNumbers(s.text)) {
          if (!cover.some((c) => Math.abs(c.value - n.value) <= n.tol)) {
            failures.push(`${file} 「${s.heading}」：数字 ${n.raw} 没有被本节的 check 覆盖`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }
});
