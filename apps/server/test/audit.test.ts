// 消息审计（PLAN 13）：记录每个客户端收到的全部消息，断言——
// 1. 每条消息能通过 serverMessageSchema 校验；
// 2. 消息里出现的任何牌，要么是自己的底牌，要么是已经通过公开渠道（board 字段 / 公开事件）亮出的牌；
//    也就是说：别人的底牌不会在摊牌前泄露，未发出的牌绝不下发；
// 3. showdown 事件只出现在手牌结束处（它后面的同手事件只能是 showdown/award/uncalled-return/hand-end）；
// 4. 与服务器真值（lastHandHistory）对照：每个客户端看到的自己底牌、摊牌亮牌都与引擎一致。
import { afterEach, describe, expect, it } from "vitest";
import type { Card } from "@pp/evaluator";
import { serverMessageSchema, type ServerMessage as SMsg } from "@pp/protocol";
import {
  createRoom,
  defaultRoomBody,
  sleep,
  startServer,
  TestClient,
  type TestServer,
} from "./helpers";

let srv: TestServer | null = null;
afterEach(async () => {
  await srv?.close();
  srv = null;
});

const CARD_RE = /^[2-9TJQKA][cdhs]$/;

function* cardTokens(x: unknown): Generator<string> {
  if (typeof x === "string") {
    if (CARD_RE.test(x)) yield x;
  } else if (Array.isArray(x)) {
    for (const v of x) yield* cardTokens(v);
  } else if (x && typeof x === "object") {
    for (const v of Object.values(x)) yield* cardTokens(v);
  }
}

/** 一条消息里通过合法渠道新亮出的牌：obs 的 board/holeCards(自己的)/公开事件；快照的公共 board */
function legitCardsOf(m: SMsg): Set<string> {
  const out = new Set<string>();
  if (m.type === "obs") {
    for (const c of m.observation.board) out.add(c);
    if (m.observation.holeCards) for (const c of m.observation.holeCards) out.add(c);
    for (const e of m.observation.events) {
      if (e.type === "board") for (const c of e.cards) out.add(c);
      if (e.type === "showdown") for (const c of e.cards) out.add(c);
    }
  }
  if (m.type === "room" && m.snapshot.hand) {
    for (const c of m.snapshot.hand.board) out.add(c);
  }
  return out;
}

function auditClient(c: TestClient): { leaked: string[]; badOrder: string[]; badSchema: number } {
  const allowed = new Set<string>();
  const leaked: string[] = [];
  const badOrder: string[] = [];
  let badSchema = 0;
  for (const m of c.msgs) {
    if (!serverMessageSchema.safeParse(m).success) badSchema++;
    const legit = legitCardsOf(m);
    for (const t of cardTokens(m)) {
      if (!allowed.has(t) && !legit.has(t)) {
        leaked.push(`${t} @ ${m.type}`);
      }
    }
    for (const t of legit) allowed.add(t);
    // showdown 只能出现在手尾
    if (m.type === "obs") {
      let seenShowdown = false;
      for (const e of m.observation.events) {
        if (e.type === "hand-start") seenShowdown = false;
        else if (e.type === "showdown") seenShowdown = true;
        else if (seenShowdown && (e.type === "action" || e.type === "board" || e.type === "post-blind")) {
          badOrder.push(`hand${m.observation.handId}: ${e.type} after showdown`);
        }
      }
    }
  }
  return { leaked, badOrder, badSchema };
}

describe("消息审计", () => {
  it("5 真人 + 1 AI 打 15 手：无他人底牌/未发牌泄露，与真值一致", async () => {
    srv = await startServer({ actionTimeoutMs: 10_000, nextHandDelayMs: 150, botThinkScale: 0 });
    // 开补码：破产的真人由 TestClient 自动补回，15 手必然发完，不再靠运气
    const { json } = await createRoom(srv.url, { ...defaultRoomBody, allowRebuy: true });
    const roomId = json.roomId as string;

    const clients: TestClient[] = [];
    for (let i = 0; i < 5; i++) {
      const c = await TestClient.connect(srv.wsUrl);
      const j = await c.join(roomId, `p${i}`, i === 0 ? (json.hostToken as string) : undefined);
      expect(j.type).toBe("joined");
      clients.push(c);
    }
    for (let i = 0; i < 5; i++) clients[i]!.send({ type: "sit", seat: i });
    const host = clients[0]!;
    host.send({ type: "add-bot", seat: 5, style: "reg", difficulty: "hard" });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats.every((s) => s !== null));

    for (const c of clients) c.autoPlay = true;
    host.send({ type: "start" });

    // 等 15 手；每手结束（turn:null 到 nextHandDelay 之间）用真值对照该手底牌
    const room = srv.gs.manager.rooms.get(roomId)!;
    let seen = 0;
    const deadline = Date.now() + 45_000;
    while (seen < 15) {
      if (Date.now() > deadline) throw new Error(`only ${seen}/15 hands`);
      const ends = host.msgs.filter((m) => m.type === "turn" && m.seat === null).length;
      if (ends > seen) {
        seen = ends;
        await sleep(50); // turn:null 与终局 obs 同拍发出，等它落地再对照
        const hist = room.lastHandHistory;
        expect(hist).not.toBeNull();
        for (const c of clients) {
          if (c.seat === null || !(c.seat in hist!.holeCards)) continue;
          const obs = [...c.msgs]
            .reverse()
            .find(
              (m): m is Extract<SMsg, { type: "obs" }> =>
                m.type === "obs" && m.observation.handId === hist!.id,
            );
          expect(obs, `client seat${c.seat} missing obs for hand ${hist!.id}`).toBeTruthy();
          // 自己看到的底牌 = 真值
          expect(obs!.observation.holeCards).toEqual(hist!.holeCards[c.seat]);
          // 自己看到的摊牌亮牌 ⊆ 真值亮出的牌（引擎只亮到场上的）
          const revealed = new Set<Card>(
            hist!.events.flatMap((e) => (e.type === "showdown" ? e.cards : [])),
          );
          for (const e of obs!.observation.events) {
            if (e.type === "showdown") for (const card of e.cards) expect(revealed.has(card)).toBe(true);
          }
        }
      }
      await sleep(30);
    }

    for (const c of clients) {
      const r = auditClient(c);
      expect(r.badSchema, `seat${c.seat} schema failures`).toBe(0);
      expect(r.leaked, `seat${c.seat} leaked cards`).toEqual([]);
      expect(r.badOrder, `seat${c.seat} bad event order`).toEqual([]);
    }
    for (const c of clients) c.close();
  }, 60_000);
});
