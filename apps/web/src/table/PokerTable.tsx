// 牌桌组件（PLAN 10.1 牌桌优先）：把 TableFrame 画成一张真实的牌桌。
// hero 永远坐在正下方；位置由庄家按钮、盲注筹码和印在台呢上的位置名表达，不写说明文字。
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Grade } from "@pp/coach";
import type { SeatIndex } from "@pp/engine";
import { Card } from "./Card";
import { fmtBb } from "./format";
import { positionNames, type SeatAct, type SeatFrame, type TableFrame } from "./frame";
import "./table.css";

export { fmtBb };

export type TableShape = "wide" | "tall";

export interface TableGrade {
  grade: Grade;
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
}

export const GRADE_TEXT: Record<Grade, string> = { best: "最佳", ok: "可接受", mistake: "失误", blunder: "大错" };
export const ACT_TEXT: Record<SeatAct, string> = { fold: "弃牌", check: "过牌", call: "跟注", bet: "下注", raise: "加注", allin: "全下" };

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

/** 风格 → 头像颜色。座位名形如「岩石·2」。 */
const STYLE_COLOR: [string, string][] = [
  ["岩石", "#6f7d8c"],
  ["疯子", "#b24a3d"],
  ["鱼", "#3f7fb2"],
  ["老手", "#8a6d3b"],
  ["新手", "#5f8a4c"],
  ["GTO", "#6b5aa6"],
];
export function seatColor(name: string): string {
  return STYLE_COLOR.find(([k]) => name.startsWith(k))?.[1] ?? "#5d6b66";
}
/** 训练题里的座位没有真名（"BTN"、"p3"）：不显示名字，头像留空。 */
export function isAnonymousSeat(name: string): boolean {
  return /^(UTG(\+\d)?|LJ|HJ|CO|BTN|SB|BB|p\d+|座位 ?\d+)$/i.test(name.trim());
}
export function seatInitial(name: string): string {
  if (isAnonymousSeat(name)) return "";
  if (name.startsWith("GTO")) return "G";
  return Array.from(name.trim())[0] ?? "?";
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

export function PokerTable({ frame, shape, mini = false, grade, dealt = 0, handLabels, className = "", children, testId, onSeatClick, selectedSeat = null }: PokerTableProps) {
  const seats = [...frame.seats].sort((a, b) => a.seat - b.seat);
  const n = Math.max(seats.length, 2);
  const anchors = anchorsFor(shape, n);
  const heroIdx = Math.max(0, seats.findIndex((s) => s.seat === frame.heroSeat));
  const positions = positionNames(seats.filter((s) => s.inHand).map((s) => s.seat), frame.button);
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
    const posName = positions.get(s.seat);
    // 印在台呢上的位置名
    if (!mini && posName) {
      const [px, py] = isHero ? [a[0] - (shape === "wide" ? 10 : 22), a[1] - (shape === "wide" ? 13 : 9)] : toward(a, 0.33);
      items.push(<span key={`pm${s.seat}`} className="pt-abs pt-posmark" style={pos(px, py)}>{posName}</span>);
    }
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
    // 庄家按钮
    if (s.seat === frame.button) {
      const side = shape === "wide" ? 9.5 : 18;
      const [dx, dy] = isHero
        ? [a[0] - (shape === "wide" ? 10 : 22), a[1] - (shape === "wide" ? 5 : 3)]
        : [a[0] + (a[0] > 55 ? -side : side), a[1] + (a[1] < 30 ? (shape === "wide" ? 9 : 6) : a[1] > 60 ? -(shape === "wide" ? 9 : 6) : 0)];
      items.push(<span key="btn" className="pt-abs pt-dealer" style={pos(dx, dy)} aria-label="庄家按钮" data-testid="dealer-button">D</span>);
    }
    items.push(<Seat key={`s${s.seat}`} seat={s} isHero={isHero} mini={mini} style={pos(a[0], a[1])} acting={!mini && frame.toAct === s.seat && !frame.finished} bigBlind={frame.bigBlind} showLabel={handLabels?.get(s.seat)} onClick={onSeatClick && !isHero ? () => onSeatClick(s.seat) : undefined} selected={selectedSeat === s.seat} />);
    if (isHero && grade && !mini) {
      const gx = shape === "wide" ? a[0] + 15 : a[0] + 31;
      const gy = shape === "wide" ? a[1] - 7 : a[1] - 6;
      const loss = grade.lossBb != null && grade.lossBb > 0.005 && !grade.mixed ? ` −${grade.lossBb < 0.1 ? grade.lossBb.toFixed(2) : grade.lossBb.toFixed(1)}bb` : "";
      items.push(
        <span key="grade" className={`pt-abs pt-grade g-${grade.grade}`} style={pos(gx, gy)} data-testid="table-grade" data-grade={grade.grade}>
          {grade.mixed && grade.grade === "best" ? "混合 · " : ""}{GRADE_TEXT[grade.grade]}{loss}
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
        <span className="pt-abs pt-chips pt-pot" style={pos(50, shape === "wide" ? 29 : 36)} data-testid="pot" aria-label={`底池 ${fmtBb(frame.pot + streetBets, frame.bigBlind)}bb`}>
          <ChipStack amount={frame.pot} bigBlind={frame.bigBlind} big />
          {!mini && streetBets > 0 ? <small className="pt-potlabel" data-testid="pot-total">共 {fmtBb(frame.pot + streetBets, frame.bigBlind)}</small> : null}
        </span>
      ) : !mini && streetBets > 0 ? (
        <span className="pt-abs pt-potlabel" style={pos(50, shape === "wide" ? 29 : 36)} data-testid="pot-total">
          底池 {fmtBb(streetBets, frame.bigBlind)}
        </span>
      ) : null}
      {items}
      {children}
    </div>
  );
}

