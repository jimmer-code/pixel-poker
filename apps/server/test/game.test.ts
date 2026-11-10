// 端到端：真人 + AI 补位同桌打 50 手。断言筹码守恒、无 error 消息、RSS 上限。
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

let srv: TestServer | null = null;
afterEach(async () => {
  await srv?.close();
  srv = null;
});

const countTurnEnds = (c: TestClient) =>
  c.msgs.filter((m) => m.type === "turn" && m.seat === null).length;

async function waitHandsDone(c: TestClient, n: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (countTurnEnds(c) < n) {
    if (Date.now() > deadline) throw new Error(`only ${countTurnEnds(c)}/${n} hands finished`);
    await sleep(50);
  }
}

describe("50 手联机对局", () => {
  it("4 真人 + 2 AI 补位打完 50 手：筹码守恒、无报错、内存达标", async () => {
    srv = await startServer({
      actionTimeoutMs: 10_000, // 兜底，正常根本用不到
      nextHandDelayMs: 0,
      botThinkScale: 0,
    });
    const { json } = await createRoom(srv.url, { ...defaultRoomBody, allowRebuy: true });
    const roomId = json.roomId as string;
    const hostToken = json.hostToken as string;

    // 4 个真人客户端
    const names = ["host", "p2", "p3", "p4"];
    const clients: TestClient[] = [];
    for (let i = 0; i < 4; i++) {
      const c = await TestClient.connect(srv.wsUrl);
      const joined = await c.join(roomId, names[i], i === 0 ? hostToken : undefined);
      expect(joined.type).toBe("joined");
      clients.push(c);
    }
    const host = clients[0]!;
    // 入座 0..3
    for (let i = 0; i < 4; i++) {
      clients[i]!.send({ type: "sit", seat: i });
    }
    await host.waitNext(
      (m) => m.type === "room" && m.snapshot.seats.slice(0, 4).every((s) => s !== null),
    );
    // 房主加两个 AI：seat4 岩石 / seat5 鱼
    host.send({ type: "add-bot", seat: 4, style: "rock", difficulty: "normal" });
    host.send({ type: "add-bot", seat: 5, style: "fish", difficulty: "easy" });
    await host.waitNext(
      (m) => m.type === "room" && m.snapshot.seats.every((s) => s !== null),
    );

    const rssBefore = process.memoryUsage().rss;
    for (const c of clients) c.autoPlay = true;
    host.send({ type: "start" });
    await host.waitNext((m) => m.type === "room" && m.snapshot.hand !== null);

    // 打到一半换 AI：移除 seat5 的鱼，换疯子
    await waitHandsDone(host, 20, 20_000);
    host.send({ type: "remove-bot", seat: 5 });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[5] === null);
    host.send({ type: "add-bot", seat: 5, style: "maniac", difficulty: "hard" });
    await host.waitNext((m) => m.type === "room" && m.snapshot.seats[5]?.kind === "bot");

    await waitHandsDone(host, 50, 60_000);

    // 无一条 error / 非预期关闭消息
    for (const c of clients) {
      expect(c.errors, `${c.playerId} errors: ${JSON.stringify(c.errors.slice(0, 3))}`).toEqual(
        [],
      );
      expect(c.msgs.some((m) => m.type === "closed" || m.type === "kicked")).toBe(false);
    }

    // 筹码守恒：桌上筹码 = 已发 − 已回收（本局没有让座变动；补码计入 issued）
    const room = srv.gs.manager.rooms.get(roomId)!;
    const audit = room.chipAudit();
    // 中途换过 AI + 真人自动补码：issued = 7×1000（6 座 + 换入的疯子）+ 各次补码
    expect(audit.inPlay).toBe(audit.issued - audit.removed);
    expect(audit.issued).toBeGreaterThanOrEqual(7 * 1000);
    expect(audit.removed).toBeGreaterThanOrEqual(0);

    const rssAfter = process.memoryUsage().rss;
    const heap = process.memoryUsage().heapUsed;
    // vitest 进程本身占大头，这里只作粗放上界；独立进程实测见 T-7.final.md
    console.log(
      `[mem] rss before=${(rssBefore / 1048576).toFixed(1)}MB after=${(rssAfter / 1048576).toFixed(1)}MB heap=${(heap / 1048576).toFixed(1)}MB`,
    );
    expect(rssAfter).toBeLessThan(1024 * 1048576);

    for (const c of clients) c.close();
  }, 90_000);
});
