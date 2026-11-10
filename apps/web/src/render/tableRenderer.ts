// PixiJS 渲染层：所有素材（牌桌、牌、筹码、头像）都由 Graphics 代码生成，不加载图片。
// 基础分辨率固定（PC 480×270 / 手机 270×480），CSS 整数倍放大 + pixelated。
import { Application, Container, Graphics, Text } from "pixi.js";
import type { Card } from "@pp/evaluator";
import type { GameView, SeatView, Speed } from "../game/controller";
import { BASE_SIZE, type LayoutMode } from "../game/layout";

const FONT = "Fusion Pixel, PingFang SC, Hiragino Sans GB, monospace";

const COLORS = {
  paper: 0xf3ecd9,
  surface: 0xfffaf0,
  ink: 0x241d12,
  ink2: 0x5f5138,
  ink3: 0x8a795d,
  cream: 0xf7f1de,
  accent: 0xd95f2b,
  gold: 0xe0a92c,
  felt: 0x2f6b4a,
  feltDark: 0x285c40,
  feltEdge: 0x17392a,
  red: 0xc8321f,
  blue: 0x2f6f9f,
  green: 0x2c7a4b,
  back: 0xb8442a,
} as const;

const SUIT_COLORS: Record<string, number> = {
  s: COLORS.ink,
  h: COLORS.red,
  d: COLORS.blue,
  c: COLORS.green,
};

const SUIT_PIXELS: Record<string, readonly string[]> = {
  s: ["00100", "01110", "11111", "11111", "00100", "01110"],
  h: ["01010", "11111", "11111", "01110", "00100", "00000"],
  d: ["00100", "01110", "11111", "11111", "01110", "00100"],
  c: ["00100", "01110", "00100", "11011", "11111", "01110"],
};

const AVATAR_COLORS = [0xd95f2b, 0x2f6f9f, 0x2c7a4b, 0x7d5ba6, 0x9a6b2f, 0xb03a4a];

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
  table: { cx: 240, cy: 132, rx: 164, ry: 82 },
  plateW: 88,
  plateH: 40,
  seats: {
    0: { x: 240, y: 240 },
    1: { x: 52, y: 198 },
    2: { x: 64, y: 66 },
    3: { x: 240, y: 30 },
    4: { x: 416, y: 66 },
    5: { x: 428, y: 198 },
  },
  board: { cx: 240, cy: 116, w: 24, h: 32, gap: 4 },
  pot: { x: 240, y: 156 },
  seatOrder: [3, 2, 4, 1, 5, 0],
};

const TABLET_LAYOUT: RenderLayout = {
  width: 425,
  height: 340,
  table: { cx: 212, cy: 174, rx: 200, ry: 143 },
  plateW: 88,
  plateH: 40,
  seats: {
    0: { x: 212, y: 306 },
    1: { x: 48, y: 250 },
    2: { x: 48, y: 92 },
    3: { x: 212, y: 30 },
    4: { x: 377, y: 92 },
    5: { x: 377, y: 250 },
  },
  board: { cx: 212, cy: 156, w: 24, h: 32, gap: 4 },
  pot: { x: 212, y: 198 },
  seatOrder: [3, 2, 4, 1, 5, 0],
};

const MOBILE_LAYOUT: RenderLayout = {
  width: 270,
  height: 480,
  table: { cx: 135, cy: 232, rx: 104, ry: 160 },
  plateW: 84,
  plateH: 40,
  seats: {
    0: { x: 135, y: 446 },
    1: { x: 44, y: 340 },
    2: { x: 44, y: 112 },
    3: { x: 135, y: 28 },
    4: { x: 226, y: 112 },
    5: { x: 226, y: 340 },
  },
  board: { cx: 135, cy: 224, w: 20, h: 28, gap: 4 },
  pot: { x: 135, y: 262 },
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
): Text {
  const t = new Text({
    text,
    style: {
      fontFamily: FONT,
      fontSize: size,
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
  const pixels = SUIT_PIXELS[suit] ?? SUIT_PIXELS.s!;
  const g = new Graphics();
  pixels.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "1") g.rect(x, y, 1, 1).fill(color);
    }
  });
  container.addChild(g);
  container.scale.set(scale);
  return container;
}

