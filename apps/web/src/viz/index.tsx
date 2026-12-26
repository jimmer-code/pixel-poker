// 专业视图（PLAN 6.5.1 第③层 / 6.5.7 拍板）：教练栏的「专业视图」按钮打开它。
// 内容：13×13 范围热力图（当前手牌高亮、点格看组合频率/EV）、简明档位条、
// 范围对比（简明档位对照 / 专业权益分布）。
// 数据只来自 advice（rangeStrategy、ranges）；牌力来自 @pp/evaluator；不自己求解。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import { handClassOf, seededRng, type Card, type HandClass, type WeightedCombo } from "@pp/evaluator";
import type { ExplainMode } from "@pp/explain";
import { RangeHeatmap } from "./RangeHeatmap";
import { RangeCompare, type RangeCompareSide } from "./RangeCompare";
import { classCellsFromRange, classMapOf, type ClassMap } from "./ranges";
import { tierBuckets, type TierBucket } from "./tiers";
import { cardText } from "./format";
import { fmtBb } from "../table/format";
import { ensurePreflopEquityTable, preflopEquityTable } from "./preflopEquity";
import { ensureExplainData } from "./explainData";
import { tr } from "../i18n";
import "./viz.css";

/** 共享约定（只读）：T-29 用这些 props 打开浮层，不能改已有字段。 */
export interface ProOverlayProps {
  advice: Advice;
  /** hero 视角观测（与 advice 同一时刻）。 */
  obs: Observation;
  mode: ExplainMode;
  /** PC：盖住牌桌区域的浮层；手机：全屏页。 */
  layout: "pc" | "mobile";
  onClose: () => void;
}

type Tab = "heatmap" | "compare";

/** 找当前手的主要对手：在局、未弃牌、不是 hero 的第一个座位。 */
function opponentSeatOf(obs: Observation): number | null {
  for (const s of obs.seats) {
    if (s.seat === obs.seat) continue;
    if (!s.inHand) continue;
    if (s.folded) continue;
    return s.seat;
  }
  return null;
}

function seatName(obs: Observation, seat: number): string {
  return obs.seats.find((s) => s.seat === seat)?.name ?? tr(`Seat ${seat + 1}`, `${seat + 1} 号位`);
}

function heroClassOf(obs: Observation): HandClass | null {
  if (!obs.holeCards) return null;
  return handClassOf(obs.holeCards[0], obs.holeCards[1]);
}

/**
 * 组合级范围 → 档位桶。只有权重、没有逐组合策略时 freqs 传 null：
 * 界面只显示各档组合数，不编造「100% 过牌」这种假配比。
 */
function bucketsOf(
  range: readonly WeightedCombo[] | undefined,
  board: readonly Card[],
): TierBucket[] {
  const preflop = board.length < 3 ? preflopEquityTable() : null;
  const entries = (range ?? [])
    .filter((wc) => wc.weight > 0)
    .map((wc) => ({ cards: wc.cards, weight: wc.weight, freqs: null }));
  return tierBuckets(entries, {
    board,
    actionCount: 0,
    ...(preflop ? { preflopEquity: (hc: HandClass) => preflop.get(hc) ?? 0 } : {}),
  });
}

