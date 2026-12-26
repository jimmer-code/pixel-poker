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
import { GRADE_TEXT, PokerTable } from "../table/PokerTable";
import { frameFromObservation } from "../table/frame";
import { tr } from "../i18n";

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
  /** 免费版：只读预览前 N 条（看得到错在哪，重练要 Pro；P1-11）。 */
  preview?: number;
}

interface TableWrong {
  log: DecisionLog | null;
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

export function Wrongbook({ state, mode, e2e, onReview, onPracticeSpots: practice, preview }: WrongbookProps): ReactNode {
  const readOnly = preview !== undefined;
  const onPracticeSpots = readOnly ? undefined : practice;
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [tableWrong, setTableWrong] = useState<TableWrong[]>([]);
  const now = Date.now();
  // 训练场题目（能按 seed 重建）在这里复习；有局面的错题画成牌桌，回快练重做。
  const items = wrongItems(state).filter((item) => parseDrillRef(item.ref) !== null);
  const due = dueItems(state, now).filter((item) => parseDrillRef(item.ref) !== null);

  useEffect(() => {
    let alive = true;
    void listDecisionLogs()
      .then(async (logs) => {
        // 有局面的错题：实战里的失误，加上快练（ref 是局面 id）进来的错题。
        const bySpot = new Map<string, { log: DecisionLog | null; dueAt: number }>();
        for (const log of logs) {
          if (log.kind !== "table" || (log.grade !== "mistake" && log.grade !== "blunder") || log.source === "L4") continue;
          const item = state.wrongbook.items.find((entry) => entry.ref === log.spotId || entry.ref.startsWith(`${log.spotId}#`));
          bySpot.set(log.spotId, { log, dueAt: item?.dueAt ?? log.at });
        }
        for (const item of state.wrongbook.items) {
          if (parseDrillRef(item.ref)) continue;
          const spotId = item.ref.split("#")[0] ?? item.ref;
          const prev = bySpot.get(spotId);
          const log = prev?.log ?? [...logs].reverse().find((l) => l.spotId === spotId) ?? null;
          bySpot.set(spotId, { log, dueAt: item.dueAt });
        }
        const rows = await Promise.all(
          [...bySpot.entries()].map(async ([spotId, row]) => {
            const spot = await getSpot(spotId);
            return spot ? ({ log: row.log, spot, dueAt: row.dueAt } satisfies TableWrong) : null;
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
        error: tr("This mistake isn't a Drill Arena spot (it may come from a table hand), so it can't be reviewed here yet.", "这道错题不是训练场题目（可能来自实战复盘），暂不支持在这里复习。"),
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
        error: tr(`Couldn't rebuild this spot: ${(err as Error).message}`, `重建题目失败：${(err as Error).message}`),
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
      setSession({ ...session, index: nextIndex, live: null, schedule: null, error: tr("This mistake can't be reviewed yet.", "这道错题暂不支持复习。") });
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
      setSession({ ...session, index: nextIndex, live: null, schedule: null, error: tr(`Couldn't rebuild this spot: ${(err as Error).message}`, `重建题目失败：${(err as Error).message}`) });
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
              <div className="learn-kicker">{tr(`Review · ${session.index + 1} of ${session.queue.length}`, `错题复习 · 第 ${session.index + 1} / ${session.queue.length} 题`)}</div>
              <h2 className="learn-h2">{conceptNames(item.conceptIds).join(tr(", ", "、")) || tr("Review", "错题复习")}</h2>
            </div>
            <button type="button" className="learn-btn learn-btn-ghost" data-testid="review-exit" onClick={() => setSession(null)}>
              {tr("End review", "结束复习")}
            </button>
          </div>
          <DrillRunner
            key={`${item.id}:${session.index}`}
            live={session.live}
            mode={mode}
            e2e={e2e}
            onGraded={handleGraded}
            onNext={nextReview}
            nextLabel={session.index + 1 >= session.queue.length ? tr("Finish review", "完成复习") : tr("Next", "下一题")}
            extra={
              session.schedule ? (
                <div className="learn-schedule" data-testid="review-schedule">
                  <b>{tr("Next review: ", "下次复习：")}{dueText(session.schedule.dueAt)}</b>
                  <span>
                    {tr(
                      `Interval ${session.schedule.intervalDays} days · EF ${session.schedule.ef.toFixed(2)} · ${session.schedule.reps} correct in a row`,
                      `间隔 ${session.schedule.intervalDays} 天 · EF ${session.schedule.ef.toFixed(2)} · 连续答对 ${session.schedule.reps} 次`,
                    )}
                  </span>
                </div>
              ) : null
            }
          />
          <p className="learn-muted">
            {tr(
              `Reviewed ${session.answered} this round, ${session.correct} correct. Misses come back tomorrow.`,
              `本轮已复习 ${session.answered} 题，答对 ${session.correct} 题。答错的题会回到「明天」再练。`,
            )}
          </p>
        </div>
      );
    }
    return (
      <div className="learn-card">
        {session.error ? <p className="learn-error">{session.error}</p> : null}
        <div className="learn-row-actions">
          <button type="button" className="learn-btn" onClick={nextReview}>
            {tr("Next", "下一题")}
          </button>
          <button type="button" className="learn-btn learn-btn-primary" onClick={() => setSession(null)}>
            {tr("Back to Mistake Notebook", "返回错题本")}
          </button>
        </div>
      </div>
    );
  }

  // ── 列表：实战错题画成迷你牌桌，训练题错题是一行一题 ─────────────────
  const tableDue = tableWrong.filter((row) => row.dueAt <= now).length;
  const tableShown = readOnly ? tableWrong.slice(0, preview) : tableWrong;
  const itemsShown = readOnly ? items.slice(0, Math.max(0, preview - tableShown.length)) : items;
  return (
    <div className="wb" data-testid="wrongbook">
      <header className="wb-head">
        <div className="wb-count">
          <b data-testid="wrong-due">{due.length + tableDue}</b>
          <span>{tr("due for review", "题待复习")}</span>
        </div>
        <span className="bar-sp" />
        {tableWrong.length > 0 && onPracticeSpots ? (
          <button type="button" className={`ap-chip${items.length === 0 ? " is-on" : ""}`} data-testid="table-wrong-all" onClick={() => onPracticeSpots(tableWrong.map((row) => row.spot.id))}>
            {tr("Re-drill all", "全部再做一遍")}
          </button>
        ) : null}
        {items.length > 0 && !readOnly ? (
          <button type="button" className="ap-chip is-on" data-testid="review-start" onClick={startReview}>
            {due.length > 0 ? tr(`Review drills (${due.length})`, `复习训练题（${due.length}）`) : tr("Review drills early", "提前复习训练题")}
          </button>
        ) : null}
      </header>

      {items.length === 0 && tableWrong.length === 0 ? (
        <div className="wb-empty" data-testid="wrongbook-empty">
          <span className="hm-thumb-felt" aria-hidden="true" />
          <p>{tr("No mistakes yet. Missed spots land here automatically and come back tomorrow, then in 6 days, then later.", "还没有错题。做错的题会自动进来，按「明天 → 6 天后 → 更久」安排复习。")}</p>
          {onPracticeSpots ? <button type="button" className="ap-chip is-on" data-testid="wrongbook-empty-go" onClick={() => onPracticeSpots([])}>{tr("Do a drill set", "去做一组快练")}</button> : null}
        </div>
      ) : null}

      {tableShown.length > 0 ? (
        <section className="wb-sec" data-testid="table-wrongbook">
          <h3>{tr("Mistakes from the table", "牌桌上的错题")}</h3>
          <div className="thumbs">
            {tableShown.map(({ log, spot, dueAt }) => {
              const isDue = dueAt <= now;
              return (
                <button
                  type="button"
                  key={spot.id}
                  className="thumb"
                  data-testid={`table-wrong-${spot.id}`}
                  disabled={!onPracticeSpots}
                  onClick={() => onPracticeSpots?.([spot.id])}
                >
                  <span className="pt-stage thumb-stage">
                    <PokerTable frame={frameFromObservation(spot.obs)} shape="wide" mini collapseFolded />
                  </span>
                  <span className="thumb-meta">
                    {log && (log.grade === "blunder" || log.grade === "mistake") ? <span className={`badge g-${log.grade}`}>{GRADE_TEXT[log.grade]}</span> : null}
                    {log?.evLossBb ? <span className="thumb-loss">−{log.evLossBb.toFixed(2)}bb</span> : null}
                    <span className="sp" />
                    <span className="thumb-dim">{isDue ? tr("Due", "待复习") : dueText(dueAt, now)}</span>
                    {onPracticeSpots ? <span className="wb-due">{tr("Re-drill →", "重练 →")}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {itemsShown.length > 0 ? (
        <section className="wb-sec">
          <h3>{tr("Drills", "训练题")}</h3>
          <ul className="wb-list">
            {itemsShown.map((item) => {
              const isDue = item.dueAt <= now;
              return (
                <li key={item.id} className="wb-row" data-testid={`wrong-item-${item.id}`}>
                  <i className={isDue ? "is-due" : ""} aria-hidden="true" />
                  <span className="wb-row-main">
                    <b>{conceptNames(item.conceptIds).join(tr(", ", "、")) || item.ref}</b>
                    <small>
                      {isDue ? tr("Due", "待复习") : tr(`Next ${dueText(item.dueAt, now)}`, `下次 ${dueText(item.dueAt, now)}`)} · {tr(`reviewed ${item.reps}×`, `复习过 ${item.reps} 次`)} · {tr("added ", "加入 ")}{shortDate(item.addedAt)}
                    </small>
                  </span>
                  {readOnly ? null : (
                    <button type="button" className="ap-chip" data-testid={`review-item-${item.id}`} onClick={() => openItem(item, [item])}>
                      {isDue ? tr("Review", "复习") : tr("Review early", "提前复习")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