function makeCard(card: Card, w: number, h: number): Container {
  const box = new Container();
  const suit = card.slice(1);
  const color = SUIT_COLORS[suit] ?? COLORS.ink;
  const shadow = new Graphics().rect(2, 2, w, h).fill({ color: COLORS.ink, alpha: 0.35 });
  const face = new Graphics()
    .rect(0, 0, w, h)
    .fill(0xfffdf6)
    .stroke({ width: 2, color: COLORS.ink });
  box.addChild(shadow, face);

  // 角落 rank 只放一个字符（10 用 T），像素字体 12px 正好放进 20px 宽的牌。
  const rank = makeText(card.slice(0, 1), color, 12);
  rank.position.set(2, 0);
  box.addChild(rank);

  const glyph = suitGlyph(suit, w >= 22 ? 2 : 1);
  glyph.position.set(w - (w >= 22 ? 12 : 7), h - (w >= 22 ? 14 : 7));
  box.addChild(glyph);
  return box;
}

function makeCardBack(w: number, h: number): Container {
  const box = new Container();
  const shadow = new Graphics().rect(2, 2, w, h).fill({ color: COLORS.ink, alpha: 0.35 });
  const face = new Graphics()
    .rect(0, 0, w, h)
    .fill(COLORS.back)
    .stroke({ width: 2, color: COLORS.ink });
  const pattern = new Graphics();
  for (let y = 3; y < h - 2; y += 4) {
    pattern.rect(3, y, w - 6, 1).fill({ color: 0xd95f2b, alpha: 0.85 });
  }
  box.addChild(shadow, face, pattern);
  return box;
}

