// 牌桌组件（PLAN 10.1 牌桌优先）：把 TableFrame 画成一张真实的牌桌。
// hero 永远坐在正下方；位置由庄家按钮、盲注筹码和姓名牌上的位置标签表达，不写说明文字。
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Grade, UngradedReason } from "@pp/coach";
import type { SeatIndex } from "@pp/engine";
import { Card } from "./Card";
import { fmtBb } from "./format";
import { positionRecord, type SeatAct, type SeatFrame, type TableFrame } from "./frame";
import {
  SEAT_STYLE_MARK,
  effectiveSeatStyle,
  isAnonymousSeat,
  seatColor,
  seatInitial,
  type SeatStyle,
} from "./seatStyle";
import "./table.css";
import { tr } from "../i18n";

export { fmtBb };

export type TableShape = "wide" | "tall";

export interface TableGrade {
  grade: Grade;
  /** grade 为 "ungraded" 时的原因（off-tree / heuristic）。 */
  ungradedReason?: UngradedReason;
  /** 每手 EV 损失（bb）；null = 没有 EV（翻前表 / L4）。 */
  lossBb?: number | null;
  mixed?: boolean;
}

export interface PokerTableProps {
  frame: TableFrame;
  shape: TableShape;
  /** 缩略图：不显示名字、动作标签和计时，只保留局面。 */
  mini?: boolean;
  /** hero 这一步的评级，显示在 hero 牌旁边。 */
  grade?: TableGrade | null;
  /** 最近新发的公共牌张数（带落下动画）。 */
  dealt?: number;
  /** 摊牌时每个座位的牌型文字（"两对"）。 */
  handLabels?: ReadonlyMap<SeatIndex, string>;
  className?: string;
  /** 叠在牌桌上的内容（如「重看」按钮）。 */
  children?: ReactNode;
  /** 座位可点（选对手用）。 */
  onSeatClick?: (seat: SeatIndex) => void;
  /** 高亮的座位。 */
  selectedSeat?: SeatIndex | null;
  testId?: string;
  /**
   * 快练 / 复盘 / 错题本：翻前就弃牌、之后没有动作的座位收成低对比空位小点
   * （位置标签和庄家按钮仍然在）。自由桌实战不打开，实战要看谁还在。
   */
  collapseFolded?: boolean;
}

export const GRADE_TEXT: Record<Grade, string> = {
  best: tr("Best", "最佳"),
  ok: tr("OK", "可接受"),
  mistake: tr("Mistake", "失误"),
  blunder: tr("Blunder", "大错"),
  ungraded: tr("Not graded", "未评级"),
};
export function gradeLabel(grade: Grade, ungradedReason?: UngradedReason): string {
  if (grade === "ungraded" && ungradedReason === "off-tree") {
    return tr("Not graded (off-tree)", "未评级（超出解树）");
  }
  return GRADE_TEXT[grade];
}
export const ACT_TEXT: Record<SeatAct, string> = {
  fold: tr("Fold", "弃牌"),
  check: tr("Check", "过牌"),
  call: tr("Call", "跟注"),
  bet: tr("Bet", "下注"),
  raise: tr("Raise", "加注"),
  allin: tr("All-in", "全下"),
};

/** 座位锚点（相对牌桌宽高的百分比），下标 = 从 hero 开始顺时针第几个座位。 */
const ANCHORS: Record<TableShape, Record<number, readonly (readonly [number, number])[]>> = {
  wide: {
    6: [[50, 86], [13, 71], [13, 28], [50, 11], [87, 28], [87, 71]],
    9: [[50, 87], [24, 83], [8, 60], [12, 27], [35, 11], [65, 11], [88, 27], [92, 60], [76, 83]],
  },
  tall: {
    6: [[50, 88], [13, 64], [13, 31], [50, 9], [87, 31], [87, 64]],
    9: [[50, 89], [14, 76], [12, 53], [14, 30], [34, 9], [66, 9], [86, 30], [88, 53], [86, 76]],
  },
};
const CENTER = [50, 47] as const;

function anchorsFor(shape: TableShape, n: number): readonly (readonly [number, number])[] {
  const preset = ANCHORS[shape][n];
  if (preset) return preset;
  const [rx, ry] = shape === "wide" ? [38, 38] : [37, 40];
  return Array.from({ length: n }, (_, r) => {
    const a = ((90 + (r * 360) / n) * Math.PI) / 180;
    return [50 + rx * Math.cos(a), 50 + ry * Math.sin(a)] as const;
  });
}

