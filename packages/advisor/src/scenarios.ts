// 翻后场景清单（data/scenarios/6max-100bb.yaml）的加载与匹配。
// 与 @pp/solver 的 bet-tree 加载同款模式：Node 走 fs，浏览器走 fetch，
// 测试/Worker 用 registerScenarios 预注册或直接经 deps.scenarios 注入。
import { tr } from "@pp/i18n";
import { parse as parseYaml } from "yaml";
import type { Position6 } from "@pp/strategy";
import type { ScenarioSpec } from "./types";

interface ScenarioFile {
  scenarios?: (ScenarioSpec & { enabled?: boolean })[];
}

let registered: ScenarioSpec[] | null = null;
let loaded: Promise<ScenarioSpec[]> | null = null;

/** 预注册场景清单（浏览器/Worker/测试用）。 */
export function registerScenarios(list: ScenarioSpec[]): void {
  registered = list.slice();
  loaded = null;
}

const isNode = typeof process !== "undefined" && !!process.versions?.node;

/** 读 data/scenarios/6max-100bb.yaml（带缓存）。 */
export async function loadScenarios(): Promise<ScenarioSpec[]> {
  if (registered) return registered;
  loaded ??= (async () => {
    const url = new URL("../../../data/scenarios/6max-100bb.yaml", import.meta.url);
    let text: string;
    if (isNode) {
      const [{ readFile }, { fileURLToPath }] = await Promise.all([
        import("node:fs/promises"),
        import("node:url"),
      ]);
      text = await readFile(fileURLToPath(url), "utf8");
    } else {
      const res = await fetch(url);
      if (!res.ok) throw new Error(tr(`Failed to fetch scenarios: HTTP ${res.status}`, `fetch scenarios 失败: HTTP ${res.status}`));
      text = await res.text();
    }
    const doc = parseYaml(text) as ScenarioFile;
    return (doc.scenarios ?? [])
      .filter((s) => s.enabled !== false)
      .map(({ id, kind, pot, effectiveStack, betTree, oop, ip }) => ({
        id,
        kind,
        pot,
        effectiveStack,
        betTree,
        oop,
        ip,
      }));
  })();
  return loaded;
}

/**
 * 翻后单挑局面 → 命中的场景。
 * 匹配条件（全部满足）：
 * - kind 一致（翻前加注次数 1→srp、2→3bet）；
 * - 进攻方位置 = 场景里 action 为 "raise"/"bet" 一方的 pos；
 *   跟注方位置 = 场景里 action 为 "call" 一方的 pos；
 * - |pot − scen.pot| / scen.pot ≤ potTol 且 |effStack − scen.effectiveStack| / scen ≤ stackTol。
 * 找不到返回 null（解库未覆盖的线/筹码深度 → 调用方降级 L4）。
 */
export function matchScenario(opts: {
  scenarios: readonly ScenarioSpec[];
  kind: "srp" | "3bet";
  /** 翻前最后加注者（srp=开池者；3bet=3bet 方）。 */
  aggressorPos: Position6;
  /** 翻前最后跟注进池的一方（翻后对手）。 */
  callerPos: Position6;
  /** 翻牌圈开始时的底池与有效筹码（整数）。 */
  pot: number;
  effectiveStack: number;
  potTol?: number;
  stackTol?: number;
}): ScenarioSpec | null {
  const potTol = opts.potTol ?? 0.15;
  const stackTol = opts.stackTol ?? 0.15;
  for (const s of opts.scenarios) {
    if (s.kind !== opts.kind) continue;
    const role = (a: string) => (a === "raise" || a === "bet" ? "agg" : "call");
    const aggSide = role(s.oop.action) === "agg" ? s.oop : role(s.ip.action) === "agg" ? s.ip : null;
    const callSide = role(s.oop.action) === "call" ? s.oop : role(s.ip.action) === "call" ? s.ip : null;
    if (!aggSide || !callSide || aggSide === callSide) continue;
    if (aggSide.pos !== opts.aggressorPos || callSide.pos !== opts.callerPos) continue;
    if (Math.abs(opts.pot - s.pot) > s.pot * potTol) continue;
    if (Math.abs(opts.effectiveStack - s.effectiveStack) > s.effectiveStack * stackTol) continue;
    return s;
  }
  return null;
}
