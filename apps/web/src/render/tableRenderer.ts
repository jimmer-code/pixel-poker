// PixiJS 渲染层：所有素材（牌桌、牌、筹码、头像）都由 Graphics 代码生成，不加载图片。
// 基础布局仍按设备分区，但由 Pixi 的 devicePixelRatio 负责高清输出。
import { Application, Container, Graphics, Text } from "pixi.js";
import type { Card } from "@pp/evaluator";
import type { GameView, SeatView, Speed } from "../game/controller";
import { BASE_SIZE, type LayoutMode } from "../game/layout";

const FONT = "Josefin Sans, PingFang SC, Hiragino Sans GB, sans-serif";

const COLORS = {
  paper: 0x0e1713,
  surface: 0x14221f,
  ink: 0xf5f0e2,
  ink2: 0xc8d0c3,
  ink3: 0x93a49a,
  cream: 0xf5f0e2,
  accent: 0xc6a66b,
  gold: 0xd6b875,
  felt: 0x174936,
  feltDark: 0x0d2a20,
  feltEdge: 0x071a14,
  red: 0xd15a48,
  blue: 0x69a9c7,
  green: 0x6da37f,
  back: 0x143d36,
} as const;

const SUIT_COLORS: Record<string, number> = {
  // ♠ stays near-black on the ivory card face so the four-color deck remains legible.
  s: 0x14221f,
  h: COLORS.red,
  d: COLORS.blue,
  c: COLORS.green,
};

const STREET_LABEL: Record<string, string> = {
  preflop: "翻牌前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
};

const SPEED_ANIM: Record<Speed, number> = { slow: 1.4, normal: 1, fast: 0.5, max: 0 };

/** 联机复用牌桌时追加的可选字段（不改变单机 GameView 的结构）。 */
type TableView = GameView & { tableLabel?: string };
type TableSeat = SeatView & { note?: string | null };

interface SeatSlot {
  x: number;
  y: number;
}

interface RenderLayout {
  width: number;
  height: number;
  table: { cx: number; cy: number; rx: number; ry: number };
  plateW: number;
  plateH: number;
  seats: Record<number, SeatSlot>;
  board: { cx: number; cy: number; w: number; h: number; gap: number };
  pot: { x: number; y: number };
  seatOrder: number[];
}

const PC_LAYOUT: RenderLayout = {
  width: 480,
  height: 270,
  table: { cx: 240, cy: 139, rx: 216, ry: 104 },
  plateW: 106,
  plateH: 42,
  seats: {
    0: { x: 240, y: 246 },
    1: { x: 58, y: 196 },
    2: { x: 64, y: 74 },
    3: { x: 240, y: 26 },
    4: { x: 416, y: 74 },
    5: { x: 422, y: 196 },
  },
  board: { cx: 240, cy: 133, w: 45, h: 64, gap: 7 },
  pot: { x: 240, y: 96 },
  seatOrder: [3, 2, 4, 1, 5, 0],
};

const TABLET_LAYOUT: RenderLayout = {
  width: 425,
  height: 340,
  table: { cx: 212, cy: 177, rx: 204, ry: 151 },
  plateW: 108,
  plateH: 44,
  seats: {
    0: { x: 212, y: 314 },
    1: { x: 58, y: 256 },
    2: { x: 58, y: 96 },
    3: { x: 212, y: 30 },
    4: { x: 367, y: 96 },
    5: { x: 367, y: 256 },
  },
  board: { cx: 212, cy: 166, w: 43, h: 62, gap: 6 },
  pot: { x: 212, y: 122 },
  seatOrder: [3, 2, 4, 1, 5, 0],
};

const MOBILE_LAYOUT: RenderLayout = {
  width: 270,
  height: 480,
  table: { cx: 135, cy: 240, rx: 119, ry: 206 },
  plateW: 102,
  plateH: 44,
  seats: {
    // Keep the hero nameplate below the side seats so the two hero cards have
    // a visible breathing gap from both neighbouring plates on narrow phones.
    0: { x: 135, y: 458 },
    1: { x: 57, y: 350 },
    2: { x: 57, y: 126 },
    3: { x: 135, y: 25 },
    4: { x: 213, y: 126 },
    5: { x: 213, y: 350 },
  },
  board: { cx: 135, cy: 234, w: 36, h: 54, gap: 5 },
  pot: { x: 135, y: 187 },
  seatOrder: [3, 2, 4, 1, 5, 0],
};