interface DealerPlacement {
  cls: string;
  style: CSSProperties;
}

/**
 * 庄家按钮的位置：贴在庄家姓名牌朝桌心一侧的边上，不压牌、不压下注筹码、不压位置标签。
 * 按钮是姓名牌子元素（position: absolute），所以这里的边都是相对姓名牌自己的盒子的。
 * - 左右两侧的座位：贴着朝桌心的那条竖边、略高于姓名牌顶边（避开右侧的动作小标签和上方的两张牌）；
 * - 正上方 / 正下方的座位：贴在朝桌心的横边外侧（不挡住姓名牌里的筹码数字）；
 * - hero（正下方）：自己的手牌挡住上边，按钮贴姓名牌左上侧。
 */
function dealerPlacement(a: readonly [number, number], shape: TableShape, isHero: boolean): DealerPlacement {
  const above = "calc(var(--seatw) * -0.02)";
  if (isHero) {
    // hero 的两张明牌比其它座位大、几乎铺满姓名牌（0.46–0.5 个 seatw 一张），
    // D 只让出 0.06 个 seatw 时会压到手牌左下角；让到 0.14 个 seatw，按钮仍贴边但完全让开手牌。
    return { cls: "at-hero", style: { right: `calc(100% + var(--seatw) * 0.14)`, top: "calc(var(--seatw) * -0.06)", translate: "50% -50%" } };
  }
  const ux = CENTER[0] - a[0];
  const uy = CENTER[1] - a[1];
  // 竖向百分比按牌桌高算：换算成和横向同一尺度再比较，才知道「贴左右边」还是「贴上下边」更靠近桌心。
  const aspect = shape === "tall" ? 1 / 0.66 : 1 / 1.6;
  const horizontal = Math.abs(ux) >= Math.abs(uy) * aspect;
  if (horizontal) {
    // 左右两侧的座位：D 贴在朝桌心的那条竖边上。抬高量按座位朝向分两种——
    // 桌子左侧的座位（D 在姓名牌右沿）上方紧贴台呢位置标签，压低一点才不会压到标签；
    // 桌子右侧的座位（D 在姓名牌左沿）上方是姓名牌左端的头像，保持略高才不压头像。
    const atRight = ux > 0;
    return {
      cls: atRight ? "at-right" : "at-left",
      style: {
        left: atRight ? "100%" : "0",
        top: atRight ? above : "calc(var(--seatw) * -0.06)",
        translate: "-50% -50%",
      },
    };
  }
  return {
    cls: "at-vert",
    style: {
      left: ux > 0 ? "100%" : ux < 0 ? "0" : "50%",
      top: uy > 0 ? "100%" : "0",
      // 贴在姓名牌外侧（朝桌心的那一边），不挡住姓名牌里的筹码数字
      translate: uy > 0 ? "-50% 0" : "-50% -100%",
    },
  };
}

const CHIP_COLORS = ["#b8322a", "#2c63ad", "#257e4c", "#1d1d1d", "#6d3a93", "#c9962a"];

function ChipStack({ amount, bigBlind, big }: { amount: number; bigBlind: number; big?: boolean }) {
  const bb = amount / Math.max(1, bigBlind);
  const n = Math.max(1, Math.min(big ? 7 : 5, 1 + Math.floor(Math.log2(1 + bb))));
  return (
    <>
      <span className="pt-stack" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} style={{ bottom: `${i * 15}%`, background: CHIP_COLORS[(i * 2 + Math.round(bb)) % CHIP_COLORS.length] }} />
        ))}
      </span>
      <span className="pt-amt">{fmtBb(amount, bigBlind)}</span>
    </>
  );
}

