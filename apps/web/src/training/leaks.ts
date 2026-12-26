// 漏洞报告是纯函数：只读取已完成的 DecisionLog，不触碰存储或 UI。
import type { DecisionLog, Leak } from "./types";
import { tr } from "../i18n";

const DAY_MS = 86_400_000;

/**
 * 一个决策只进入一个桶，优先选择最具体、用户可以直接拿去练的主题。
 * 翻前按 RFI/盲防/面对加注分组；翻后按 c-bet、街道和河牌抓诈分组。
 * L4 已在窗口过滤前排除，因此多人底池不会成为漏洞榜的一行。
 */
interface Bucket {
  id: string;
  name: string;
  conceptIds: string[];
}

function has(ids: ReadonlySet<string>, ...values: string[]): boolean {
  return values.some((id) => ids.has(id));
}

function preflopBucket(ids: ReadonlySet<string>): Bucket {
  const position = ["UTG", "HJ", "CO", "BTN", "SB"].find((pos) => ids.has(`preflop.rfi.${pos}`));
  if (position) return { id: `preflop.rfi.${position}`, name: tr(`${position} open raise`, `${position} 开池`), conceptIds: [`preflop.rfi.${position}`] };
  if (ids.has("preflop.bb-defense")) return { id: "preflop.bb-defense", name: tr("Big blind defense", "大盲防守"), conceptIds: ["preflop.bb-defense"] };
  if (has(ids, "preflop.vs4bet", "preflop.vs5bet", "preflop.4bet")) {
    return { id: "preflop.vs4bet", name: tr("Facing 4-bet and up", "面对 4bet 及以上"), conceptIds: ["preflop.vs4bet"] };
  }
  if (has(ids, "preflop.vs3bet", "preflop.3bet")) return { id: "preflop.vs3bet", name: tr("Facing a 3-bet", "面对 3bet"), conceptIds: ["preflop.vs3bet"] };
  if (ids.has("preflop.vs-rfi")) return { id: "preflop.vs-rfi", name: tr("Facing an open raise", "面对开池"), conceptIds: ["preflop.vs-rfi"] };
  if (ids.has("preflop.rfi")) return { id: "preflop.rfi", name: tr("Open raise (RFI)", "开池（RFI）"), conceptIds: ["preflop.rfi"] };
  return { id: "preflop", name: tr("Preflop: limped & multiway pots", "翻前：溜入与多人底池"), conceptIds: ["preflop"] };
}

function bucketOf(log: DecisionLog): Bucket {
  const ids = new Set(log.conceptIds);
  if (log.street === "preflop") return preflopBucket(ids);
  if (log.street === "flop") {
    if (ids.has("flop.cbet.dry")) return { id: "flop.cbet.dry", name: tr("Flop c-bet (dry board)", "翻牌持续下注（干燥）"), conceptIds: ["flop.cbet.dry"] };
    if (ids.has("flop.cbet.wet")) return { id: "flop.cbet.wet", name: tr("Flop c-bet (wet board)", "翻牌持续下注（湿润）"), conceptIds: ["flop.cbet.wet"] };
    if (ids.has("flop.vs-cbet")) return { id: "flop.vs-cbet", name: tr("Facing a c-bet", "面对持续下注"), conceptIds: ["flop.vs-cbet"] };
    return { id: "flop", name: tr("Flop: checked-to & probe spots", "翻牌：被过牌与试探下注"), conceptIds: ["flop"] };
  }
  if (log.street === "turn") return { id: "turn", name: tr("Turn", "转牌"), conceptIds: ["turn"] };
  if (ids.has("river.bluffcatch")) return { id: "river.bluffcatch", name: tr("River bluff-catching", "河牌面对下注（抓诈）"), conceptIds: ["river.bluffcatch"] };
  // 河牌没有面对下注 = 自己决定下不下：价值下注与诈唬（P2-5：原来叫「河牌其他」太含糊）。
  return { id: "river", name: tr("River: value bets & bluffs", "河牌：价值下注与诈唬"), conceptIds: ["river"] };
}

/**
 * L1 翻前表只有频率，没有 EV。为了让统一榜单仍然可解释，采用保守的固定 bb 当量：
 * 一次 mistake 记 0.5bb，一次 blunder 记 1.5bb；best/ok 记 0。
 * 这只用于排序和趋势提示，不冒充求解器 EV。
 */
function conservativeLoss(log: DecisionLog): number {
  if (log.evLossBb !== null && Number.isFinite(log.evLossBb)) return Math.max(0, log.evLossBb);
  if (log.grade === "blunder") return 1.5;
  if (log.grade === "mistake") return 0.5;
  return 0;
}

function inWindow(log: DecisionLog, start: number, end: number): boolean {
  return (
    log.at >= start &&
    log.at <= end &&
    log.grade !== "ungraded" &&
    (log.source === "L1" || log.source === "L2" || log.source === "L3")
  );
}

function aggregate(logs: readonly DecisionLog[], start: number, end: number): Map<string, Leak> {
  const map = new Map<string, Leak>();
  for (const log of logs) {
    if (!inWindow(log, start, end)) continue;
    const bucket = bucketOf(log);
    const prev = map.get(bucket.id) ?? {
      conceptId: bucket.id,
      name: bucket.name,
      conceptIds: bucket.conceptIds,
      decisions: 0,
      mistakes: 0,
      evLostBb: 0,
      avgLossBb: 0,
      sampleSpotIds: [],
    };
    prev.decisions += 1;
    if (log.grade === "mistake" || log.grade === "blunder") {
      prev.mistakes += 1;
      prev.evLostBb += conservativeLoss(log);
      if (prev.sampleSpotIds.length < 5) prev.sampleSpotIds.push(log.spotId);
    }
    prev.avgLossBb = prev.decisions > 0 ? prev.evLostBb / prev.decisions : 0;
    map.set(bucket.id, prev);
  }
  return map;
}

/** 统计窗口内亏损最多的单一漏洞桶；默认最近 14 天、前 3 项。 */
export function leakReport(
  logs: DecisionLog[],
  opts: { now?: number; windowDays?: number; top?: number } = {},
): Leak[] {
  const now = opts.now ?? Date.now();
  const windowMs = Math.max(0, opts.windowDays ?? 14) * DAY_MS;
  const current = aggregate(logs, now - windowMs, now);
  const previous = aggregate(logs, now - windowMs * 2, now - windowMs);
  const rows = [...current.values()];
  rows.sort((a, b) => b.evLostBb - a.evLostBb || b.mistakes - a.mistakes || b.decisions - a.decisions || a.conceptId.localeCompare(b.conceptId));
  return rows.slice(0, Math.max(0, opts.top ?? 3)).map((row) => {
    const old = previous.get(row.conceptId);
    return {
      ...row,
      previousEvLostBb: old?.evLostBb ?? 0,
      trend: row.evLostBb < (old?.evLostBb ?? 0) ? "better" : row.evLostBb > (old?.evLostBb ?? 0) ? "worse" : "same",
    };
  });
}