interface Tween {
  target: Container;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromAlpha: number;
  toAlpha: number;
  elapsed: number;
  duration: number;
  destroyAtEnd: boolean;
}

function makeText(
  text: string,
  color: number,
  size = 12,
  align: "left" | "center" | "right" = "left",
  weight: "400" | "600" | "700" = "400",
): Text {
  const t = new Text({
    text,
    style: {
      fontFamily: FONT,
      fontSize: size,
      fontWeight: weight,
      fill: color,
      align,
      letterSpacing: 0,
    },
  });
  t.anchor.set(align === "center" ? 0.5 : align === "right" ? 1 : 0, 0);
  return t;
}

function suitGlyph(suit: string, scale: number): Container {
  const container = new Container();
  const color = SUIT_COLORS[suit] ?? COLORS.ink;
  const g = new Graphics();
  if (suit === "d") g.poly([6, 0, 12, 8, 6, 16, 0, 8]).fill(color);
  else if (suit === "h") g.circle(3.5, 5, 3.5).fill(color).circle(10.5, 5, 3.5).fill(color).poly([0, 7, 14, 7, 7, 16]).fill(color);
  else if (suit === "c") g.circle(7, 4, 3.5).fill(color).circle(3.5, 9, 3.5).fill(color).circle(10.5, 9, 3.5).fill(color).rect(5.5, 7, 3, 9).fill(color).rect(2, 12, 10, 3).fill(color);
  else g.circle(7, 5, 4.5).fill(color).poly([0.5, 7, 13.5, 7, 7, 16]).fill(color);
  container.addChild(g);
  container.scale.set(scale);
  return container;
}

function makeCard(card: Card, w: number, h: number): Container {
  const box = new Container();
  const suit = card.slice(1);
  const color = SUIT_COLORS[suit] ?? COLORS.ink;
  const shadow = new Graphics().roundRect(2, 3, w, h, Math.max(2, w * 0.08)).fill({ color: 0x000000, alpha: 0.38 });
  const face = new Graphics()
    .roundRect(0, 0, w, h, Math.max(2, w * 0.08))
    .fill(0xf4eee0)
    .stroke({ width: 1, color: COLORS.accent });
  box.addChild(shadow, face);

  // 角落 rank 只放一个字符（10 用 T），牌面保持清晰的几何字阶。
  const rankSize = Math.max(12, Math.round(h * 0.3));
  const rank = makeText(card.slice(0, 1), color, rankSize, "left", "700");
  rank.position.set(3, 2);
  box.addChild(rank);

  const cornerSuit = suitGlyph(suit, w >= 28 ? 0.42 : 0.34);
  cornerSuit.position.set(3, Math.max(14, rankSize + 2));
  box.addChild(cornerSuit);
  const glyphScale = w >= 34 ? 1.48 : w >= 28 ? 1.2 : 0.9;
  const glyph = suitGlyph(suit, glyphScale);
  glyph.position.set(w / 2 - (w >= 34 ? 10 : w >= 28 ? 8.5 : 6), h / 2 - (w >= 34 ? 12 : w >= 28 ? 9 : 7));
  box.addChild(glyph);
  return box;
}

function makeCardBack(w: number, h: number): Container {
  const box = new Container();
  const shadow = new Graphics().rect(2, 2, w, h).fill({ color: COLORS.ink, alpha: 0.35 });
  const face = new Graphics()
    .roundRect(0, 0, w, h, 3)
    .fill(COLORS.back)
    .stroke({ width: 2, color: COLORS.ink });
  const pattern = new Graphics();
  pattern.roundRect(3, 3, w - 6, h - 6, 2).stroke({ width: 1, color: COLORS.accent, alpha: 0.8 });
  pattern.moveTo(w / 2, 5).lineTo(w - 5, h / 2).lineTo(w / 2, h - 5).lineTo(5, h / 2).closePath().stroke({ width: 1, color: COLORS.accent, alpha: 0.7 });
  box.addChild(shadow, face, pattern);
  return box;
}