export function PokerTable({ frame, shape, mini = false, grade, dealt = 0, handLabels, className = "", children, testId, onSeatClick, selectedSeat = null, collapseFolded = false }: PokerTableProps) {
  const seats = [...frame.seats].sort((a, b) => a.seat - b.seat);
  const n = Math.max(seats.length, 2);
  const anchors = anchorsFor(shape, n);
  const heroIdx = Math.max(0, seats.findIndex((s) => s.seat === frame.heroSeat));
  const positions = frame.positionBySeat
    ?? positionRecord(seats.filter((s) => s.inHand || s.folded).map((s) => s.seat), frame.button);
  const at = (s: SeatFrame): readonly [number, number] => {
    const idx = seats.indexOf(s);
    return anchors[(idx - heroIdx + n) % n]!;
  };
  const toward = ([x, y]: readonly [number, number], f: number): [number, number] => [x + (CENTER[0] - x) * f, y + (CENTER[1] - y) * f];
  const pos = (x: number, y: number): CSSProperties => ({ left: `${x}%`, top: `${y}%` });
  const items: ReactNode[] = [];

  for (const s of seats) {
    const a = at(s);
    const isHero = s.seat === frame.heroSeat;
    // 位置标签长在姓名牌上（2026-12-26 试玩：印在台呢上会被 D 压住、手机上压住筹码和姓名牌）。
    const posName = mini ? undefined : positions[s.seat];
    // 面前的下注
    if (s.bet > 0) {
      // 正上方的座位：筹码放到右侧，不压底池。
      const topSeat = !isHero && shape === "wide" && Math.abs(a[0] - 50) < 1 && a[1] < CENTER[1];
      const [bx, by] = isHero ? [a[0], a[1] - (shape === "wide" ? 28 : 21)] : topSeat ? [a[0] + 12, toward(a, 0.4)[1]] : toward(a, 0.46);
      items.push(
        <span key={`bet${s.seat}`} className="pt-abs pt-chips" style={{ ...pos(bx, by), ["--dx" as string]: (a[0] - bx).toFixed(1), ["--dy" as string]: (a[1] - by).toFixed(1) }} data-testid={isHero ? "hero-bet" : undefined}>
          <ChipStack amount={s.bet} bigBlind={frame.bigBlind} />
        </span>,
      );
    }
    const collapsed = collapseFolded && s.foldedPreflop === true && !isHero;
    const dealer = s.seat === frame.button ? dealerPlacement(a, shape, isHero) : null;
    items.push(<Seat key={`s${s.seat}`} seat={s} isHero={isHero} mini={mini} style={pos(a[0], a[1])} acting={!mini && !collapsed && frame.toAct === s.seat && !frame.finished} bigBlind={frame.bigBlind} showLabel={handLabels?.get(s.seat)} onClick={onSeatClick && !isHero && !collapsed ? () => onSeatClick(s.seat) : undefined} selected={selectedSeat === s.seat} collapsed={collapsed} dealer={dealer} posName={posName} />);
    if (isHero && grade && !mini) {
      const gx = shape === "wide" ? a[0] + 15 : a[0] + 31;
      const gy = shape === "wide" ? a[1] - 7 : a[1] - 6;
      const loss = grade.grade !== "ungraded" && grade.lossBb != null && grade.lossBb > 0.005 && !grade.mixed ? ` −${grade.lossBb < 0.1 ? grade.lossBb.toFixed(2) : grade.lossBb.toFixed(1)}bb` : "";
      items.push(
        <span key="grade" className={`pt-abs pt-grade g-${grade.grade}`} style={pos(gx, gy)} data-testid="table-grade" data-grade={grade.grade}>
          {grade.mixed && grade.grade === "best" ? tr("Mixed · ", "混合 · ") : ""}{gradeLabel(grade.grade, grade.ungradedReason)}{loss}
        </span>,
      );
    }
  }

  const boardSlots = mini ? frame.board.length : 5;
  const streetBets = frame.seats.reduce((sum, seat) => sum + seat.bet, 0);
  const boardY = shape === "wide" ? 47 : 47;
  return (
    <div
      className={`pt-table pt-${shape}${mini ? " pt-mini" : ""} ${className}`}
      data-testid={testId}
      data-street={frame.street}
      data-hero-seat={frame.heroSeat}
    >
      <div className="pt-rail"><div className="pt-felt" /></div>
      <div className="pt-abs pt-board" style={pos(50, boardY)} data-testid="board" data-cards={frame.board.join(",")}>
        {Array.from({ length: boardSlots }, (_, i) => {
          const card = frame.board[i];
          return card ? <Card key={card} card={card} deal={i >= frame.board.length - dealt} /> : <span key={`slot${i}`} className="pt-card is-slot" aria-hidden="true" />;
        })}
      </div>
      {/* 本街还有注没收进底池时另标总底池（含本街注）：算底池赔率要的是这个数 */}
      {frame.pot > 0 ? (
        <span className="pt-abs pt-chips pt-pot" style={pos(50, shape === "wide" ? 29 : 36)} data-testid="pot" aria-label={tr(`Pot ${fmtBb(frame.pot + streetBets, frame.bigBlind)}bb`, `底池 ${fmtBb(frame.pot + streetBets, frame.bigBlind)}bb`)}>
          <ChipStack amount={frame.pot} bigBlind={frame.bigBlind} big />
          {!mini && streetBets > 0 ? <small className="pt-potlabel" data-testid="pot-total">{tr("Total ", "共 ")}{fmtBb(frame.pot + streetBets, frame.bigBlind)}</small> : null}
        </span>
      ) : !mini && streetBets > 0 ? (
        <span className="pt-abs pt-potlabel" style={pos(50, shape === "wide" ? 29 : 36)} data-testid="pot-total">
          {tr("Pot ", "底池 ")}{fmtBb(streetBets, frame.bigBlind)}
        </span>
      ) : null}
      {items}
      {children}
    </div>
  );
}

