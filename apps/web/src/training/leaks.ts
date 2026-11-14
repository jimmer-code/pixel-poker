// 漏洞报告是纯函数：只读取已完成的 DecisionLog，不触碰存储或 UI。
import { conceptAncestors } from "@pp/coach";
import { CONCEPTS, conceptName } from "../learn/curriculum";
import type { DecisionLog, Leak } from "./types";

const DAY_MS = 86_400_000;

/**
 * L1 翻前表只有频率，没有 EV。为了让统一榜单仍然可解释，采用保守的固定 bb 当量：
 * 一次 mistake 记 0.5bb，一次 blunder 记 1.5bb；best/ok 记 0。
 * 这只用于排序和趋势提示，不冒充求解器 EV，代码和 UI 都明确标成累计亏损估算。
 */
function conservativeLoss(log: DecisionLog): number {
  if (log.evLossBb !== null && Number.isFinite(log.evLossBb)) return Math.max(0, log.evLossBb);
  if (log.grade === "blunder") return 1.5;
  if (log.grade === "mistake") return 0.5;
  return 0;
}

/** 把叶子概念提升到根下第二层，避免报告被花色/位置叶子淹没。 */
function aggregateConcept(id: string): string {
  const path = conceptAncestors(CONCEPTS, id);
  if (path.length === 0) return id;
  return path[Math.min(1, path.length - 1)]!.id;
}

function namesFor(id: string): string {
  return conceptName(id) === id ? "其他训练概念" : conceptName(id);
}

function inWindow(log: DecisionLog, start: number, end: number): boolean {
  return log.at >= start && log.at <= end && (log.source === "L1" || log.source === "L2" || log.source === "L3");
}

function aggregate(logs: readonly DecisionLog[], start: number, end: number): Map<string, Leak> {
  const map = new Map<string, Leak>();
  for (const log of logs) {
    if (!inWindow(log, start, end)) continue;
    const ids = new Set(log.conceptIds.map(aggregateConcept));
    for (const conceptId of ids) {
      const prev = map.get(conceptId) ?? {
        conceptId,
        name: namesFor(conceptId),
        decisions: 0,
        mistakes: 0,
        evLostBb: 0,
        avgLossBb: 0,
        sampleSpotIds: [],
      };
      const loss = conservativeLoss(log);
      prev.decisions += 1;
      if (log.grade === "mistake" || log.grade === "blunder") {
        prev.mistakes += 1;
        prev.evLostBb += loss;
        if (prev.sampleSpotIds.length < 5) prev.sampleSpotIds.push(log.spotId);
      }
      prev.avgLossBb = prev.decisions > 0 ? prev.evLostBb / prev.decisions : 0;
      map.set(conceptId, prev);
    }
  }
  return map;
}

/** 统计窗口内亏损最多的概念；默认最近 14 天、前 3 项。 */
export function leakReport(
  logs: DecisionLog[],
  opts: { now?: number; windowDays?: number; top?: number } = {},
): Leak[] {
  const now = opts.now ?? Date.now();
  const days = opts.windowDays ?? 14;
  const windowMs = Math.max(0, days) * DAY_MS;
  const current = aggregate(logs, now - windowMs, now);
  const previous = aggregate(logs, now - windowMs * 2, now - windowMs);
  const rows = [...current.values()];
  rows.sort((a, b) => b.evLostBb - a.evLostBb || b.mistakes - a.mistakes || b.decisions - a.decisions || a.conceptId.localeCompare(b.conceptId));
  const top = opts.top ?? 3;
  return rows.slice(0, Math.max(0, top)).map((row) => {
    const old = previous.get(row.conceptId);
    return {
      ...row,
      previousEvLostBb: old?.evLostBb ?? 0,
      trend: row.evLostBb < (old?.evLostBb ?? 0) ? "better" : row.evLostBb > (old?.evLostBb ?? 0) ? "worse" : "same",
    };
  });
}
