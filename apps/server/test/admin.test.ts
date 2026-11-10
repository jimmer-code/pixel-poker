// 房主权限：转移、踢人；动作校验：非本人回合/非法金额/伪造 token；补码与杂项校验。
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

let srv: TestServer | null = null;
afterEach(async () => {
  await srv?.close();
  srv = null;
});

async function drive(clock: ManualClock, pred: () => boolean, maxIter = 400, stepMs = 200): Promise<void> {
  for (let i = 0; i < maxIter; i++) {
    clock.advance(stepMs);
    await sleep(8);
    if (pred()) return;
  }
  throw new Error("drive: predicate not met");
}

const nextError = (c: TestClient) =>
  c.waitNext((m) => m.type === "error") as Promise<Extract<SMsg, { type: "error" }>>;

describe("房间管理与动作校验", () => {
  it("伪造 token / 坏房间 / 未 join 先发消息都被拒", async () => {
    srv = await startServer({}, { manualClock: true });
    const { json } = await createRoom(srv.url, defaultRoomBody);

    const c1 = await TestClient.connect(srv.wsUrl);
    const e1 = nextError(c1);
    c1.send({ type: "sit", seat: 0 }); // 还没 join
    expect((await e1).code).toBe("not-joined");

    const e2 = nextError(c1);
    c1.send({ type: "join", roomId: "no-such-room", name: "x" });
    expect((await e2).code).toBe("bad-room");

    const e3 = nextError(c1);
    c1.send({ type: "join", roomId: json.roomId, name: "x", token: "forged-token-123" });
    expect((await e3).code).toBe("bad-token");
    c1.close();
  });

  it("房主掉线后权限转移给下一位在线真人；非房主操作被拒", async () => {
    srv = await startServer({}, { manualClock: true });
    const clock = srv.clock!;
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;

    const host = await TestClient.connect(srv.wsUrl);
    await host.join(roomId, "host", json.hostToken);
    const p2 = await TestClient.connect(srv.wsUrl);
    await p2.join(roomId, "p2");
    const p3 = await TestClient.connect(srv.wsUrl);
    await p3.join(roomId, "p3");

    host.send({ type: "sit", seat: 0 });
    p2.send({ type: "sit", seat: 1 });
    p3.send({ type: "sit", seat: 2 });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[2] !== null);

    // p3 不是房主：start / kick / add-bot 都被拒
    const hostOnly: Parameters<TestClient["send"]>[0][] = [
      { type: "start" },
      { type: "kick", seat: 1 },
      { type: "add-bot", style: "rock", difficulty: "easy" },
    ];
    for (const msg of hostOnly) {
      const e = nextError(p3);
      p3.send(msg);
      expect((await e).code).toBe("not-host");
    }

    // 房主掉线 → 转移给座位号最小的在线真人（p2）
    host.terminate();
    await drive(clock, () => p2.lastRoom()?.snapshot.hostId === p2.playerId);
    expect(p2.lastRoom()!.snapshot.hostId).toBe(p2.playerId);

    // 原房主重连：身份保留但不再是房主
    const host2 = await TestClient.connect(srv.wsUrl);
    const j = await host2.join(roomId, undefined, host.sessionToken!);
    expect(j.type).toBe("joined");
    await drive(clock, () => host2.lastRoom()?.snapshot.hostId === p2.playerId);
    const host2Err = nextError(host2);
    host2.send({ type: "pause" });
    expect((await host2Err).code).toBe("not-host");

    host2.close();
    p2.close();
    p3.close();
  });

  it("踢人：座位让出、被踢者收到 kicked、旧 token 失效", async () => {
    srv = await startServer({}, { manualClock: true });
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;

    const host = await TestClient.connect(srv.wsUrl);
    await host.join(roomId, "host", json.hostToken);
    const p2 = await TestClient.connect(srv.wsUrl);
    await p2.join(roomId, "p2");
    host.send({ type: "sit", seat: 0 });
    p2.send({ type: "sit", seat: 1 });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[1] !== null);
    const p2Token = p2.sessionToken!;

    const kickedP = p2.waitNext((m) => m.type === "kicked" || m.type === "closed");
    host.send({ type: "kick", seat: 1 });
    expect((await kickedP).type).toBe("kicked");
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[1] === null);

    // 旧 token 已失效
    const back = await TestClient.connect(srv.wsUrl);
    const e = nextError(back);
    back.send({ type: "join", roomId, token: p2Token });
    expect((await e).code).toBe("bad-token");
    back.close();
    host.close();
  });

  it("非法动作、非本人回合、过期 handId 都被拒且不影响牌局", async () => {
    srv = await startServer({}, { manualClock: true });
    const clock = srv.clock!;
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;

    const host = await TestClient.connect(srv.wsUrl);
    await host.join(roomId, "host", json.hostToken);
    const p2 = await TestClient.connect(srv.wsUrl);
    await p2.join(roomId, "p2");
    host.send({ type: "sit", seat: 0 });
    p2.send({ type: "sit", seat: 1 });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[1] !== null);
    // host 不开 autoPlay：它的回合会挂到 30s 超时，给 p2 留出确定的「非本人回合」窗口
    host.send({ type: "start" });
    await drive(clock, () => p2.lastRoom()?.snapshot.hand != null);

    // 找一个不是 p2 回合的时刻发动作 → not your action
    await drive(clock, () => p2.lastRoom()?.snapshot.hand?.toAct !== p2.seat);
    const e1 = nextError(p2);
    p2.send({ type: "action", action: { type: "fold" } });
    expect((await e1).code).toBe("illegal-action");

    // 等到 p2 回合（host 挂起的回合由 30s 超时自动处理），发非法金额 → illegal-action
    await drive(clock, () => p2.lastRoom()?.snapshot.hand?.toAct === p2.seat, 400, 500);
    const e2 = nextError(p2);
    p2.send({ type: "action", action: { type: "bet", to: 1 } });
    expect((await e2).code).toBe("illegal-action");

    // 过期 handId → stale-hand（此刻仍是 p2 回合）
    const cur = p2.lastObs()!.observation.handId;
    const e3 = nextError(p2);
    p2.send({ type: "action", action: { type: "fold" }, handId: cur + 99 });
    expect((await e3).code).toBe("stale-hand");

    host.close();
    p2.close();
  });

  it("补码：allowRebuy 房内可加（受 maxStack 上限），关闭的房间被拒", async () => {
    srv = await startServer({}, { manualClock: true });
    const ok = await createRoom(srv.url, {
      ...defaultRoomBody,
      allowRebuy: true,
      maxStack: 1500,
    });
    const no = await createRoom(srv.url, defaultRoomBody);

    // 允许补码的房：1000 → +400 = 1400 成功；再 +200 超上限被拒
    const c = await TestClient.connect(srv.wsUrl);
    await c.join(ok.json.roomId, "p", ok.json.hostToken);
    c.send({ type: "sit", seat: 0 });
    await c.waitNext((m) => m.type === "room" && m.snapshot.seats[0] !== null);
    c.send({ type: "rebuy", amount: 400 });
    await c.waitNext((m) => m.type === "room" && m.snapshot.seats[0]?.stack === 1400);
    const e1 = nextError(c);
    c.send({ type: "rebuy", amount: 200 });
    expect((await e1).code).toBe("rebuy-cap");

    // 未开启补码的房
    const c2 = await TestClient.connect(srv.wsUrl);
    await c2.join(no.json.roomId, "q", no.json.hostToken);
    c2.send({ type: "sit", seat: 0 });
    await c2.waitNext((m) => m.type === "room" && m.snapshot.seats[0] !== null);
    const e2 = nextError(c2);
    c2.send({ type: "rebuy", amount: 100 });
    expect((await e2).code).toBe("rebuy-off");

    c.close();
    c2.close();
  });

  it("座位冲突与离座", async () => {
    srv = await startServer({}, { manualClock: true });
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;
    const a = await TestClient.connect(srv.wsUrl);
    await a.join(roomId, "a", json.hostToken);
    const b = await TestClient.connect(srv.wsUrl);
    await b.join(roomId, "b");
    a.send({ type: "sit", seat: 0 });
    await a.waitNext((m) => m.type === "room" && m.snapshot.seats[0] !== null);

    const e = nextError(b);
    b.send({ type: "sit", seat: 0 });
    expect((await e).code).toBe("seat-taken");

    // 离座后座位空出，b 可以坐
    a.send({ type: "stand" });
    await a.waitNext((m) => m.type === "room" && m.snapshot.seats[0] === null);
    b.send({ type: "sit", seat: 0 });
    await b.waitNext((m) => m.type === "room" && m.snapshot.seats[0]?.playerId === b.playerId);
    a.close();
    b.close();
  });

  it("所有真人离开 roomIdleMs 后房间销毁", async () => {
    srv = await startServer({ roomIdleMs: 30_000 }, { manualClock: true });
    const clock = srv.clock!;
    const { json } = await createRoom(srv.url, defaultRoomBody);
    const roomId = json.roomId as string;
    const c = await TestClient.connect(srv.wsUrl);
    await c.join(roomId, "a", json.hostToken);
    c.terminate();
    // c 断开后收不到快照，直接轮询房间实体确认 detach 已生效，再推时钟
    const room = srv.gs.manager.rooms.get(roomId)!;
    for (let i = 0; i < 200 && room.connectedHumans() !== 0; i++) await sleep(10);
    expect(room.connectedHumans()).toBe(0);
    clock.advance(31_000);
    await sleep(20);
    expect(srv.gs.manager.rooms.get(roomId)).toBeUndefined();
  });
});
