// 数字显示（PLAN 6.5.5：simple 自然频数 / pro 百分比一位小数或精确筹码）
// 与模板渲染：{n:id} → num 段，{s:name} → 文本参数段，{t:概念id|名称} → term 段。
import { tr } from "@pp/i18n";
import type { NumberRef, TextSeg } from "./types";

function trim(x: number, digits = 2): string {
  const s = x.toFixed(digits);
  return s.replace(/\.?0+$/, "");
}

/** 单次决策 EV 损失显示：bb 与占底池百分比（不用 bb/100，bb/100 留给统计页）。 */
export function formatDecisionLoss(evLossBb: number, evLossPotPct: number): string {
  const absBb = Math.abs(evLossBb);
  const absPct = Math.abs(evLossPotPct);
  const bbStr = absBb === 0 ? "0" : absBb < 0.1 ? absBb.toFixed(2) : trim(absBb, 1);
  const sign = absBb === 0 ? "" : "−";
  const pctStr = absPct.toFixed(1);
  return tr(
    `${sign}${bbStr} bb (${pctStr}% of pot)`,
    `${sign}${bbStr} bb（底池的 ${pctStr}%）`,
  );
}

/**
 * 自然频数的分母档位：≥10% 用 10，<10% 用 100。
 * 「10 次里约 0.2 次」这类小数没法读，换大分母。
 */
export function probDenominator(p: number): number {
  return p >= 0.1 ? 10 : 100;
}

/** 一组概率放到同一句话里比较时的公共分母：最小值决定档位，两边不用换算。 */
export function sharedDenominator(values: readonly number[]): number {
  return probDenominator(Math.min(...values));
}

/**
 * 自然频数文案。short=false →「10 次里约 3 次」；short=true →「3 次」。
 * 分母为 100 且不足一次时写「不到 100 次里 1 次」（short 时「不到 1 次」）。
 */
export function naturalFreq(p: number, denominator: number, short = false): string {
  const n = p * denominator;
  if (n <= 0) return tr("0 times", "0 次"); // 恰好 0 是「从不」，不是「不到 1 次」
  if (n < 1) {
    return short
      ? tr("<1", "不到 1 次")
      : tr(`less than 1 in ${denominator}`, `不到 ${denominator} 次里 1 次`);
  }
  const rounded = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  return short
    ? tr(rounded, `${rounded} 次`)
    : tr(`about ${rounded} in ${denominator}`, `${denominator} 次里约 ${rounded} 次`);
}

/** 单个数字的显示规则（按 unit）。 */
export function numberDisplay(value: number, unit: NumberRef["unit"]): NumberRef["display"] {
  switch (unit) {
    case "prob":
      return {
        simple: naturalFreq(value, probDenominator(value)),
        pro: `${(value * 100).toFixed(1)}%`,
      };
    case "probShort":
      // 概率简写：比较式右项等不想重复"10 次里约"的位置（"…> 3 次" / "…> 30.0%"）
      return { simple: naturalFreq(value, probDenominator(value), true), pro: `${(value * 100).toFixed(1)}%` };
    case "chips": {
      // +0 抹掉 -0：EV 恰为 0 或 -0.0x 时不显示「-0」
      const r = (Math.abs(value - Math.round(value)) < 0.005 ? Math.round(value) : Math.round(value * 10) / 10) + 0;
      const s = r.toLocaleString("en-US");
      return { simple: s, pro: s };
    }
    case "bb": {
      const s = `${trim(value)} bb`;
      return { simple: s, pro: `${value.toFixed(2)} bb` };
    }
    case "bb100":
      return {
        simple: tr(`${trim(value)} bb lost per 100 hands`, `每 100 手多输 ${trim(value)} bb`),
        pro: `${value.toFixed(1)} bb/100`,
      };
    case "count": {
      const near = Math.abs(value - Math.round(value)) < 0.005;
      return { simple: near ? String(Math.round(value)) : value.toFixed(1), pro: trim(value) };
    }
    case "potPct":
      return {
        simple: tr(`about ${trim(value, 1)}% of pot`, `底池的约 ${trim(value, 1)}%`),
        pro: `${value.toFixed(1)}%`,
      };
  }
}

export function makeNum(
  id: string,
  unit: NumberRef["unit"],
  value: number,
  source: string,
  formula?: string,
  substituted?: string,
): NumberRef {
  const n: NumberRef = { id, value, unit, display: numberDisplay(value, unit), source };
  if (formula !== undefined) n.formula = formula;
  if (substituted !== undefined) n.substituted = substituted;
  return n;
}

