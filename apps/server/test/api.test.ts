// HTTP API：/healthz 与 POST /api/rooms 的参数校验。
import { afterEach, describe, expect, it } from "vitest";
import { createRoom, defaultRoomBody, startServer, type TestServer } from "./helpers";

let srv: TestServer | null = null;
afterEach(async () => {
  await srv?.close();
  srv = null;
});

describe("http api", () => {
  it("GET /healthz 返回 200", async () => {
    srv = await startServer();
    const res = await fetch(`${srv.url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("POST /api/rooms 建房成功，返回 ≥12 位随机 roomId 和房主 token", async () => {
    srv = await startServer();
    const { status, json } = await createRoom(srv.url, defaultRoomBody);
    expect(status).toBe(200);
    expect(json.roomId).toMatch(/^[\w-]{12,}$/);
    expect(json.hostToken.length).toBeGreaterThanOrEqual(12);
    expect(json.config).toMatchObject({
      seats: 6,
      smallBlind: 5,
      bigBlind: 10,
      startStack: 1000,
      actionTimeoutMs: 30_000,
      allowRebuy: false,
    });
    // roomId 不可猜测：两次建房不同
    const r2 = await createRoom(srv.url, defaultRoomBody);
    expect(r2.json.roomId).not.toBe(json.roomId);
  });

  it("POST /api/rooms 拒绝非法参数", async () => {
    srv = await startServer();
    for (const body of [
      { ...defaultRoomBody, seats: 9 }, // v1 只支持 6
      { ...defaultRoomBody, bigBlind: 5 }, // bb <= sb
      { ...defaultRoomBody, startStack: 5 }, // 不足一个大盲
      { smallBlind: 5 }, // 缺字段
    ]) {
      const { status } = await createRoom(srv.url, body);
      expect(status).toBe(400);
    }
  });

  it("POST /api/rooms 支持自定义行动时限与补码上限", async () => {
    srv = await startServer();
    const { json } = await createRoom(srv.url, {
      ...defaultRoomBody,
      actionTimeoutMs: 5_000,
      allowRebuy: true,
      maxStack: 2000,
    });
    expect(json.config.actionTimeoutMs).toBe(5_000);
    expect(json.config.allowRebuy).toBe(true);
    expect(json.config.maxStack).toBe(2000);
  });
});
