import type { LayoutMode } from "../../game/layout";
import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import { InviteLink } from "./InviteLink";
import { shortRoomId, STATUS_LABELS } from "./format";
import { HostControls } from "./HostControls";
import { ReconnectBanner } from "./ReconnectBanner";
import { SeatGrid } from "./SeatGrid";
import { useDisconnectSince, useNow } from "./useNow";
import { tr } from "../../i18n";
import { ThemeToggle } from "../../ui/ThemeToggle";

interface Props {
  view: OnlineView;
  client: OnlineClient;
  layout: LayoutMode;
  onLeave: () => void;
}

/** 房间大厅：邀请链接、6 个座位、房主开始/暂停/踢人/加 AI。 */
export function LobbyScreen({ view, client, layout, onLeave }: Props) {
  const room = view.room;
  const now = useNow(500);
  const disconnectSince = useDisconnectSince(room);
  if (!room) return null;
  const isHost = room.hostId === view.playerId;
  const selfSeat = view.seat;
  const unseated = room.unseated.filter((p) => p.playerId !== view.playerId);

  return (
    <div
      className="online-screen lobby-screen"
      data-layout={layout}
      data-testid="online-lobby"
    >
      <header className="topbar">
        <button type="button" className="btn btn-ghost" data-testid="online-leave" onClick={onLeave}>
          {tr("← Leave room", "← 退出房间")}
        </button>
        <div className="topbar-title">
          {tr("Room lobby", "房间大厅")}
          <span className="blinds">
            #{shortRoomId(room.roomId)} · {tr(`Blinds ${room.config.smallBlind}/${room.config.bigBlind}`, `盲注 ${room.config.smallBlind}/${room.config.bigBlind}`)}
          </span>
        </div>
        <div className="topbar-right">
          <span className="online-status-chip" data-status={room.status}>
            {STATUS_LABELS[room.status]}
          </span>
          <span className="online-net" data-status={view.status}>
            {view.status === "online" ? tr("Connected", "已连接") : tr("Reconnecting…", "重连中…")}
          </span>
          <ThemeToggle />
        </div>
      </header>

      <ReconnectBanner view={view} />

      <div className="online-scroll lobby-scroll">
        <div className="lobby-wrap">
          <section className="online-card lobby-hero">
            <div className="lobby-hero-main">
              <div className="online-kicker">{tr(`6-max · ${room.config.startStack} starting chips`, `6 人桌 · 起始 ${room.config.startStack} 筹码`)}</div>
              <h1 className="online-title">{tr("Online room", "联机房间")}</h1>
              <p className="online-sub">
                {isHost
                  ? tr("You're the host: start/pause, kick players, or add AI to open seats.", "你是房主：可以开始/暂停、踢人、在空位加 AI。")
                  : selfSeat === null
                    ? tr("Click an open seat to sit down and wait for the host to start.", "点一个空位坐下，等房主开始。")
                    : tr("Seated. Waiting for the host to start.", "已坐下。等房主开始游戏。")}
              </p>
              <div className="online-meta-row">
                <span className="online-meta">{tr(`Action clock ${Math.round(room.config.actionTimeoutMs / 1000)}s`, `行动时限 ${Math.round(room.config.actionTimeoutMs / 1000)}s`)}</span>
                <span className="online-meta">
                  {room.config.allowRebuy
                    ? tr(`Rebuy up to ${room.config.maxStack}`, `允许补码到 ${room.config.maxStack}`)
                    : tr("No rebuys", "不补码")}
                </span>
                <span className="online-meta">{tr(`Room #${shortRoomId(room.roomId)}`, `房间号 ${shortRoomId(room.roomId)}`)}</span>
              </div>
            </div>
            <div className="lobby-hero-side">
              <InviteLink roomId={room.roomId} />
            </div>
          </section>

          <section className="online-card lobby-seats-card">
            <div className="online-card-head">
              <h2 className="online-section-title">{tr("Seats", "座位")}</h2>
              <span className="online-hint">
                {tr(`${room.seats.filter((s) => s !== null).length}/6 seated`, `${room.seats.filter((s) => s !== null).length}/6 已入座`)}
              </span>
            </div>
            <SeatGrid
              view={view}
              client={client}
              now={now}
              disconnectSince={disconnectSince}
              variant="lobby"
            />
            <HostControls view={view} client={client} />
            {unseated.length > 0 && (
              <div className="online-unseated" data-testid="online-unseated">
                <span className="online-kicker">{tr("Spectators", "房间里的观众")}</span>
                <div className="online-unseated-list">
                  {unseated.map((player) => (
                    <span key={player.playerId} className="online-unseated-item">
                      <span className={`online-dot${player.connected ? " on" : " off"}`} />
                      {player.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {view.error && (
        <div className="online-toast" data-testid="online-toast" role="alert">
          {view.error.message}
        </div>
      )}
    </div>
  );
}
