// 数字显示（PLAN 6.5.5：simple 自然频数 / pro 百分比一位小数或精确筹码）
// 与模板渲染：{n:id} → num 段，{s:name} → 文本参数段，{t:概念id|名称} → term 段。
import type { NumberRef, TextSeg } from "./types";

function trim(x: number, digits = 2): string {
  const s = x.toFixed(digits);
  return s.replace(/\.?0+$/, "");
}

/** 单个数字的显示规则（按 unit）。 */
export function numberDisplay(value: number, unit: NumberRef["unit"]): NumberRef["display"] {
  switch (unit) {
    case "prob": {
      const n = value * 10;
      const rounded = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
      return {
        simple: `10 次里约 ${rounded} 次`,
        pro: `${(value * 100).toFixed(1)}%`,
      };
    }
    case "probShort": {
      // 概率简写：比较式右项等不想重复"10 次里约"的位置（"…> 3 次" / "…> 30.0%"）
      const n = value * 10;
      const rounded = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
      return { simple: `${rounded} 次`, pro: `${(value * 100).toFixed(1)}%` };
    }
    case "chips": {
      const r = Math.abs(value - Math.round(value)) < 0.005 ? Math.round(value) : Math.round(value * 10) / 10;
      const s = r.toLocaleString("en-US");
      return { simple: s, pro: s };
    }
    case "bb": {
      const s = `${trim(value)} bb`;
      return { simple: s, pro: `${value.toFixed(2)} bb` };
    }
    case "bb100":
      return {
        simple: `每 100 手多输 ${trim(value)} bb`,
        pro: `${value.toFixed(1)} bb/100`,
      };
    case "count": {
      const near = Math.abs(value - Math.round(value)) < 0.005;
      return { simple: near ? String(Math.round(value)) : value.toFixed(1), pro: trim(value) };
    }
    case "potPct":
      return { simple: `底池的约 ${trim(value, 1)}%`, pro: `${value.toFixed(1)}%` };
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
  add(
    id: string,
    unit: NumberRef["unit"],
    value: number,
    source: string,
    formula?: string,
    substituted?: string,
  ): NumberRef {
    const n = makeNum(id, unit, value, source, formula, substituted);
    this.map[id] = n;
    return n;
  }
  has(id: string): boolean {
    return id in this.map;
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
        else segs.push({ t: "text", text: `「${name}」` });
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
