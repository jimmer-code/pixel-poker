import { useMemo, useState } from "react";
import type { LayoutMode } from "../../game/layout";
import { ActionBar } from "../../ui/ActionBar";
import { PokerCanvas } from "../../ui/PokerCanvas";
import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import { buildOnlineGameView } from "../table/adapter";
import { shortRoomId, secondsLeft } from "./format";
import { ReconnectBanner } from "./ReconnectBanner";
import { RoomPanel } from "./RoomPanel";
import { useDisconnectSince, useNow } from "./useNow";

interface Props {
  view: OnlineView;
  client: OnlineClient;
  layout: LayoutMode;
  onLeave: () => void;
}

/** 联机牌桌：复用单机的 Pixi 牌桌和操作栏，数据全部来自 OnlineView。 */
export function OnlineTableScreen({ view, client, layout, onLeave }: Props) {
  const room = view.room;
  const now = useNow(500);
  const disconnectSince = useDisconnectSince(room);
  const [panelOpen, setPanelOpen] = useState(false);
  const gameView = useMemo(
    () => buildOnlineGameView(view, { now, disconnectSince }),
    [view, now, disconnectSince],
  );

  if (!room) return null;
  const hand = room.hand;
  const heroSeat = view.seat;
  const heroStack = heroSeat === null ? 0 : (room.seats[heroSeat]?.stack ?? 0);
  const actorSeat = hand?.toAct ?? null;
  const actorName =
    actorSeat === null ? null : (room.seats[actorSeat]?.name ?? `座位 ${actorSeat}`);
  const deadlineAt =
    view.turn && view.turn.seat === actorSeat && view.turn.deadlineMs !== null
      ? view.turn.receivedAt + view.turn.deadlineMs
      : null;
  const turnLeft = secondsLeft(deadlineAt, now);
  const offlineSeats = room.seats
    .map((s, seat) => ({ seat, info: s }))
    .filter(({ info }) => info && info.kind === "human" && !info.connected);

  const rebuyAmount =
    room.config.maxStack > 0
      ? Math.min(room.config.startStack, Math.max(1, room.config.maxStack - heroStack))
      : room.config.startStack;

  const leave = (): void => {
    client.close();
    onLeave();
  };

  let turnText: string;
  if (view.status !== "online") turnText = "网络中断，正在恢复…";
  else if (!hand) {
    turnText =
      room.status === "paused" ? "已暂停，等待房主继续" : "等待下一手发牌…";
  } else if (actorSeat === null) turnText = "本手结算中…";
  else turnText = `${actorName} 行动中${turnLeft !== null ? ` · ${turnLeft}s` : ""}`;

  return (
    <div
      className="game-screen online-screen online-table"
      data-layout={layout}
      data-testid="online-table"
    >
      <header className="topbar">
        <button type="button" className="btn btn-ghost" data-testid="online-leave" onClick={leave}>
          ← 退出
        </button>
        <div className="topbar-title">
          联机桌
          <span className="blinds">
            #{shortRoomId(room.roomId)} · 盲注 {room.config.smallBlind}/{room.config.bigBlind}
          </span>
        </div>
        <div className="topbar-right">
          <span className="online-net" data-status={view.status}>
            {view.status === "online" ? "已连接" : "重连中…"}
          </span>
          <span className="hand-count" data-testid="online-hand-count">
            第 {hand?.handId ?? gameView.handId} 手
          </span>
          <button
            type="button"
            className="btn btn-ghost online-room-btn"
            data-testid="online-room"
            onClick={() => setPanelOpen(true)}
          >
            房间
          </button>
        </div>
      </header>

      <ReconnectBanner view={view} />

      <main className="game-main">
        <div className="table-stage">
          <PokerCanvas view={gameView} mode={layout} speed="normal" />
        </div>
        {layout === "pc" && (
          <aside className="coach-panel online-room-aside">
            <RoomPanel
              view={view}
              client={client}
              now={now}
              disconnectSince={disconnectSince}
              onLeave={leave}
            />
          </aside>
        )}
      </main>

      <div className="online-turn-strip" data-testid="online-turn-strip" data-actor={actorSeat ?? ""}>
        <span>{turnText}</span>
        <span className="online-turn-side">
          {offlineSeats.length > 0 && (
            <span className="online-offline-note">
              {offlineSeats.map(({ seat }) => room.seats[seat]?.name).join("、")} 掉线
            </span>
          )}
          <span>底池 {hand?.pot ?? 0}</span>
        </span>
      </div>

      <ActionBar
        view={gameView}
        mode={layout}
        onAction={(action) => client.act(action, view.obs?.handId)}
      />

      {room.status === "paused" && !hand && (
        <div className="online-paused" data-testid="online-paused">
          <b>牌局已暂停</b>
          <span>{room.hostId === view.playerId ? "点「房间」里的继续游戏" : "等房主继续"}</span>
        </div>
      )}

      {gameView.needsRebuy && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="dialog" data-testid="online-rebuy-dialog">
            <h3>筹码输光了</h3>
            <p>
              这个房间允许补码：补 {rebuyAmount} 筹码继续（上限 {room.config.maxStack}）。
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={leave}>
                退出房间
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="online-rebuy"
                onClick={() => client.rebuy(rebuyAmount)}
              >
                补码 {rebuyAmount}
              </button>
            </div>
          </div>
        </div>
      )}

      {layout !== "pc" && panelOpen && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="online-sheet" data-testid="online-panel">
            <RoomPanel
              view={view}
              client={client}
              now={now}
              disconnectSince={disconnectSince}
              onClose={() => setPanelOpen(false)}
              onLeave={leave}
            />
          </div>
        </div>
      )}

      {view.error && (
        <div className="online-toast" data-testid="online-toast" role="alert">
          {view.error.message}
        </div>
      )}
    </div>
  );
}
