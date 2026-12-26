import type { RoomSnapshot } from "@pp/protocol";
import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import { seatStatusText } from "./format";
import { tr } from "../../i18n";

interface Props {
  view: OnlineView;
  client: OnlineClient;
  now: number;
  disconnectSince: ReadonlyMap<number, number>;
  variant: "lobby" | "panel";
}

/** 6 个座位：谁在线/掉线、房主标记、选座坐下/离座/暂离、房主踢人/移除 AI。 */
export function SeatGrid({ view, client, now, disconnectSince, variant }: Props) {
  const room = view.room;
  if (!room) return null;
  const isHost = room.hostId === view.playerId;
  const deadlineAt =
    view.turn && view.turn.seat !== null && view.turn.deadlineMs !== null
      ? view.turn.receivedAt + view.turn.deadlineMs
      : null;
  const toAct = room.hand?.toAct ?? null;
  const graceMs = room.reconnectGraceMs;

  return (
    <div className={`online-seats online-seats--${variant}`} data-testid="online-seats">
      {room.seats.map((info, seat) => {
        const self = info !== null && info.playerId === view.playerId;
        const isHostSeat = info !== null && info.playerId === room.hostId;
        const empty = info === null;
        const status = info
          ? seatStatusText(info, { now, disconnectSince, toAct, deadlineAt, graceMs })
          : tr("Open", "空位");
        return (
          <div
            key={seat}
            className={`online-seat${empty ? " empty" : ""}${self ? " self" : ""}${
              info && info.kind === "human" && !info.connected ? " offline" : ""
            }`}
            data-testid={`online-seat-${seat}`}
            data-kind={empty ? "empty" : info.kind}
            data-connected={info ? String(info.connected) : "false"}
            data-seat={seat}
          >
            <div className="online-seat-head">
              <span className="online-seat-no">{tr(`Seat ${seat + 1}`, `座位 ${seat + 1}`)}</span>
              <span className="online-seat-tags">
                {self && <span className="tag">{tr("You", "你")}</span>}
                {isHostSeat && <span className="tag online-tag-host">{tr("Host", "房主")}</span>}
                {info && info.kind === "bot" && <span className="tag online-tag-bot">AI</span>}
                {info && info.kind === "human" && (
                  <span
                    className={`online-dot${info.connected ? " on" : " off"}`}
                    aria-label={info.connected ? tr("Online", "在线") : tr("Offline", "掉线")}
                  />
                )}
              </span>
            </div>

            <div className="online-seat-name" title={info?.name}>
              {empty ? tr("Open", "空位") : info.name}
            </div>
            <div className="online-seat-meta">
              {!empty && <span className="online-stack">{tr(`Stack ${info.stack}`, `筹码 ${info.stack}`)}</span>}
              <span
                className={`online-seat-status${
                  info && info.kind === "human" && !info.connected ? " off" : ""
                }`}
                data-testid={`online-seat-status-${seat}`}
              >
                {status}
              </span>
            </div>

            <div className="online-seat-actions">
              {empty && view.seat === null && (
                <button
                  type="button"
                  className="mini-btn"
                  data-testid={`seat-sit-${seat}`}
                  onClick={() => client.sit(seat)}
                >
                  {tr("Sit here", "坐这里")}
                </button>
              )}
              {self && (
                <>
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="seat-sitout"
                    onClick={() => client.sitout(!info.sittingOut)}
                  >
                    {info.sittingOut ? tr("I'm back", "回座") : tr("Sit out", "暂离")}
                  </button>
                  <button
                    type="button"
                    className="mini-btn danger"
                    data-testid="seat-stand"
                    onClick={() => client.stand()}
                  >
                    {tr("Leave seat", "离座")}
                  </button>
                </>
              )}
              {isHost && info && !self && (
                <button
                  type="button"
                  className="mini-btn danger"
                  data-testid={`seat-kick-${seat}`}
                  onClick={() =>
                    info.kind === "bot" ? client.removeBot(seat) : client.kick(seat)
                  }
                >
                  {info.kind === "bot" ? tr("Remove AI", "移除 AI") : tr("Kick", "踢人")}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
