import { useMemo, useState } from "react";
import type { LayoutMode } from "../../game/layout";
import { PokerTable } from "../../table/PokerTable";
import { ActionPad } from "../../table/ActionPad";
import { betContextOfView, buildChoices, customChoice, placeholderChoices } from "../../table/choices";
import { frameFromGameView } from "../../table/frame";
import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import { buildOnlineGameView } from "../table/adapter";
import { shortRoomId, secondsLeft } from "./format";
import { ReconnectBanner } from "./ReconnectBanner";
import { RoomPanel } from "./RoomPanel";
import { useDisconnectSince, useNow } from "./useNow";
import { tr } from "../../i18n";
import { ThemeToggle } from "../../ui/ThemeToggle";

interface Props {
  view: OnlineView;
  client: OnlineClient;
  layout: LayoutMode;
  onLeave: () => void;
}

/** 联机牌桌：和单机同一张 DOM 牌桌和动作按钮，数据全部来自 OnlineView。 */
export function OnlineTableScreen({ view, client, layout, onLeave }: Props) {
  const room = view.room;
  const now = useNow(500);
  const disconnectSince = useDisconnectSince(room);
  const [panelOpen, setPanelOpen] = useState(false);
  const gameView = useMemo(
    () => buildOnlineGameView(view, { now, disconnectSince }),
    [view, now, disconnectSince],
  );

  const [amount, setAmount] = useState(0);
  const ctx = betContextOfView({ ...gameView, events: view.obs?.events });
  const choices = useMemo(
    () => (ctx && gameView.waitingForHero ? buildChoices(ctx, gameView.street) : placeholderChoices()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameView.legal, gameView.waitingForHero, gameView.street, view.obs?.events],
  );

  if (!room) return null;
  const hand = room.hand;
  const heroSeat = view.seat;
  const heroStack = heroSeat === null ? 0 : (room.seats[heroSeat]?.stack ?? 0);
  const actorSeat = hand?.toAct ?? null;
  const actorName =
    actorSeat === null ? null : (room.seats[actorSeat]?.name ?? tr(`Seat ${actorSeat}`, `座位 ${actorSeat}`));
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
  if (view.status !== "online") turnText = tr("Disconnected, reconnecting…", "网络中断，正在恢复…");
  else if (!hand) {
    turnText =
      room.status === "paused"
        ? tr("Paused — waiting for host to resume", "已暂停，等待房主继续")
        : tr("Waiting for the next hand…", "等待下一手发牌…");
  } else if (actorSeat === null) turnText = tr("Settling hand…", "本手结算中…");
  else turnText = tr(
    `${actorName} to act${turnLeft !== null ? ` · ${turnLeft}s` : ""}`,
    `${actorName} 行动中${turnLeft !== null ? ` · ${turnLeft}s` : ""}`,
  );

  const side = layout === "pc";
  const sizer = gameView.waitingForHero && ctx?.legal.betRange
    ? { min: ctx.legal.betRange.min, max: ctx.legal.betRange.max, value: Math.max(ctx.legal.betRange.min, Math.min(ctx.legal.betRange.max, amount)), step: 1, bigBlind: gameView.bigBlind, onChange: setAmount }
    : null;
  const act = (action: Parameters<OnlineClient["act"]>[0]): void => {
    client.act(action, view.obs?.handId);
  };

  return (
    <div className="scr online-table" data-layout={layout} data-testid="online-table">
      <header className="bar">
        <button type="button" className="bar-back" data-testid="online-leave" onClick={leave}>{tr("← Leave", "← 退出")}</button>
        <span className="bar-title">{tr("Online table", "联机桌")}</span>
        <span className="bar-chip">#{shortRoomId(room.roomId)} · {room.config.smallBlind}/{room.config.bigBlind}</span>
        <span className="bar-sp" />
        <span className={`bar-chip online-net${view.status === "online" ? "" : " is-warn"}`} data-status={view.status}>{view.status === "online" ? tr("Connected", "已连接") : tr("Reconnecting…", "重连中…")}</span>
        <span className="bar-chip" data-testid="online-hand-count">{tr(`Hand #${hand?.handId ?? gameView.handId}`, `第 ${hand?.handId ?? gameView.handId} 手`)}</span>
        {!side ? <button type="button" className="bar-chip" data-testid="online-room" onClick={() => setPanelOpen(true)}>{tr("Room", "房间")}</button> : null}
        <ThemeToggle />
      </header>

      <ReconnectBanner view={view} />

      <div className={`play${side ? " has-side" : ""}`}>
        <div className="play-main">
          <div className="pt-stage play-stage">
            <PokerTable frame={frameFromGameView(gameView)} shape={layout === "mobile" ? "tall" : "wide"} testId="poker-table" />
          </div>
          <div className="play-pad">
            <div className="online-turn-strip" data-testid="online-turn-strip" data-actor={actorSeat ?? ""}>
              <span>{turnText}</span>
              {offlineSeats.length > 0 ? (
                <span className="online-offline-note">{tr(
                  `${offlineSeats.map(({ seat }) => room.seats[seat]?.name).join(", ")} disconnected`,
                  `${offlineSeats.map(({ seat }) => room.seats[seat]?.name).join("、")} 掉线`,
                )}</span>
              ) : null}
            </div>
            <ActionPad
              choices={choices}
              onChoose={(choice) => act(choice.action)}
              reveal={false}
              disabled={!gameView.waitingForHero}
              confirmAllIn={layout === "mobile"}
              sizer={sizer}
              onCustom={(to) => {
                const c = ctx ? customChoice(ctx, to) : null;
                if (c) act(c.action);
              }}
              testId="action-bar"
            />
          </div>
        </div>
        {side ? (
          <aside className="play-side online-room-aside">
            <RoomPanel view={view} client={client} now={now} disconnectSince={disconnectSince} onLeave={leave} />
          </aside>
        ) : null}
      </div>

      {room.status === "paused" && !hand && (
        <div className="online-paused" data-testid="online-paused">
          <b>{tr("Game paused", "牌局已暂停")}</b>
          <span>{room.hostId === view.playerId ? tr("Press Resume inside Room.", "点「房间」里的继续游戏") : tr("Waiting for host to resume.", "等房主继续")}</span>
        </div>
      )}

      {gameView.needsRebuy && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="dialog" data-testid="online-rebuy-dialog">
            <h3>{tr("Out of chips", "筹码输光了")}</h3>
            <p>
              {tr(
                `Rebuys are enabled: add ${rebuyAmount} chips to keep playing (max ${room.config.maxStack}).`,
                `这个房间允许补码：补 ${rebuyAmount} 筹码继续（上限 ${room.config.maxStack}）。`,
              )}
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={leave}>
                {tr("Leave room", "退出房间")}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="online-rebuy"
                onClick={() => client.rebuy(rebuyAmount)}
              >
                {tr(`Rebuy ${rebuyAmount}`, `补码 ${rebuyAmount}`)}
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