/** numbers 收集器：add 返回 NumberRef 并登记，保证模板引用的 id 都在 numbers 里。 */
export class NumberBag {
  readonly map: Record<string, NumberRef> = {};
  readonly displayBigBlind: number | null;

  constructor(displayBigBlind?: number) {
    this.displayBigBlind = displayBigBlind !== undefined && displayBigBlind > 0 ? displayBigBlind : null;
  }

  add(
    id: string,
    unit: NumberRef["unit"],
    value: number,
    source: string,
    formula?: string,
    substituted?: string,
  ): NumberRef {
    const n = makeNum(id, unit, value, source, formula, substituted);
    if (unit === "chips" && this.displayBigBlind !== null) {
      const bb = value / this.displayBigBlind;
      const text = `${Math.abs(bb - Math.round(bb)) < 0.005 ? Math.round(bb) : bb.toFixed(1)}bb`;
      n.display = { simple: text, pro: text };
    }
    this.map[id] = n;
    return n;
  }
  has(id: string): boolean {
    return id in this.map;
  }
  /**
   * 把一组概率数字绑到同一分母（最小值决定 10/100 档），
   * 比较句两边不用换算；prob 出整句、probShort 只出「X 次」。id 不存在的跳过。
   */
  pairProb(ids: readonly string[]): void {
    const refs = ids
      .map((id) => this.map[id])
      .filter(
        (n): n is NumberRef =>
          n !== undefined && (n.unit === "prob" || n.unit === "probShort"),
      );
    if (refs.length < 2) return;
    const d = sharedDenominator(refs.map((r) => r.value));
    for (const r of refs) {
      r.display = { ...r.display, simple: naturalFreq(r.value, d, r.unit === "probShort") };
    }
  }
}

export interface RenderCtx {
  numbers: Record<string, NumberRef>;
  params: Record<string, string>;
  /** 手册里的合法概念 id（校验模板拼写）。 */
  conceptIds: Set<string>;
  /** 用户已学过的概念（knownConcepts）：没学过的术语退化为纯文本。 */
  known: Set<string>;
}

const PLACEHOLDER = /\{([nst]):([^{}]+)\}/g;

/**
 * 模板 → TextSeg[]。
 * - {n:id}  必须已登记在 numbers（否则抛错——所有出现的数字必须可点开）。
 * - {s:name} 必须在 params（文本参数：动作名、牌面短语等）。
 * - {t:cid|name} 概念 cid 必须在手册 id 集里；knownConcepts 含它 → term 段（UI 可点链接），
 *   否则 → 纯文本段（模板本身已用白话先讲、句尾才点名术语）。
 */
export function renderSegs(tpl: string, ctx: RenderCtx): TextSeg[] {
  const segs: TextSeg[] = [];
  let last = 0;
  for (const m of tpl.matchAll(PLACEHOLDER)) {
    const idx = m.index ?? 0;
    if (idx > last) segs.push({ t: "text", text: tpl.slice(last, idx) });
    const body = m[2]!;
    switch (m[1]) {
      case "n": {
        if (!(body in ctx.numbers)) {
          throw new Error(`explain 模板引用未登记数字 {n:${body}}：${tpl}`);
        }
        segs.push({ t: "num", id: body });
        break;
      }
      case "s": {
        const v = ctx.params[body];
        if (v === undefined) throw new Error(`explain 模板缺参数 {s:${body}}：${tpl}`);
        segs.push({ t: "text", text: v });
        break;
      }
      case "t": {
        const bar = body.indexOf("|");
        const cid = bar >= 0 ? body.slice(0, bar) : body;
        const name = bar >= 0 ? body.slice(bar + 1) : cid;
        if (!ctx.conceptIds.has(cid)) {
          throw new Error(`explain 模板术语不在 concepts.yaml：{t:${body}}`);
        }
        if (ctx.known.has(cid)) segs.push({ t: "term", conceptId: cid, text: name });
        else segs.push({ t: "text", text: tr(`"${name}"`, `「${name}」`) });
        break;
      }
    }
    last = idx + m[0].length;
  }
  if (last < tpl.length) segs.push({ t: "text", text: tpl.slice(last) });
  return segs;
}

/** 把 TextSeg[] 摊平成纯文本（测试 / 日志用）。 */
export function segsToText(segs: readonly TextSeg[], numbers: Record<string, NumberRef>, mode: "simple" | "pro" = "simple"): string {
  return segs
    .map((s) => {
      if (s.t === "text") return s.text;
      if (s.t === "term") return s.text;
      const n = numbers[s.id];
      return n ? n.display[mode] : `[?${s.id}]`;
    })
    .join("");
}