function Seat({ seat, isHero, mini, style, acting, bigBlind, showLabel, onClick, selected, collapsed, dealer, posName }: { seat: SeatFrame; isHero: boolean; mini: boolean; style: CSSProperties; acting: boolean; bigBlind: number; showLabel?: string | undefined; onClick?: (() => void) | undefined; selected?: boolean; collapsed: boolean; dealer: DealerPlacement | null; posName?: string | undefined }) {
  const styleTag = effectiveSeatStyle(seat.style, seat.name);
  const cls = ["pt-abs", "pt-seat", isHero ? "is-hero" : "", seat.folded ? "is-folded" : "", !seat.inHand ? "is-out" : "", acting ? "is-acting" : "", seat.won > 0 ? "is-winner" : "", onClick ? "is-pickable" : "", selected ? "is-selected" : "", collapsed ? "is-collapsed" : ""].filter(Boolean).join(" ");
  const showCards = !collapsed && seat.inHand && !seat.folded;
  // 动作小标签贴在姓名牌下沿；本手结束后的赢家筹码和摊牌牌型也在那里，让位给它们。
  const act = !mini && !collapsed && seat.lastAct && !(seat.won > 0) && !showLabel ? seat.lastAct : null;
  const showName = !mini && !isHero && !isAnonymousSeat(seat.name);
  const showMark = showName && styleTag !== null;
  const dealerNode = dealer ? (
    <span className={`pt-dealer ${dealer.cls}`} style={dealer.style} aria-label={tr("Dealer button", "庄家按钮")} data-testid="dealer-button">D</span>
  ) : null;
  return (
    <div
      className={cls}
      style={style}
      data-seat={seat.seat}
      data-name={seat.name}
      data-style={styleTag ?? undefined}
      data-collapsed={collapsed ? "true" : undefined}
      data-testid={isHero ? "hero-seat" : onClick ? `pick-seat-${seat.seat}` : undefined}
      {...(onClick ? { role: "button", tabIndex: 0, onClick, onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } } : {})}
    >
      {collapsed ? null : (
        <div className="pt-hole">
          {showCards ? (seat.cards ? seat.cards.map((c) => <Card key={c} card={c} />) : [<Card key="b1" card={null} />, <Card key="b2" card={null} />]) : null}
        </div>
      )}
      <div className="pt-plate">
        {dealerNode}
        {collapsed ? (
          <>
            <span className="pt-dot" aria-hidden="true" />
            {posName ? <span className="pt-posmark">{posName}</span> : null}
          </>
        ) : (
          <>
            {act ? <span className={`pt-act a-${act}${showMark ? " has-mark" : ""}`}>{ACT_TEXT[act]}</span> : null}
            <span className="pt-ava" style={{ background: isHero ? "var(--brass-grad) var(--brass)" : seatColor(styleTag ?? seat.name) }}>{isHero ? tr("You", "你") : seatInitial(seat.name)}</span>
            <span className="pt-who">
              {showName ? <span className="pt-namerow"><span className="pt-name">{seat.name}</span></span> : null}
              <span className="pt-stkrow">
                {posName ? <span className="pt-posmark">{posName}</span> : null}
                <span className="pt-stk">{seat.allIn && seat.stack === 0 ? tr("All-in", "全下") : fmtBb(seat.stack, bigBlind)}</span>
              </span>
            </span>
            {showMark ? <span className="pt-stylemark" style={{ background: seatColor(styleTag) }}>{SEAT_STYLE_MARK[styleTag]}</span> : null}
            {acting ? <span className="pt-timer" /> : null}
            {seat.thinking && !mini ? <span className="pt-think" aria-label={tr("Thinking", "思考中")}><i /><i /><i /></span> : null}
          </>
        )}
      </div>
      {!collapsed && seat.won > 0 && !mini ? <span className="pt-won">+{fmtBb(seat.won, bigBlind)}</span> : null}
      {!collapsed && showLabel && !mini ? <span className="pt-handlabel">{showLabel}</span> : null}
    </div>
  );
}