function Seat({ seat, isHero, mini, style, acting, bigBlind, showLabel, onClick, selected }: { seat: SeatFrame; isHero: boolean; mini: boolean; style: CSSProperties; acting: boolean; bigBlind: number; showLabel?: string | undefined; onClick?: (() => void) | undefined; selected?: boolean }) {
  const cls = ["pt-abs", "pt-seat", isHero ? "is-hero" : "", seat.folded ? "is-folded" : "", !seat.inHand ? "is-out" : "", acting ? "is-acting" : "", seat.won > 0 ? "is-winner" : "", onClick ? "is-pickable" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ");
  const showCards = seat.inHand && !seat.folded;
  const act = !mini && seat.lastAct ? seat.lastAct : null;
  return (
    <div
      className={cls}
      style={style}
      data-seat={seat.seat}
      data-testid={isHero ? "hero-seat" : onClick ? `pick-seat-${seat.seat}` : undefined}
      data-name={seat.name}
      {...(onClick ? { role: "button", tabIndex: 0, onClick, onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } } : {})}
    >
      <div className="pt-hole">
        {showCards ? (seat.cards ? seat.cards.map((c) => <Card key={c} card={c} />) : [<Card key="b1" card={null} />, <Card key="b2" card={null} />]) : null}
      </div>
      <div className="pt-plate">
        {act ? <span className={`pt-act a-${act}`}>{ACT_TEXT[act]}</span> : null}
        <span className="pt-ava" style={{ background: isHero ? "var(--brass)" : seatColor(seat.name) }}>{isHero ? "你" : seatInitial(seat.name)}</span>
        <span className="pt-who">
          {!mini && !isHero && !isAnonymousSeat(seat.name) ? <span className="pt-name">{seat.name}</span> : null}
          <span className="pt-stk">{seat.allIn && seat.stack === 0 ? "全下" : fmtBb(seat.stack, bigBlind)}</span>
        </span>
        {acting ? <span className="pt-timer" /> : null}
        {seat.thinking && !mini ? <span className="pt-think" aria-label="思考中"><i /><i /><i /></span> : null}
      </div>
      {seat.won > 0 && !mini ? <span className="pt-won">+{fmtBb(seat.won, bigBlind)}</span> : null}
      {showLabel && !mini ? <span className="pt-handlabel">{showLabel}</span> : null}
    </div>
  );
}
