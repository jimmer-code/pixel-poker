// 错题本：全部错题列表、今日待复习徽章、按 SM-2 排程复习。
// 复习时用题目里存的 kind / difficulty / seed 重建同一道题，判分后
// qualityOfDrill → review()，显示下次复习时间。
import { useEffect, useState, type ReactNode } from "react";
import {
  dueItems,
  wrongItems,
  type ProgressState,
  type WrongItem,
} from "@pp/progress";
import type { GradeResult } from "@pp/drills";
import { DrillRunner } from "./drills/DrillRunner";
import { parseDrillRef, rebuildDrill } from "./drills/session";
import type { LiveDrill, Mode } from "./types";
import { conceptNames } from "./curriculum";
import { dueText, shortDate } from "./format";
import { getSpot, listDecisionLogs } from "../training/store";
import type { DecisionLog, TrainingSpot } from "../training/types";

export interface ReviewOutcome {
  dueAt: number;
  intervalDays: number;
  ef: number;
  reps: number;
}

export interface WrongbookProps {
  state: ProgressState;
  mode: Mode;
  e2e: boolean;
  onReview: (item: WrongItem, live: LiveDrill, result: GradeResult) => ReviewOutcome | null;
  /** T-37 接快练；没有接线时实战错题仍展示，但不显示按钮。 */
  onPracticeSpots?: (spotIds: string[]) => void;
}

interface TableWrong {
  log: DecisionLog;
  spot: TrainingSpot;
  dueAt: number;
}

interface ReviewSession {
  queue: WrongItem[];
  index: number;
  live: LiveDrill | null;
  schedule: ReviewOutcome | null;
  answered: number;
  correct: number;
  error: string | null;
}