export function ProOverlay({ advice, obs, mode, layout, onClose }: ProOverlayProps): ReactNode {
  // 讲解数据（data/coach/*.yaml）先注册好，@pp/explain 的同步函数才能用。
  ensureExplainData();
  const [tab, setTab] = useState<Tab>("heatmap");
  // 浮层自己也能切换简明/专业（PLAN 6.5.1「每个面板也可以单独展开或收起」）；
  // 初值跟随打开时的全局模式。
  const [panelMode, setPanelMode] = useState<ExplainMode>(mode);
  // 翻前档位要用「对随机手牌的胜率」表：第一次打开时在后台算好（约 65ms），算完重新分档。
  // 以前浮层不触发计算，翻前范围会全部落进「弱牌」一档（2026-11-15 试玩）。
  const [preflopReady, setPreflopReady] = useState(() => preflopEquityTable() !== null);
  useEffect(() => {
    if (preflopReady || obs.board.length >= 3) return;
    let alive = true;
    void ensurePreflopEquityTable(seededRng(20261114)).then(() => alive && setPreflopReady(true));
    return () => {
      alive = false;
    };
  }, [preflopReady, obs.board.length]);
  const opponentSeat = opponentSeatOf(obs);
  const heroSeat = obs.seat;
  const board = obs.board;
  const heroClass = heroClassOf(obs);
  const actions = advice.rangeStrategy?.actions ?? advice.spot.actions.map((s) => s.action);

  const classMap: ClassMap | null = useMemo(() => {
    if (advice.rangeStrategy) return classMapOf(advice.rangeStrategy, board);
    const own = advice.ranges[heroSeat];
    return own && own.length > 0 ? classCellsFromRange(own, board) : null;
  }, [advice, board, heroSeat]);

  const heroRange = advice.ranges[heroSeat] ?? [];
  const oppRange = opponentSeat !== null ? (advice.ranges[opponentSeat] ?? []) : [];

  const heroBuckets = useMemo(() => {
    if (advice.rangeStrategy) {
      const preflop = board.length < 3 ? preflopEquityTable() : null;
      return tierBuckets(
        advice.rangeStrategy.hands
          .filter((h) => h.combo.length === 4 && h.weight > 0)
          .map((h) => ({
            cards: [h.combo.slice(0, 2) as Card, h.combo.slice(2, 4) as Card] as const,
            weight: h.weight,
            freqs: h.freqs,
          })),
        {
          board,
          actionCount: actions.length,
          ...(preflop ? { preflopEquity: (hc: HandClass) => preflop.get(hc) ?? 0 } : {}),
        },
      );
    }
    return bucketsOf(heroRange, board);
  }, [advice, actions.length, board, heroRange, preflopReady]);

  const oppBuckets = useMemo(() => bucketsOf(oppRange, board), [oppRange, board, preflopReady]);

  const compareLeft: RangeCompareSide = {
    label: tr(`You (${seatName(obs, heroSeat)})`, `你（${seatName(obs, heroSeat)}）`),
    range: heroRange,
    buckets: heroBuckets,
  };
  const compareRight: RangeCompareSide = {
    label: opponentSeat !== null ? tr(`Villain (${seatName(obs, opponentSeat)})`, `对手（${seatName(obs, opponentSeat)}）`) : tr("Villain", "对手"),
    range: oppRange,
    buckets: oppBuckets,
  };

  const handle = sourceLabel(advice, board.length);
  const bb = Math.max(1, obs.bigBlind);

  return (
    <div
      className={`vz-overlay vz-overlay-${layout}`}
      data-testid="pro-overlay"
      data-layout={layout}
      role="dialog"
      aria-modal="true"
      aria-label={tr("Pro view", "专业视图")}
    >
      <div className="vz-sheet">
        <header className="vz-head">
          <div className="vz-head-left">
            <b>{tr("Pro view", "专业视图")}</b>
            <span className="vz-tag" data-testid="pro-overlay-layer" data-layer={advice.layer}>
              {handle}
            </span>
          </div>
          <div className="vz-head-right">
            <div className="vz-seg" role="group" aria-label={tr("Simple or Pro", "简明或专业")}>
              <button
                type="button"
                className={panelMode === "simple" ? "on" : ""}
                data-testid="viz-mode-simple"
                aria-pressed={panelMode === "simple"}
                onClick={() => setPanelMode("simple")}
              >
                {tr("Simple", "简明")}
              </button>
              <button
                type="button"
                className={panelMode === "pro" ? "on" : ""}
                data-testid="viz-mode-pro"
                aria-pressed={panelMode === "pro"}
                onClick={() => setPanelMode("pro")}
              >
                {tr("Pro", "专业")}
              </button>
            </div>
            <button
              type="button"
              className="vz-btn vz-btn-ghost"
              data-testid="pro-overlay-close"
              onClick={onClose}
              aria-label={tr("Close Pro view", "关闭专业视图")}
            >
              ✕
            </button>
          </div>
        </header>

        <div className="vz-spot">
          <span>
            {obs.holeCards ? (
              <b className="vz-hole">{obs.holeCards.map(cardText).join(" ")}</b>
            ) : (
              <b>—</b>
            )}
          </span>
          <span>{tr(`Pot ${fmtBb(obs.pot, bb)}bb`, `底池 ${fmtBb(obs.pot, bb)}bb`)}</span>
          <span>{tr(`Board ${board.length > 0 ? board.map(cardText).join(" ") : "—"}`, `牌面 ${board.length > 0 ? board.map(cardText).join(" ") : "—"}`)}</span>
          <span className="vz-muted">{streetLabel(obs.street)}</span>
        </div>

        <nav className="vz-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "heatmap"}
            className={tab === "heatmap" ? "on" : ""}
            data-testid="pro-tab-heatmap"
            onClick={() => setTab("heatmap")}
          >
            {tr("Range heatmap", "范围热力图")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "compare"}
            className={tab === "compare" ? "on" : ""}
            data-testid="pro-tab-compare"
            onClick={() => setTab("compare")}
          >
            {tr("Range comparison", "范围对比")}
          </button>
        </nav>

        <div className="vz-body" data-testid="pro-overlay-body" data-tab={tab}>
          {tab === "heatmap" ? (
            <RangeHeatmap
              classes={classMap}
              {...(advice.rangeStrategy
                ? {}
                : {
                    missingNote:
                      advice.layer === "L4"
                        ? tr(
                            "The L4 heuristic has no per-combo strategies. Showing range weights below; range comparison still uses both ranges.",
                            "L4 启发式没有逐组合策略。下面按双方范围显示权重；范围对比仍按双方范围计算。",
                          )
                        : tr(
                            "This spot has no full range strategy (advisor did not provide rangeStrategy). Range comparison still uses both ranges.",
                            "这个局面没有完整范围策略（advisor 未给出 rangeStrategy）。范围对比仍按双方范围显示。",
                          ),
                  })}
              mode={panelMode}
              actions={actions}
              heroClass={heroClass}
              simpleBuckets={heroBuckets}
              {...(panelMode === "simple" ? { onShowPro: () => setPanelMode("pro") } : {})}
              title={tr("13×13 range heatmap", "13×13 范围热力图")}
              bigBlind={bb}
            />
          ) : (
            <RangeCompare
              mode={panelMode}
              left={compareLeft}
              right={compareRight}
              board={board}
              actions={actions}
              {...(heroBuckets.some((b) => b.mix !== null) && oppBuckets.some((b) => b.mix !== null)
                ? {}
                : { hideAggression: true })}
              bigBlind={bb}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** 策略来源的白话标签（不暴露 L1–L4 内部编号）。 */
function sourceLabel(advice: Advice, boardLen: number): string {
  if (advice.layer === "L4") return tr("Heuristic approx.", "启发式近似");
  if (advice.layer === "L1" || boardLen < 3) {
    return advice.approx ? tr("Preflop chart · approx.", "翻前表 · 近似") : tr("Preflop chart", "翻前表");
  }
  if (advice.layer === "L2") {
    return advice.approx ? tr("Flop library · approx.", "翻牌解库 · 近似") : tr("Flop library", "翻牌解库");
  }
  return advice.approx ? tr("Live solve · approx.", "实时求解 · 近似") : tr("Live solve", "实时求解");
}

function streetLabel(street: Observation["street"]): string {
  switch (street) {
    case "preflop":
      return tr("Preflop", "翻前");
    case "flop":
      return tr("Flop", "翻牌");
    case "turn":
      return tr("Turn", "转牌");
    case "river":
      return tr("River", "河牌");
  }
}
