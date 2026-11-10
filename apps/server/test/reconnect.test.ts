// 断线重连（PLAN 9.2）：60 秒宽限内重连回原座位；超时自动过牌/弃牌；宽限过后让座。
// 用 ManualClock 加速：时钟只在测试推进时走，结果确定。
import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage as SMsg } from "@pp/protocol";
import {
  createRoom,
  defaultRoomBody,
  sleep,
  startServer,
  TestClient,
  type TestServer,
} from "./helpers";
import type { ManualClock } from "../src/clock";
import type { Room } from "../src/room";

let srv: TestServer | null = null;
afterEach(async () => {
  await srv?.close();
  srv = null;
});

/** 推时钟 + 等 WS 飞一会；pred 满足即停。stepMs 是每步推进的虚拟毫秒 */
async function drive(
  clock: ManualClock,
  pred: () => boolean,
  maxIter = 500,
  stepMs = 25,
): Promise<void> {
  for (let i = 0; i < maxIter; i++) {
    if (pred()) return;
    clock.advance(stepMs);
    await sleep(8);
  }
  if (pred()) return;
  throw new Error("drive: predicate not met");
}

const seatOf = (c: TestClient, seat: number) =>
  c.lastRoom()?.snapshot.seats[seat] ?? undefined;

/** 等服务器侧真正把玩家标记为断线。
 *  不能看客户端消息：`connected:false` 的旧快照可能残留（第一次断线留下的），
 *  会让等待提前结束、宽限定时器还没注册就推时钟（曾造成偶发失败）。 */
async function waitDetached(room: Room, playerId: string): Promise<void> {
  for (let i = 0; i < 300 && room.playerById(playerId)?.connected !== false; i++) {
    await sleep(10);
  }
  expect(room.playerById(playerId)?.connected).toBe(false);
}

describe("断线重连", () => {
  it("60 秒内重连回原座位并拿到当前状态；超时自动过牌/弃牌；宽限过后让座", async () => {
    srv = await startServer({ nextHandDelayMs: 200 }, { manualClock: true });
    const clock = srv.clock!;
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;
    const room = srv.gs.manager.rooms.get(roomId)!;

    const host = await TestClient.connect(srv.wsUrl);
    expect((await host.join(roomId, "host", json.hostToken)).type).toBe("joined");
    const p2 = await TestClient.connect(srv.wsUrl);
    expect((await p2.join(roomId, "p2")).type).toBe("joined");
    const p2Token = p2.sessionToken!;

    host.send({ type: "sit", seat: 0 });
    p2.send({ type: "sit", seat: 1 });
    await host.waitNext(
      (m) => m.type === "room" && m.snapshot.seats[0] !== null && m.snapshot.seats[1] !== null,
    );

    p2.autoPlay = true;
    host.autoPlay = true;
    host.send({ type: "start" });
    // 推进到牌局真正开始（p2 拿到自己的底牌）
    await drive(clock, () => p2.lastObs()?.observation.holeCards != null);
    const handId1 = p2.lastObs()!.observation.handId;

    // —— 断线 → 宽限内重连 ——
    p2.terminate();
    await waitDetached(room, p2.playerId!); // 等服务器侧 detach 生效（时钟不动）
    clock.advance(30_000); // 推进 30s < 60s 宽限
    await sleep(20);

    const p2b = await TestClient.connect(srv.wsUrl);
    const j = await p2b.join(roomId, undefined, p2Token);
    expect(j.type).toBe("joined");
    if (j.type === "joined") expect(j.seat).toBe(1); // 回到原座位
    expect(p2b.playerId).toBe(p2.playerId); // 同一玩家
    // 收到当前房间快照 + 自己的 obs（同一手牌自己的底牌还在）
    await drive(clock, () => p2b.lastRoom() != null && p2b.lastObs() != null);
    // 宽限期由服务器下发，前端不再硬编码 60 秒
    expect(p2b.lastRoom()!.snapshot.reconnectGraceMs).toBe(srv.gs.config.reconnectGraceMs);
    expect(seatOf(p2b, 1)?.playerId).toBe(p2.playerId);
    expect(p2b.lastObs()!.observation.handId).toBeGreaterThanOrEqual(handId1);
    p2b.autoPlay = true;

    // —— 再次断线；这次放过宽限 ——
    p2b.autoPlay = false;
    p2b.terminate();
    await waitDetached(room, p2b.playerId!);
    // 宽限期内轮到 p2 时也会被自动处理（能过牌就过牌，否则弃牌）
    const handBefore = p2b.lastObs()?.observation.handId ?? 0;
    clock.advance(61_000);
    await sleep(20);
    // 座位被让出（本手进行中则等手结束；驱动几手等快照反映）
    await drive(clock, () => host.lastRoom()?.snapshot.seats[1] === null, 600);
    expect(seatOf(host, 1)).toBeUndefined();

    // 被让出的座位上的行动都被服务器自动处理：断线后 p2 的动作只有 check/fold
    const seat1Actions = host.msgs
      .filter((m): m is Extract<SMsg, { type: "obs" }> => m.type === "obs")
      .filter((m) => m.observation.handId > handBefore)
      .flatMap((m) => m.observation.events)
      .filter((e) => e.type === "action" && e.seat === 1);
    for (const e of seat1Actions) {
      if (e.type === "action") expect(["check", "fold"]).toContain(e.action.type);
    }

    // 会话 token 仍有效：可重连为未入座玩家再坐下
    const p2c = await TestClient.connect(srv.wsUrl);
    const j2 = await p2c.join(roomId, undefined, p2Token);
    expect(j2.type).toBe("joined");
    if (j2.type === "joined") expect(j2.seat).toBeNull();
    p2c.send({ type: "sit", seat: 1 });
    await p2c.waitNext(
      (m) => m.type === "room" && m.snapshot.seats[1]?.playerId === p2.playerId,
    );

    // —— 断线期间的超时处理：轮到断线者由服务器代打（只能 check/fold）——
    const handAtDisconnect = host.lastRoom()?.snapshot.hand?.handId ?? 0;
    p2c.terminate();
    await waitDetached(room, p2c.playerId!);
    host.autoPlay = true;
    await drive(
      clock,
      () =>
        host.msgs
          .filter((m): m is Extract<SMsg, { type: "obs" }> => m.type === "obs")
          .filter((m) => m.observation.handId > handAtDisconnect)
          .flatMap((m) => m.observation.events)
          .some(
            (e) =>
              e.type === "action" &&
              e.seat === 1 &&
              (e.action.type === "check" || e.action.type === "fold"),
          ),
      200,
      500, // 断线者的回合要等 30s 行动超时才由服务器代打，大步长跨过
    );

    host.close();
    p2c.terminate();
  }, 60_000);
});