export function Wrongbook({ state, mode, e2e, onReview, onPracticeSpots }: WrongbookProps): ReactNode {
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [tableWrong, setTableWrong] = useState<TableWrong[]>([]);
  const now = Date.now();
  const items = wrongItems(state);
  const due = dueItems(state, now);

  useEffect(() => {
    let alive = true;
    void listDecisionLogs()
      .then(async (logs) => {
        const candidates = logs.filter(
          (log) => log.kind === "table" && (log.grade === "mistake" || log.grade === "blunder") && log.source !== "L4",
        );
        const rows = await Promise.all(
          candidates.map(async (log) => {
            const spot = await getSpot(log.spotId);
            if (!spot) return null;
            const item = state.wrongbook.items.find(
              (entry) => entry.ref === spot.id || entry.ref.startsWith(`${spot.id}#`),
            );
            return { log, spot, dueAt: item?.dueAt ?? log.at } satisfies TableWrong;
          }),
        );
        if (alive) setTableWrong(rows.filter((row): row is TableWrong => row !== null).sort((a, b) => a.dueAt - b.dueAt));
      })
      .catch(() => {
        if (alive) setTableWrong([]);
      });
    return () => {
      alive = false;
    };
  }, [state.wrongbook.items]);

  function openItem(item: WrongItem, queue: WrongItem[]): void {
    const ref = parseDrillRef(item.ref);
    if (!ref) {
      setSession({
        queue,
        index: 0,
        live: null,
        schedule: null,
        answered: 0,
        correct: 0,
        error: "这道错题不是训练场题目（可能来自实战复盘），暂不支持在这里复习。",
      });
      return;
    }
    try {
      const live = rebuildDrill(ref);
      setSession({ queue, index: 0, live, schedule: null, answered: 0, correct: 0, error: null });
    } catch (err) {
      setSession({
        queue,
        index: 0,
        live: null,
        schedule: null,
        answered: 0,
        correct: 0,
        error: `重建题目失败：${(err as Error).message}`,
      });
    }
  }

  function startReview(): void {
    const queue = due.length > 0 ? due : items;
    if (queue.length === 0) return;
    openItem(queue[0] as WrongItem, queue);
  }

  function handleGraded(_live: LiveDrill, _answer: number, result: GradeResult): void {
    if (!session || !session.live) return;
    const item = session.queue[session.index];
    if (!item) return;
    const outcome = onReview(item, session.live, result);
    setSession({
      ...session,
      schedule: outcome,
      answered: session.answered + 1,
      correct: session.correct + (result.correct ? 1 : 0),
    });
  }

  function nextReview(): void {
    if (!session) return;
    const nextIndex = session.index + 1;
    if (nextIndex >= session.queue.length) {
      setSession(null);
      return;
    }
    const item = session.queue[nextIndex];
    if (!item) {
      setSession(null);
      return;
    }
    const ref = parseDrillRef(item.ref);
    if (!ref) {
      setSession({ ...session, index: nextIndex, live: null, schedule: null, error: "这道错题暂不支持复习。" });
      return;
    }
    try {
      setSession({
        ...session,
        index: nextIndex,
        live: rebuildDrill(ref),
        schedule: null,
        error: null,
      });
    } catch (err) {
      setSession({ ...session, index: nextIndex, live: null, schedule: null, error: `重建题目失败：${(err as Error).message}` });
    }
  }

  // ── 复习进行中 ───────────────────────────────────────────
  if (session) {
    const item = session.queue[session.index];
    if (session.live && item) {
      return (
        <div className="learn-wrongbook" data-testid="review-session">
          <div className="learn-section-head">
            <div>
              <div className="learn-kicker">错题复习 · 第 {session.index + 1} / {session.queue.length} 题</div>
              <h2 className="learn-h2">{conceptNames(item.conceptIds).join("、") || "错题复习"}</h2>
            </div>
            <button type="button" className="learn-btn learn-btn-ghost" data-testid="review-exit" onClick={() => setSession(null)}>
              结束复习
            </button>
          </div>
          <DrillRunner
            key={`${item.id}:${session.index}`}
            live={session.live}
            mode={mode}
            e2e={e2e}
            onGraded={handleGraded}
            onNext={nextReview}
            nextLabel={session.index + 1 >= session.queue.length ? "完成复习" : "下一题"}
            extra={
              session.schedule ? (
                <div className="learn-schedule" data-testid="review-schedule">
                  <b>下次复习：{dueText(session.schedule.dueAt)}</b>
                  <span>
                    间隔 {session.schedule.intervalDays} 天 · EF {session.schedule.ef.toFixed(2)} · 连续答对{" "}
                    {session.schedule.reps} 次
                  </span>
                </div>
              ) : null
            }
          />
          <p className="learn-muted">
            本轮已复习 {session.answered} 题，答对 {session.correct} 题。答错的题会回到「明天」再练。
          </p>
        </div>
      );
    }
    return (
      <div className="learn-card">
        {session.error ? <p className="learn-error">{session.error}</p> : null}
        <div className="learn-row-actions">
          <button type="button" className="learn-btn" onClick={nextReview}>
            下一题
          </button>
          <button type="button" className="learn-btn learn-btn-primary" onClick={() => setSession(null)}>
            返回错题本
          </button>
        </div>
      </div>
    );
  }

  // ── 列表 ────────────────────────────────────────────────
  return (
    <div className="learn-wrongbook" data-testid="wrongbook">
      <div className="learn-section-head">
        <div>
          <h2 className="learn-h2">错题本</h2>
          <p className="learn-sub">
            做错的训练题自动进来，按 SM-2 间隔重复安排复习。今天该复习{" "}
            <b data-testid="wrong-due">{due.length}</b> 题。
          </p>
        </div>
        <button
          type="button"
          className="learn-btn learn-btn-primary"
          data-testid="review-start"
          disabled={items.length === 0}
          onClick={startReview}
        >
          {due.length > 0 ? `开始复习（${due.length}）` : "提前复习"}
        </button>
      </div>

      {items.length === 0 && tableWrong.length === 0 ? (
        <div className="learn-empty" data-testid="wrongbook-empty">
          <b>错题本是空的</b>
          <p>去训练场做几题；答错的题会自动出现，并按「明天 → 6 天后 → 更久」安排复习。</p>
        </div>
      ) : (
        <ul className="learn-wrong-list">
          {items.map((item) => {
            const isDue = item.dueAt <= now;
            return (
              <li key={item.id} className="learn-wrong-item" data-testid={`wrong-item-${item.id}`}>
                <div className="learn-wrong-main">
                  <div className="learn-wrong-title">
                    <b>{conceptNames(item.conceptIds).join("、") || item.ref}</b>
                    <span className={`learn-badge ${isDue ? "due" : "later"}`}>{isDue ? "待复习" : "已排程"}</span>
                  </div>
                  <div className="learn-wrong-meta">
                    <span>{item.kind === "drill" ? "训练题" : "实战决策"}</span>
                    <span>加入 {shortDate(item.addedAt)}</span>
                    <span>复习 {item.reps} 次</span>
                    <span>EF {item.ef.toFixed(2)}</span>
                    <span>间隔 {item.intervalDays} 天</span>
                  </div>
                  <div className="learn-wrong-due">
                    下次复习：{dueText(item.dueAt, now)}
                    {item.lastReviewAt !== null ? ` · 上次 ${shortDate(item.lastReviewAt)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="learn-btn learn-btn-sm"
                  data-testid={`review-item-${item.id}`}
                  onClick={() => openItem(item, [item])}
                >
                  {isDue ? "复习" : "提前复习"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {tableWrong.length > 0 ? (
        <section className="learn-card learn-table-wrong" data-testid="table-wrongbook">
          <div className="learn-section-head">
            <div>
              <div className="learn-kicker">实战决策</div>
              <h3 className="learn-h2">实战错题</h3>
            </div>
            <span className="learn-tag">按到期时间</span>
          </div>
          <ul className="learn-wrong-list">
            {tableWrong.map(({ log, spot, dueAt }) => (
              <li key={spot.id} className="learn-wrong-item" data-testid={`table-wrong-${spot.id}`}>
                <div className="learn-wrong-main">
                  <div className="learn-wrong-title">
                    <b>{spot.label}</b>
                    <span className={`learn-badge ${dueAt <= now ? "due" : "later"}`}>{dueAt <= now ? "待复习" : "已排程"}</span>
                  </div>
                  <div className="learn-wrong-meta">
                    <span>{log.source}</span>
                    <span>{log.grade === "blunder" ? "大错" : "失误"}</span>
                    <span>亏损 {log.evLossBb === null ? "约 0.5 bb 当量" : `${log.evLossBb.toFixed(2)} bb`}</span>
                    <span>到期 {dueText(dueAt, now)}</span>
                  </div>
                </div>
                {onPracticeSpots ? (
                  <button type="button" className="learn-btn learn-btn-sm" onClick={() => onPracticeSpots([spot.id])}>
                    重练
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="learn-foot-note">
        排程规则：答对 q≥3 → 间隔 1 天、6 天，之后按上次间隔 × EF 增长；答错 q&lt;3 → 回到 1 天后。
      </p>
    </div>
  );
}
