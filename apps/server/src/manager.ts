// 房间管理：建房（CSPRNG roomId + 房主 token）、查找、销毁。房间状态只在内存（PLAN 11.1）。
import * as crypto from "node:crypto";
import type { Rng } from "@pp/evaluator";
import type { RoomConfig } from "@pp/protocol";
import type { Clock } from "./clock";
import { Room, type BotFactory, type RoomDefaults, type RoomIO } from "./room";

export class RoomManager {
  readonly rooms = new Map<string, Room>();

  constructor(
    private readonly clock: Clock,
    private readonly ioFor: (roomId: string) => RoomIO,
    private readonly rng: Rng,
    private readonly defaults: RoomDefaults,
    private readonly botFactory: BotFactory,
    private readonly maxRooms: number,
    private readonly onRoomDestroyed?: (roomId: string) => void,
  ) {}

  /** roomId 用 base64url 16 位（96 bit），不可猜测（PLAN 9.1） */
  createRoom(config: RoomConfig): { roomId: string; hostToken: string; room: Room } {
    if (this.rooms.size >= this.maxRooms) throw new Error("too many rooms");
    let roomId = crypto.randomBytes(12).toString("base64url");
    while (this.rooms.has(roomId)) roomId = crypto.randomBytes(12).toString("base64url");
    const hostToken = crypto.randomBytes(18).toString("base64url");
    const room = new Room(
      roomId,
      config,
      hostToken,
      this.clock,
      this.ioFor(roomId),
      this.rng,
      this.defaults,
      this.botFactory,
      (r) => {
        this.rooms.delete(r.id);
        this.onRoomDestroyed?.(r.id);
      },
    );
    this.rooms.set(roomId, room);
    return { roomId, hostToken, room };
  }

  destroyAll(): void {
    for (const r of [...this.rooms.values()]) r.destroy("server-shutdown");
    this.rooms.clear();
  }
}