function unitToward(center: { x: number; y: number }, slot: SeatSlot): { x: number; y: number } {
  const dx = center.x - slot.x;
  const dy = center.y - slot.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

export class TableRenderer {
  private app: Application | null = null;
  private host: HTMLElement | null = null;
  private layout: RenderLayout = PC_LAYOUT;
  private mode: LayoutMode = "pc";
  private view: GameView | null = null;
  private prev: GameView | null = null;
  private scale = 1;
  private speed: Speed = "normal";
  private content: Container | null = null;
  private fx: Container | null = null;
  private tweens: Tween[] = [];
  private destroyed = false;

  async init(host: HTMLElement, mode: LayoutMode, scale: number, speed: Speed): Promise<void> {
    this.destroy();
    this.destroyed = false;
    this.host = host;
    this.mode = mode;
    this.scale = scale;
    this.speed = speed;
    this.layout =
      mode === "pc" ? PC_LAYOUT : mode === "tablet" ? TABLET_LAYOUT : MOBILE_LAYOUT;

    const app = new Application();
    await app.init({
      width: this.layout.width * this.scale,
      height: this.layout.height * this.scale,
      background: COLORS.paper,
      antialias: true,
      autoDensity: true,
      resolution: globalThis.devicePixelRatio || 1,
      powerPreference: "low-power",
    });
    if (this.destroyed) {
      app.destroy({ removeView: true }, { children: true });
      return;
    }
    this.app = app;
    // React may update the host scale while Pixi is awaiting initialization.
    // Resize once more with the latest logical size so the backing store and
    // CSS canvas share the same coordinate space on the 2× tablet layout.
    app.renderer.resize(this.layout.width * this.scale, this.layout.height * this.scale);
    app.stage.scale.set(this.scale);
    const canvas = app.canvas as HTMLCanvasElement;
    canvas.style.imageRendering = "auto";
    canvas.style.position = "absolute";
    canvas.style.left = "50%";
    canvas.style.top = "50%";
    canvas.style.transform = "translate(-50%, -50%)";
    this.applyCanvasSize();
    host.appendChild(canvas);

    this.drawBackground();
    this.content = new Container();
    this.fx = new Container();
    app.stage.addChild(this.content, this.fx);
    app.ticker.add(this.tick);
    if (this.view) this.render(this.view);
  }

  setView(view: GameView): void {
    this.view = view;
    if (this.app) this.render(view);
  }

  setSpeed(speed: Speed): void {
    this.speed = speed;
  }

  setScale(scale: number): void {
    this.scale = scale;
    if (this.app) {
      this.app.renderer.resize(this.layout.width * scale, this.layout.height * scale);
      this.app.stage.scale.set(scale);
    }
    this.applyCanvasSize();
  }

  destroy(): void {
    this.destroyed = true;
    this.tweens = [];
    if (this.app) {
      this.app.ticker.remove(this.tick);
      this.app.destroy({ removeView: true }, { children: true });
      this.app = null;
    }
    this.content = null;
    this.fx = null;
    this.host = null;
  }

  // ---------- 静态背景 ----------

  private applyCanvasSize(): void {
    if (!this.app) return;
    const canvas = this.app.canvas as HTMLCanvasElement;
    canvas.style.width = `${this.layout.width * this.scale}px`;
    canvas.style.height = `${this.layout.height * this.scale}px`;
  }

  private drawBackground(): void {
    if (!this.app) return;
    const { width, height, table } = this.layout;
    const bg = new Graphics();
    bg.rect(0, 0, width, height).fill(COLORS.paper);
    // 多层椭圆模拟一盏暖灯：中心高光、深色台呢、边缘暗角与漆面 rail。
    bg.ellipse(table.cx, table.cy + 4, table.rx + 10, table.ry + 9).fill({ color: 0x000000, alpha: 0.36 });
    bg.ellipse(table.cx, table.cy, table.rx + 9, table.ry + 8).fill(COLORS.feltEdge);
    bg.ellipse(table.cx, table.cy, table.rx + 4, table.ry + 3).fill({ color: COLORS.accent, alpha: 0.24 });
    bg.ellipse(table.cx, table.cy, table.rx, table.ry).fill(COLORS.feltDark);
    bg.ellipse(table.cx - table.rx * 0.08, table.cy - table.ry * 0.12, table.rx * 0.84, table.ry * 0.78).fill({ color: 0x2a7354, alpha: 0.26 });
    bg.ellipse(table.cx - table.rx * 0.12, table.cy - table.ry * 0.2, table.rx * 0.55, table.ry * 0.46).fill({ color: 0xb8844f, alpha: 0.09 });
    bg.ellipse(table.cx, table.cy, table.rx - 5, table.ry - 5).stroke({ width: 1, color: COLORS.accent, alpha: 0.95 });
    bg.ellipse(table.cx, table.cy, table.rx - 10, table.ry - 10).stroke({ width: 1, color: COLORS.accent, alpha: 0.26 });
    this.app.stage.addChild(bg);
  }

  // ---------- 每帧状态重建 ----------

  private render(view: GameView): void {
    if (!this.app || !this.content) return;
    const prev = this.prev;
    this.prev = view;
    if (!prev || prev.handId !== view.handId) this.clearFx();
    this.clearContent();
    const reducedMotion = typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const anim = SPEED_ANIM[this.speed] > 0 && !reducedMotion;

    this.drawBoard(view, prev, anim);
    this.drawPot(view);
    for (const seat of this.sortSeats(view.seats)) this.drawSeat(view, seat, prev, anim);
    // 下注额/筹码最后画：任何座位框或底牌都不能盖住它。
    for (const seat of view.seats) this.drawBetChips(view, seat, prev, anim);
    this.exposeDebugLayout(view);
  }

  private sortSeats(seats: SeatView[]): SeatView[] {
    const order = this.layout.seatOrder;
    return [...seats].sort((a, b) => order.indexOf(a.seat) - order.indexOf(b.seat));
  }

  private clearContent(): void {
    if (!this.content) return;
    const removed = this.content.removeChildren();
    for (const child of removed) child.destroy({ children: true });
  }

  /** 动画层跨状态更新保留；新的一手开始时才清空。 */
  private clearFx(): void {
    this.tweens = [];
    if (!this.fx) return;
    const removed = this.fx.removeChildren();
    for (const child of removed) child.destroy({ children: true });
  }

  private drawInfo(view: GameView): void {
    void view;
  }

  private drawBoard(view: GameView, prev: GameView | null, anim: boolean): void {
    if (!this.content) return;
    const { board } = this.layout;
    const total = board.w * 5 + board.gap * 4;
    const left = board.cx - total / 2;
    const deck = { x: this.layout.table.cx, y: this.layout.table.cy + this.layout.table.ry - 18 };
    const sameHand = prev?.handId === view.handId;
    const prevCount = sameHand ? (prev?.board.length ?? 0) : 0;

    for (let i = 0; i < view.board.length; i++) {
      const x = left + i * (board.w + board.gap);
      const y = board.cy - board.h / 2;
      const card = view.board[i];
      if (!card) continue;
      const box = makeCard(card, board.w, board.h);
      box.position.set(x, y);
      this.content.addChild(box);
      if (anim && i >= prevCount && this.fx) {
        const flying = makeCard(card, board.w, board.h);
        this.fx.addChild(flying);
        this.addTween(
          flying,
          deck.x - board.w / 2,
          deck.y - board.h / 2,
          x,
          y,
          140,
          1,
          true,
        );
      }
    }
  }

  private drawPot(view: GameView): void {
    if (!this.content) return;
    const { board } = this.layout;
    const boardTop = board.cy - board.h / 2;
    const street = makeText(`${STREET_LABEL[view.street] ?? ""}`, COLORS.ink3, 9, "center");
    const streetY = boardTop - (this.mode === "mobile" ? 48 : 50);
    street.position.set(board.cx, streetY);
    const potSize = this.mode === "mobile" ? 17 : 22;
    const text = makeText(`${view.pot}`, COLORS.cream, potSize, "right", "700");
    const potY = boardTop - (this.mode === "mobile" ? 30 : 32);
    text.position.set(board.cx - 2, potY);
    const unit = makeText("bb", COLORS.gold, this.mode === "mobile" ? 10 : 12, "left", "600");
    unit.position.set(board.cx + 7, potY + (this.mode === "mobile" ? 4 : 5));
    this.content.addChild(street, text, unit);
  }

  /**
   * 底牌/亮牌的落点：自己优先放在座位上方；顶部座位放不下时放下方，
   * 其他座位朝桌心方向放。最后统一夹到画布内，所有牌都完整可见。
   */
  private cardSpot(seat: SeatView, slot: SeatSlot): { x: number; y: number } {
    const { table, plateW, plateH, width, height } = this.layout;
    let spot: { x: number; y: number };
    if (seat.isHero) {
      const heroGap = this.mode === "mobile" ? 33 : this.mode === "pc" ? 30 : 36;
      const above = slot.y - (plateH / 2 + heroGap);
      spot =
        above > 24
          ? { x: slot.x, y: above }
          : { x: slot.x, y: slot.y + plateH / 2 + 24 };
    } else if (slot.y < table.cy - table.ry * 0.7) {
      // On the foldable/tablet layout the center lane is shared by the pot
      // label, so move the top seat's exposed cards beside its nameplate.
      // Other layouts keep the cards on the table-facing side of the plate.
      spot = this.mode === "pc" || this.mode === "tablet"
        ? { x: slot.x + plateW / 2 + 34, y: slot.y }
        : { x: slot.x, y: slot.y + plateH / 2 + 24 };
    } else if (slot.x < table.cx) {
      // Side seats send their cards above the plate, away from hero cards and the board.
      spot = { x: slot.x, y: slot.y - plateH / 2 - 24 };
    } else {
      spot = { x: slot.x, y: slot.y - plateH / 2 - 24 };
    }
    const marginX = seat.isHero ? 38 : 22;
    const marginY = seat.isHero ? 20 : 14;
    return {
      x: Math.min(width - marginX, Math.max(marginX, spot.x)),
      y: Math.min(height - marginY, Math.max(marginY, spot.y)),
    };
  }

  private drawSeat(view: GameView, seat: SeatView, prev: GameView | null, anim: boolean): void {
    if (!this.content) return;
    const slot = this.layout.seats[seat.seat];
    if (!slot) return;
    const { plateW, plateH } = this.layout;
    const plate = new Container();
    plate.position.set(slot.x - plateW / 2, slot.y - plateH / 2);
    plate.alpha = seat.folded ? 0.48 : 1;

    const g = new Graphics();
    g.roundRect(1, 2, plateW, plateH, 4).fill({ color: 0x000000, alpha: 0.28 });
    g.roundRect(0, 0, plateW, plateH, 4)
      .fill(seat.folded ? 0x18221f : 0x101b17)
      .stroke({ width: 1, color: seat.folded ? COLORS.ink3 : COLORS.accent });
    if (seat.winnerAmount > 0) {
      g.rect(-1, -1, plateW + 2, plateH + 2).stroke({ width: 1, color: COLORS.gold });
    } else if (view.toAct === seat.seat) {
      g.rect(-1, -1, plateW + 2, plateH + 2).stroke({ width: 1, color: COLORS.gold });
    }
    plate.addChild(g);

    const name = makeText(seat.isHero ? "你 · 玩家" : seat.name, seat.folded ? COLORS.ink3 : COLORS.ink, 11);
    name.position.set(9, 5);
    plate.addChild(name);

    const stack = makeText(`${seat.stack}`, seat.folded ? COLORS.ink3 : COLORS.ink2, 15, "left", "700");
    stack.position.set(9, 20);
    plate.addChild(stack);
    const bb = makeText("bb", seat.folded ? COLORS.ink3 : COLORS.ink2, 9, "left", "600");
    bb.position.set(9 + stack.width + 5, 25);
    plate.addChild(bb);

    if (seat.blind) {
      const bx = plateW - 31;
      const by = 5;
      const badge = new Graphics()
        .roundRect(bx, by, 24, 15, 3)
        .fill(COLORS.surface)
        .stroke({ width: 1, color: COLORS.accent });
      plate.addChild(badge);
      const blind = makeText(seat.blind.toUpperCase(), COLORS.accent, 8, "center");
      blind.anchor.set(0.5, 0.5);
      blind.position.set(bx + 12, by + 7.5);
      plate.addChild(blind);
    }

    if (seat.isButton) {
      const bx = seat.isHero ? plateW + 4 : plateW - 16;
      const by = seat.isHero ? plateH / 2 - 7 : -8;
      const badge = new Graphics()
        .roundRect(bx, by, 14, 14, 3)
        .fill(COLORS.surface)
        .stroke({ width: 2, color: COLORS.ink });
      plate.addChild(badge);
      const d = makeText("D", COLORS.ink, 12, "center");
      d.anchor.set(0.5, 0.5);
      d.position.set(bx + 6, by + 6);
      plate.addChild(d);
    }

    const note = (seat as TableSeat).note ?? null;
    if (note !== null || seat.thinking) {
      const below = slot.y - plateH / 2 < 20;
      const offline = note !== null && note.startsWith("重连");
      const hint = makeText(
        note ?? "思考中…",
        offline ? COLORS.red : COLORS.accent,
        note !== null ? 10 : 12,
        "center",
      );
      let hintY = below ? plateH + 6 : -16;
      if (seat.isHero) {
        // 自己座位的倒计时/状态不能被自己的手牌盖住：放在手牌的另一侧。
        const spot = this.cardSpot(seat, slot);
        const plateTop = slot.y - plateH / 2;
        const cardHalf = seat.holeCards ? (this.mode === "mobile" ? 27 : 24) : 0;
        const absoluteY =
          spot.y < slot.y ? spot.y - cardHalf - 12 : spot.y + cardHalf + 12;
        hintY = absoluteY - plateTop;
        hintY = Math.min(hintY, this.layout.height - 2 - plateTop);
      }
      hint.position.set(plateW / 2, hintY);
      plate.addChild(hint);
    }

    this.content.addChild(plate);

    if (seat.winnerAmount > 0) {
      // 赢家提示放在名牌外，避免遮住 stack / bb；靠近名牌但不盖牌。
      const badgeW = 42;
      const badgeH = 14;
      const rightX = slot.x + plateW / 2 + 4;
      const leftX = slot.x - plateW / 2 - badgeW - 4;
      const bx = rightX + badgeW <= this.layout.width - 2 ? rightX : leftX;
      const by = Math.min(this.layout.height - badgeH - 2, Math.max(2, slot.y - plateH / 2));
      const badge = new Graphics()
        .roundRect(0, 0, badgeW, badgeH, 3)
        .fill(COLORS.gold)
        .stroke({ width: 1, color: COLORS.ink });
      badge.position.set(bx, by);
      const win = makeText(`+${seat.winnerAmount}`, COLORS.ink, 9, "center", "700");
      win.position.set(bx + badgeW / 2, by + 2);
      this.content.addChild(badge, win);
    }

    // 底牌：自己看自己的；摊牌时对手亮牌；其余对手只画牌背。
    if (seat.holeCards) {
      const hero = seat.isHero;
      const w = hero ? (this.mode === "mobile" ? 39 : 42) : 28;
      const h = hero ? (this.mode === "mobile" ? 54 : 48) : (this.mode === "pc" && slot.y < this.layout.table.cy ? 32 : 40);
      const gap = hero ? 4 : 3;
      const spot = this.cardSpot(seat, slot);
      const startX = spot.x - (w * 2 + gap) / 2;
      for (let i = 0; i < 2; i++) {
        const card = makeCard(seat.holeCards[i]!, w, h);
        card.position.set(startX + i * (w + gap), spot.y - h / 2);
        this.content.addChild(card);
      }
    } else if (seat.hasHoleCards && !seat.isHero) {
      const spot = this.cardSpot(seat, slot);
      for (let i = 0; i < 2; i++) {
        const back = makeCardBack(24, 36);
        back.position.set(spot.x - 25 + i * 26, spot.y - 18);
        this.content.addChild(back);
      }
    }

    // 发牌动画：新一手时自己的两张牌从牌堆位置飞出来
    if (anim && seat.isHero && seat.holeCards && prev && prev.handId !== view.handId) {
      // 由于上面的循环已经画好，这里给整个 content 中最后两张牌做动画会过于取巧；
      // 改为在牌堆位置画一份替身再淡出，视觉上就是发牌。
      const deck = { x: this.layout.table.cx, y: this.layout.table.cy + this.layout.table.ry - 18 };
      for (let i = 0; i < 2; i++) {
        const flying = makeCard(seat.holeCards[i]!, 42, 60);
        flying.position.set(deck.x - 11, deck.y - 15);
        this.fx?.addChild(flying);
        const spot = this.cardSpot(seat, slot);
        this.addTween(
          flying,
          deck.x - 11,
          deck.y - 15,
          spot.x - 46 + i * 46,
          spot.y - 30,
          140,
          0,
          true,
        );
      }
    }
  }

  /** 本街下注只显示金额，筹码图形由数字语义替代。 */
  private betSpot(seat: SeatView, slot: SeatSlot): { x: number; y: number } {
    const { table, plateW, plateH } = this.layout;
    if (!seat.isHero && slot.y < table.cy - table.ry * 0.7) {
      // 顶部座位：金额放在牌组外侧，避开底池与公共牌。
      return { x: table.cx + (this.mode === "pc" ? 89 : 0), y: this.mode === "pc" ? slot.y + plateH / 2 + 24 : slot.y + plateH / 2 + 158 };
    }
    if (!seat.isHero && slot.x !== table.cx) {
      if (this.mode === "pc") {
        // 横向桌面给侧边座位留出朝桌心的独立金额槽，避开相邻座位的牌组。
        return {
          x: slot.x < table.cx ? slot.x + plateW / 2 + 38 : slot.x - plateW / 2 - 38,
          y: slot.y,
        };
      }
      // Side seats have no safe horizontal gap between their neighbours; put
      // the amount below the nameplate where it stays outside cards and text.
      return { x: slot.x, y: slot.y + plateH / 2 + 30 };
    }
    if (!seat.isHero && slot.x < table.cx) {
      // 左侧座位：数字朝桌心，但要越过整组牌面。
      return { x: slot.x + plateW / 2 + 18 + 60 + 16, y: slot.y };
    }
    if (!seat.isHero && slot.x > table.cx) {
      return { x: slot.x - plateW / 2 - 18 - 60 - 16, y: slot.y };
    }
    const dir = unitToward({ x: table.cx, y: table.cy }, slot);
    return { x: slot.x + dir.x * 74, y: slot.y + dir.y * 74 };
  }

  private drawBetChips(
    view: GameView,
    seat: SeatView,
    prev: GameView | null,
    anim: boolean,
  ): void {
    if (!this.content || seat.committedThisStreet <= 0) return;
    const slot = this.layout.seats[seat.seat];
    if (!slot) return;
    const { x: bx, y: by } = this.betSpot(seat, slot);
    const bet = new Container();
    const amount = makeText(`${seat.committedThisStreet}`, COLORS.cream, 13, "right", "700");
    const unit = makeText("bb", COLORS.gold, 9, "left", "600");
    amount.position.set(-2, -7);
    unit.position.set(2, -4);
    bet.addChild(amount, unit);
    bet.position.set(bx, by);
    this.content.addChild(bet);
    void view;
    void prev;
    void anim;
  }

  /** E2E-only geometry contract used to catch clipped seats and overlapping pot labels. */
  private exposeDebugLayout(view: GameView): void {
    if (!(import.meta.env.DEV || import.meta.env.VITE_E2E === "1")) return;
    const { width, height, board, plateW, plateH } = this.layout;
    const boardTop = board.cy - board.h / 2;
    const boardTotal = board.w * 5 + board.gap * 4;
    const boardLeft = board.cx - boardTotal / 2;
    const seats = view.seats.map((seat) => {
      const slot = this.layout.seats[seat.seat]!;
      const spot = this.cardSpot(seat, slot);
      const cardW = seat.isHero ? (this.mode === "mobile" ? 39 : 42) : 28;
      const cardH = seat.isHero ? (this.mode === "mobile" ? 54 : 48) : (this.mode === "pc" && slot.y < this.layout.table.cy ? 32 : 40);
      return {
        seat: seat.seat,
        isHero: seat.isHero,
        plate: { x: slot.x - plateW / 2, y: slot.y - plateH / 2, width: plateW, height: plateH },
        cards: seat.holeCards || seat.hasHoleCards ? { x: spot.x - cardW, y: spot.y - cardH / 2, width: cardW * 2 + 3, height: cardH } : null,
        button: seat.isButton ? { x: slot.x + plateW / 2 + (seat.isHero ? 4 : -16), y: slot.y - plateH / 2 + (seat.isHero ? plateH / 2 - 7 : -8), width: 14, height: 14 } : null,
        bet: seat.committedThisStreet > 0 ? (() => { const bet = this.betSpot(seat, slot); return { x: bet.x - 30, y: bet.y - 12, width: 60, height: 24 }; })() : null,
      };
    });
    const potY = boardTop - (this.mode === "mobile" ? 30 : 32);
    const streetY = boardTop - (this.mode === "mobile" ? 48 : 50);
    const texts = [
      { id: "street", group: "pot", x: board.cx - 42, y: streetY, width: 84, height: 12 },
      { id: "pot", group: "pot", x: board.cx - 42, y: potY, width: 40, height: 24 },
      { id: "pot-unit", group: "pot", x: board.cx + 4, y: potY + 2, width: 28, height: 18 },
      ...seats.flatMap((seat) => [
        { id: `plate-${seat.seat}`, group: `plate-${seat.seat}`, ...seat.plate },
        ...(seat.button ? [{ id: `button-${seat.seat}`, group: `plate-${seat.seat}`, ...seat.button }] : []),
        ...(seat.bet ? [{ id: `bet-${seat.seat}`, group: `bet-${seat.seat}`, ...seat.bet }] : []),
        ...(view.seats.find((candidate) => candidate.seat === seat.seat)?.winnerAmount ? [{ id: `winner-${seat.seat}`, group: `winner-${seat.seat}`, x: seat.plate.x + seat.plate.width + 4, y: seat.plate.y, width: 42, height: 14 }] : []),
      ]),
    ];
    const debug = {
      canvas: { x: 0, y: 0, width, height },
      board: view.board.map((_, i) => ({ x: boardLeft + i * (board.w + board.gap), y: boardTop, width: board.w, height: board.h })),
      pot: { x: board.cx - 72, y: streetY, width: 144, height: potY + 24 - streetY },
      texts,
      rendererResolution: this.app?.renderer.resolution ?? 1,
      seats,
    };
    (globalThis as typeof globalThis & { __PP_TABLE_DEBUG__?: unknown }).__PP_TABLE_DEBUG__ = debug;
  }

  // ---------- 补间动画 ----------

  private addTween(
    target: Container,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    duration: number,
    toAlpha = 1,
    destroyAtEnd = false,
  ): void {
    const factor = SPEED_ANIM[this.speed];
    if (factor <= 0) {
      target.position.set(toX, toY);
      target.alpha = toAlpha;
      return;
    }
    target.position.set(fromX, fromY);
    this.tweens.push({
      target,
      fromX,
      fromY,
      toX,
      toY,
      fromAlpha: target.alpha,
      toAlpha,
      elapsed: 0,
      duration: duration * factor,
      destroyAtEnd,
    });
  }

  private tick = (): void => {
    if (!this.app || this.tweens.length === 0) return;
    const dt = this.app.ticker.deltaMS;
    const alive: Tween[] = [];
    for (const tw of this.tweens) {
      tw.elapsed += dt;
      const t = Math.min(1, tw.elapsed / Math.max(1, tw.duration));
      tw.target.position.set(
        tw.fromX + (tw.toX - tw.fromX) * t,
        tw.fromY + (tw.toY - tw.fromY) * t,
      );
      tw.target.alpha = tw.fromAlpha + (tw.toAlpha - tw.fromAlpha) * t;
      if (t < 1) {
        alive.push(tw);
      } else if (tw.destroyAtEnd) {
        tw.target.destroy({ children: true });
      }
    }
    this.tweens = alive;
  };
}

export function baseSizeOf(mode: LayoutMode): { width: number; height: number } {
  return BASE_SIZE[mode];
}
