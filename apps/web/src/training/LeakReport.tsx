// 漏洞榜（首页和「我的能力」共用）：亏得最多的几个局面，每个画成一张迷你牌桌，点开直接快练。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { leakReport } from "./leaks";
import { getSpot, listDecisionLogs } from "./store";
import type { DecisionLog, Leak, TrainingSpot } from "./types";
import { PokerTable } from "../table/PokerTable";
import { frameFromObservation } from "../table/frame";
import { tr } from "../i18n";
import { useLicense } from "../pro/license";
import { ProLock } from "../pro/ProLock";
import "../ui/menu.css";

export interface LeakReportProps {
  onPractice: (conceptIds: string[]) => void;
  /** 已经读好的决策日志；不传就自己读。 */
  logs?: DecisionLog[] | null;
  top?: number;
  title?: string;
}

export function LeakReport({ onPractice, logs: given, top = 3, title = tr("Leak Report · biggest EV losses", "亏得最多的局面") }: LeakReportProps): ReactNode {
  const [own, setOwn] = useState<DecisionLog[] | null>(null);
  useEffect(() => {
    if (given !== undefined) return;
    let alive = true;
    void listDecisionLogs().then((l) => alive && setOwn(l)).catch(() => alive && setOwn([]));
    return () => {
      alive = false;
    };
  }, [given]);
  const logs = given !== undefined ? given : own;
  const { pro } = useLicense();

  const leaks = useMemo<Leak[]>(
    () => (logs ? leakReport(logs, { top: top * 2 }).filter((l) => l.mistakes > 0 || l.evLostBb >= 0.05).slice(0, top) : []),
    [logs, top],
  );
  const [spots, setSpots] = useState<Record<string, TrainingSpot | null>>({});
  useEffect(() => {
    let alive = true;
    for (const leak of leaks) {
      const id = leak.sampleSpotIds[0];
      if (!id) continue;
      void getSpot(id).then((s) => alive && setSpots((prev) => (prev[leak.conceptId] !== undefined ? prev : { ...prev, [leak.conceptId]: s }))).catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [leaks]);

  if (logs === null) return null;
  const maxLost = Math.max(1, ...leaks.map((l) => l.evLostBb));
  return (
    <section className="hm-leaks" data-testid="leak-report-placeholder">
      <div className="hm-sec-h"><h3>{title}</h3><span>{leaks.length ? tr("Tap a spot to drill it", "点开直接快练") : ""}</span></div>
      {leaks.length === 0 ? (
        <button type="button" className="hm-leak-empty" data-testid="leak-report" onClick={() => onPractice([])}>
          <span>{tr("No clear leak yet. Keep drilling and your costliest spots will rank here.", "暂时没有明显漏洞。继续练习，最该练的局面会排在这里。")}</span>
          <b>{tr("Start a drill set →", "做一组快练 →")}</b>
        </button>
      ) : (
        <div className="thumbs hm-leak-grid" data-testid="leak-report">
          {(pro ? leaks : leaks.slice(0, 1)).map((leak) => {
            const spot = spots[leak.conceptId];
            const trend = leak.trend === "better" ? "↓" : leak.trend === "worse" ? "↑" : "";
            return (
              <button type="button" key={leak.conceptId} className="thumb" data-testid={`leak-${leak.conceptId}`} onClick={() => onPractice(leak.conceptIds ?? [leak.conceptId])}>
                <span className="pt-stage thumb-stage">
                  {spot ? <PokerTable frame={frameFromObservation(spot.obs)} shape="wide" mini collapseFolded /> : <span className="hm-thumb-felt" />}
                </span>
                <span className="thumb-meta hm-leak-meta">
                  <span className="hm-leak-title"><span className="thumb-name">{leak.name}</span><span className="hm-leak-go">{tr("Drill this →", "练这个 →")}</span></span>
                  <span className="hm-lossbar"><b style={{ width: `${(leak.evLostBb / maxLost) * 100}%` }} /></span>
                  <span className="hm-leak-row">
                    <span>{tr(`−${leak.evLostBb.toFixed(1)}bb EV`, `少赚 ${leak.evLostBb.toFixed(1)}bb`)} {trend}</span>
                    <span>{tr(`${leak.mistakes}/${leak.decisions} mistakes`, `${leak.mistakes}/${leak.decisions} 次失误`)}</span>
                  </span>
                </span>
              </button>
            );
          })}
          {!pro && leaks.length > 1 ? (
            <ProLock
              testId="leak-report-lock"
              title={tr(`${leaks.length - 1} more leak${leaks.length - 1 === 1 ? "" : "s"} found`, `还有 ${leaks.length - 1} 个漏洞`)}
              detail={tr("Pro shows the full Leak Report breakdown, with EV lost and mistake rate for every spot family.", "Pro 显示完整漏洞报告：每类局面的 EV 损失和失误率。")}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
