import { useEffect, useState, type ReactNode } from "react";
import { leakReport } from "./leaks";
import { listDecisionLogs } from "./store";
import type { Leak } from "./types";
import { InlayBar } from "../ui/InlayBar";

export interface LeakReportProps {
  onPractice: (conceptIds: string[]) => void;
}

/** 我的能力页和首页共用的近期漏洞榜。 */
export function LeakReport({ onPractice }: LeakReportProps): ReactNode {
  const [rows, setRows] = useState<Leak[] | null>(null);

  useEffect(() => {
    let alive = true;
    void listDecisionLogs()
      .then((logs) => {
        if (alive) setRows(leakReport(logs));
      })
      .catch(() => {
        if (alive) setRows([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (rows === null) {
    return <section className="learn-card learn-leak-report leak-empty" data-testid="leak-report"><span className="leak-empty-kicker">最近 14 天</span><h2>漏洞报告</h2><p>正在整理近期决策，完成一手可信对局后这里会出现第一条线索。</p></section>;
  }
  if (rows.length === 0) {
    return (
      <section className="learn-card learn-leak-report leak-empty" data-testid="leak-report">
        <span className="leak-empty-kicker">最近 14 天</span>
        <h2>漏洞报告</h2>
        <p>打 30 手或做一组快练后，这里会把最值得练的地方排在第一位。</p>
        <button type="button" className="btn btn-ghost" onClick={() => onPractice([])}>先做一组快练 <span aria-hidden="true">→</span></button>
      </section>
    );
  }
  return (
    <section className="learn-card learn-leak-report" data-testid="leak-report">
      <div className="learn-section-head">
        <div>
          <div className="learn-kicker">最近 14 天</div>
          <h2 className="learn-h2">漏洞报告</h2>
        </div>
        <span className="learn-tag">只统计 L1–L3</span>
      </div>
      <div className="learn-leak-list">
        {rows.map((row) => {
          const trend = row.trend === "better" ? "比上个窗口变好" : row.trend === "worse" ? "比上个窗口变差" : "和上个窗口持平";
          const lossTier = row.evLostBb <= 0.5 ? 0.5 : row.evLostBb <= 1 ? 1 : row.evLostBb <= 2 ? 2 : row.evLostBb <= 4 ? 4 : 8;
          return (
            <div className="learn-leak-row" key={row.conceptId} data-testid={`leak-${row.conceptId}`}>
              <div>
                <b>{row.name}</b>
                <div className="learn-wrong-meta">
                  <span>{row.decisions} 次决策</span>
                  <span>{row.mistakes} 次失误</span>
                  <span>累计约亏 {row.evLostBb.toFixed(1)} bb</span>
                  <span>平均 {row.avgLossBb.toFixed(2)} bb/决策</span>
                  <span>{trend}</span>
                </div>
                <InlayBar
                  className="leak-inlay"
                  segments={[{ label: "亏损", value: lossTier, color: "var(--vermilion)" }, { label: "其余", value: Math.max(0.5, 8 - lossTier), color: "var(--surface-3)" }]}
                  ariaLabel={`${row.name} 累计亏损 ${row.evLostBb.toFixed(1)} bb`}
                />
                <div className="learn-leak-compact">亏 {row.evLostBb.toFixed(1)}bb · {row.mistakes} 次失误</div>
              </div>
              <button type="button" className="learn-btn learn-btn-sm" onClick={() => onPractice(row.conceptIds ?? [row.conceptId])}>
                练这个
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
