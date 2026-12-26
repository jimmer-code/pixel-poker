import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import { InviteLink } from "./InviteLink";
import { shortRoomId } from "./format";
import { HostControls } from "./HostControls";
import { SeatGrid } from "./SeatGrid";
import { tr } from "../../i18n";

interface Props {
  view: OnlineView;
  client: OnlineClient;
  now: number;
  disconnectSince: ReadonlyMap<number, number>;
  onClose?: () => void;
  onLeave: () => void;
}

/** 牌桌右侧/抽屉里的房间面板：座位状态、房主控制、邀请链接。 */
export function RoomPanel({ view, client, now, disconnectSince, onClose, onLeave }: Props) {
  const room = view.room;
  if (!room) return null;
  return (
    <div className="online-room-panel" data-testid="online-room-panel-body">
      <div className="online-room-head">
        <div>
          <div className="online-kicker">{tr("Room", "房间")}</div>
          <b>#{shortRoomId(room.roomId)}</b>
        </div>
        {onClose && (
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="online-panel-close"
            onClick={onClose}
          >
            {tr("Close", "关闭")}
          </button>
        )}
      </div>
      <div className="online-room-meta">
        {tr(
          `Blinds ${room.config.smallBlind}/${room.config.bigBlind} · Start ${room.config.startStack}`,
          `盲注 ${room.config.smallBlind}/${room.config.bigBlind} · 起始 ${room.config.startStack}`,
        )}
        {room.config.allowRebuy ? tr(" · Rebuys on", " · 可补码") : tr(" · No rebuys", " · 不补码")}
      </div>
      <SeatGrid
        view={view}
        client={client}
        now={now}
        disconnectSince={disconnectSince}
        variant="panel"
      />
      <HostControls view={view} client={client} />
      <InviteLink roomId={room.roomId} compact />
      <button type="button" className="btn btn-ghost online-room-leave" onClick={onLeave}>
        {tr("Leave room", "退出房间")}
      </button>
    </div>
  );
}