function chipIcon(size: number): Graphics {
  return new Graphics()
    .rect(0, 0, size, size)
    .fill(COLORS.red)
    .stroke({ width: 1, color: COLORS.ink })
    .rect(2, 2, size - 4, size - 4)
    .fill(COLORS.cream);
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
      width: this.layout.width,
      height: this.layout.height,
      background: COLORS.paper,
      antialias: false,
      autoDensity: false,
      resolution: 1,
      roundPixels: true,
      powerPreference: "low-power",
    });
    if (this.destroyed) {
      app.destroy({ removeView: true }, { children: true });
      return;
    }
    this.app = app;
    const canvas = app.canvas as HTMLCanvasElement;
    canvas.style.imageRendering = "pixelated";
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
    for (let x = 0; x < width; x += 16) {
      bg.rect(x, 0, 1, height).fill({ color: COLORS.ink, alpha: 0.035 });
    }
    for (let y = 0; y < height; y += 16) {
      bg.rect(0, y, width, 1).fill({ color: COLORS.ink, alpha: 0.035 });
    }
    bg.ellipse(table.cx + 4, table.cy + 5, table.rx + 7, table.ry + 7).fill({
      color: COLORS.ink,
      alpha: 0.28,
    });
    bg.ellipse(table.cx, table.cy, table.rx + 7, table.ry + 7).fill(COLORS.feltEdge);
    bg.ellipse(table.cx, table.cy, table.rx, table.ry).fill(COLORS.felt);
    bg.ellipse(table.cx, table.cy, table.rx - 4, table.ry - 4).stroke({
      width: 2,
      color: COLORS.feltDark,
      alpha: 0.9,
    });
    this.app.stage.addChild(bg);
  }

  // ---------- 每帧状态重建 ----------

  private render(view: GameView): void {
    if (!this.app || !this.content) return;
    const prev = this.prev;
    this.prev = view;
    if (!prev || prev.handId !== view.handId) this.clearFx();
    this.clearContent();
    const anim = SPEED_ANIM[this.speed] > 0;

    this.drawInfo(view);
    this.drawBoard(view, prev, anim);
    this.drawPot(view);
    for (const seat of this.sortSeats(view.seats)) this.drawSeat(view, seat, prev, anim);
    // 下注额/筹码最后画：任何座位框或底牌都不能盖住它。
    for (const seat of view.seats) this.drawBetChips(view, seat, prev, anim);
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
    if (!this.content) return;
    const { width } = this.layout;
    const wide = this.mode === "pc" || this.mode === "tablet";
    const label = (view as TableView).tableLabel ?? "自由桌";
    const title = makeText(wide ? `PIXEL POKER · ${label}` : label, COLORS.ink, 12);
    title.position.set(8, 6);
    this.content.addChild(title);

    const hand = makeText(`第 ${view.handId} 手`, COLORS.ink2, 12, "right");
    hand.position.set(width - 8, 6);
    this.content.addChild(hand);

    if (wide) {
      const blinds = makeText(`盲注 ${view.smallBlind}/${view.bigBlind}`, COLORS.ink3, 12, "right");
      blinds.position.set(width - 8, 20);
      this.content.addChild(blinds);
    }
  }

  private drawBoard(view: GameView, prev: GameView | null, anim: boolean): void {
    if (!this.content) return;
    const { board } = this.layout;
    const total = board.w * 5 + board.gap * 4;
    const left = board.cx - total / 2;
    const deck = { x: this.layout.table.cx, y: this.layout.table.cy + this.layout.table.ry - 18 };
    const sameHand = prev?.handId === view.handId;
    const prevCount = sameHand ? (prev?.board.length ?? 0) : 0;

    for (let i = 0; i < 5; i++) {
      const x = left + i * (board.w + board.gap);
      const y = board.cy - board.h / 2;
      const card = view.board[i];
      if (!card) {
        const slot = new Graphics()
          .rect(x, y, board.w, board.h)
          .fill({ color: COLORS.ink, alpha: 0.08 })
          .stroke({ width: 1, color: COLORS.ink, alpha: 0.22 });
        this.content.addChild(slot);
        continue;
      }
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
          200,
          1,
          true,
        );
      }
    }
  }

  private drawPot(view: GameView): void {
    if (!this.content) return;
    const { pot } = this.layout;
    const text = makeText(
      `${STREET_LABEL[view.street] ?? ""} · 底池 ${view.pot}`,
      COLORS.cream,
      12,
      "center",
    );
    text.position.set(pot.x, pot.y - 6);
    this.content.addChild(text);
  }

  /**
   * 底牌/亮牌的落点：自己优先放在座位上方；顶部座位放不下时放下方，
   * 其他座位朝桌心方向放。最后统一夹到画布内，所有牌都完整可见。
   */
  private cardSpot(seat: SeatView, slot: SeatSlot): { x: number; y: number } {
    const { table, plateW, plateH, width, height } = this.layout;
    let spot: { x: number; y: number };
    if (seat.isHero) {
      const above = slot.y - (plateH / 2 + 24);
      spot =
        above > 24
          ? { x: slot.x, y: above }
          : { x: slot.x, y: slot.y + plateH / 2 + 24 };
    } else if (slot.y < table.cy) {
      spot = { x: slot.x - (plateW / 2 + 18), y: slot.y + 8 };
    } else {
      const dir = unitToward({ x: table.cx, y: table.cy }, slot);
      spot = { x: slot.x + dir.x * 54, y: slot.y + dir.y * 54 };
    }
    // 自己的牌 22×30，别人的牌背 10×14；留出半张牌 + 边缘的余量。
    const marginX = seat.isHero ? 24 : 12;
    const marginY = seat.isHero ? 16 : 8;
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
    g.rect(2, 3, plateW, plateH).fill({ color: COLORS.ink, alpha: 0.32 });
    g.rect(0, 0, plateW, plateH)
      .fill(seat.folded ? 0xd8d0bd : COLORS.surface)
      .stroke({ width: 2, color: COLORS.ink });
    if (seat.isHero) {
      g.rect(3, 3, plateW - 6, plateH - 6).stroke({ width: 1, color: COLORS.accent, alpha: 0.6 });
    }
    if (seat.winnerAmount > 0) {
      g.rect(-3, -3, plateW + 6, plateH + 6).stroke({ width: 2, color: COLORS.gold });
    } else if (view.toAct === seat.seat) {
      g.rect(-2, -2, plateW + 4, plateH + 4).stroke({ width: 2, color: COLORS.accent });
    }
    plate.addChild(g);

    const avatar = new Graphics()
      .rect(4, 4, 20, 20)
      .fill(seat.folded ? COLORS.ink3 : (AVATAR_COLORS[seat.seat] ?? COLORS.accent))
      .stroke({ width: 2, color: COLORS.ink });
    plate.addChild(avatar);
    const initial = makeText(seat.isHero ? "你" : seat.name.slice(0, 1), COLORS.cream, 12, "center");
    initial.anchor.set(0.5, 0.5);
    initial.position.set(14, 14);
    plate.addChild(initial);

    const name = makeText(seat.name, seat.folded ? COLORS.ink3 : COLORS.ink, 12);
    name.position.set(29, 2);
    plate.addChild(name);

    const chip = chipIcon(7);
    chip.position.set(29, 23);
    plate.addChild(chip);
    const stack = makeText(`${seat.stack}`, seat.folded ? COLORS.ink3 : COLORS.ink2, 12);
    stack.position.set(39, 20);
    plate.addChild(stack);

    if (seat.blind) {
      const bx = plateW - 22;
      const by = plateH - 12;
      const badge = new Graphics()
        .rect(bx, by, 20, 12)
        .fill(COLORS.surface)
        .stroke({ width: 1, color: COLORS.ink });
      plate.addChild(badge);
      const blind = makeText(seat.blind.toUpperCase(), COLORS.ink2, 10, "center");
      blind.anchor.set(0.5, 0.5);
      blind.position.set(bx + 10, by + 6);
      plate.addChild(blind);
    }

    if (seat.isButton) {
      const bx = plateW - 12;
      const by = -8;
      const badge = new Graphics()
        .rect(bx, by, 12, 12)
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
        const cardHalf = seat.holeCards ? 15 : 0;
        const absoluteY =
          spot.y < slot.y ? spot.y - cardHalf - 12 : spot.y + cardHalf + 12;
        hintY = absoluteY - plateTop;
        hintY = Math.min(hintY, this.layout.height - 2 - plateTop);
      }
      hint.position.set(plateW / 2, hintY);
      plate.addChild(hint);
    }

    if (seat.winnerAmount > 0) {
      // 赢得的筹码画在座位牌内部左下角，牌桌/底牌不会挡住
      const badge = new Graphics()
        .rect(3, plateH - 13, 34, 11)
        .fill(COLORS.gold)
        .stroke({ width: 1, color: COLORS.ink });
      plate.addChild(badge);
      const win = makeText(`+${seat.winnerAmount}`, COLORS.ink, 10);
      win.position.set(5, plateH - 14);
      plate.addChild(win);
    }
    this.content.addChild(plate);

    // 底牌：自己看自己的；摊牌时对手亮牌；其余对手只画牌背。
    if (seat.holeCards) {
      const hero = seat.isHero;
      const w = hero ? 22 : 16;
      const h = hero ? 30 : 22;
      const gap = 2;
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
        const back = makeCardBack(10, 14);
        back.position.set(spot.x - 11 + i * 12, spot.y - 7);
        this.content.addChild(back);
      }
    }

    // 发牌动画：新一手时自己的两张牌从牌堆位置飞出来
    if (anim && seat.isHero && seat.holeCards && prev && prev.handId !== view.handId) {
      // 由于上面的循环已经画好，这里给整个 content 中最后两张牌做动画会过于取巧；
      // 改为在牌堆位置画一份替身再淡出，视觉上就是发牌。
      const deck = { x: this.layout.table.cx, y: this.layout.table.cy + this.layout.table.ry - 18 };
      for (let i = 0; i < 2; i++) {
        const flying = makeCard(seat.holeCards[i]!, 22, 30);
        flying.position.set(deck.x - 11, deck.y - 15);
        this.fx?.addChild(flying);
        const spot = this.cardSpot(seat, slot);
        this.addTween(
          flying,
          deck.x - 11,
          deck.y - 15,
          spot.x - 24 + i * 24,
          spot.y - 15,
          220,
          0,
          true,
        );
      }
    }
  }

  /** 本街下注：筹码图标 + 数字，靠近桌心；在全部座位之后绘制，避免被座位框遮挡。 */
  private drawBetChips(
    view: GameView,
    seat: SeatView,
    prev: GameView | null,
    anim: boolean,
  ): void {
    if (!this.content || seat.committedThisStreet <= 0) return;
    const slot = this.layout.seats[seat.seat];
    if (!slot) return;
    const dir = unitToward({ x: this.layout.table.cx, y: this.layout.table.cy }, slot);
    const bx = slot.x + dir.x * 74;
    const by = slot.y + dir.y * 74;
    const bet = new Container();
    const icon = chipIcon(8);
    bet.addChild(icon);
    const amount = makeText(`${seat.committedThisStreet}`, COLORS.cream, 12);
    amount.position.set(11, 0);
    bet.addChild(amount);
    bet.position.set(bx - 14, by - 6);
    this.content.addChild(bet);
    if (
      anim &&
      prev &&
      prev.handId === view.handId &&
      seat.committedThisStreet >
        (prev.seats.find((s) => s.seat === seat.seat)?.committedThisStreet ?? 0)
    ) {
      const flying = chipIcon(8);
      const from = { x: slot.x + dir.x * 10, y: slot.y + dir.y * 10 };
      flying.position.set(from.x, from.y);
      this.fx?.addChild(flying);
      this.addTween(
        flying,
        from.x,
        from.y,
        this.layout.pot.x - 4,
        this.layout.pot.y + 6,
        260,
        0.2,
        true,
      );
    }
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
