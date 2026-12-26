import { useState } from "react";
import type { BotDifficulty, BotStyle } from "@pp/protocol";
import type { OnlineClient } from "../net/client";
import type { OnlineView } from "../net/types";
import {
  BOT_DIFFICULTIES,
  BOT_DIFFICULTY_LABELS,
  BOT_STYLES,
  BOT_STYLE_LABELS,
  STATUS_LABELS,
} from "./format";
import { tr } from "../../i18n";

interface Props {
  view: OnlineView;
  client: OnlineClient;
}

/** 房主控制：开始/继续、暂停、在空位加 AI（选风格和难度）。 */
export function HostControls({ view, client }: Props) {
  const room = view.room;
  const [style, setStyle] = useState<BotStyle>("novice");
  const [difficulty, setDifficulty] = useState<BotDifficulty>("easy");
  if (!room) return null;
  const isHost = room.hostId === view.playerId;
  const running = room.status === "running";
  const emptySeats = room.seats.filter((s) => s === null).length;
  const participants = room.seats.filter(
    (s) => s !== null && !s.sittingOut && s.stack > 0,
  ).length;
  const waiting = view.status === "reconnecting" || view.status === "connecting";

  if (!isHost) {
    return (
      <div className="online-controls online-controls--guest" data-testid="online-guest-hint">
        <span className="online-status-chip" data-status={room.status}>
          {STATUS_LABELS[room.status]}
        </span>
        <span className="online-hint">
          {running
            ? tr("Hand in progress — sit down to be dealt in next hand.", "牌局进行中，坐下后下一手发牌。")
            : tr("Waiting for the host to start.", "等房主开始游戏。")}
        </span>
      </div>
    );
  }

  return (
    <div className="online-controls" data-testid="online-host-controls">
      <div className="online-controls-row">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="online-start"
          disabled={running || participants < 2 || waiting}
          title={participants < 2 ? tr("At least 2 players must be seated", "至少要有 2 人坐下") : undefined}
          onClick={() => client.startGame()}
        >
          {room.hand === null && room.status === "lobby" ? tr("Start game", "开始游戏") : tr("Resume game", "继续游戏")}
        </button>
        <button
          type="button"
          className="btn"
          data-testid="online-pause"
          disabled={!running || waiting}
          onClick={() => client.pause()}
        >
          {tr("Pause", "暂停")}
        </button>
        <span className="online-status-chip" data-status={room.status}>
          {STATUS_LABELS[room.status]}
        </span>
      </div>
      <div className="online-controls-row online-bot-row">
        <label className="online-field inline">
          <span>{tr("AI style", "AI 风格")}</span>
          <select
            data-testid="online-bot-style"
            value={style}
            onChange={(event) => setStyle(event.target.value as BotStyle)}
          >
            {BOT_STYLES.map((item) => (
              <option key={item} value={item}>
                {BOT_STYLE_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="online-field inline">
          <span>{tr("Difficulty", "难度")}</span>
          <select
            data-testid="online-bot-difficulty"
            value={difficulty}
            disabled={style === "gto"}
            title={style === "gto" ? tr("GTO has no difficulty setting", "GTO 没有难度档") : undefined}
            onChange={(event) => setDifficulty(event.target.value as BotDifficulty)}
          >
            {BOT_DIFFICULTIES.map((item) => (
              <option key={item} value={item}>
                {BOT_DIFFICULTY_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          data-testid="online-add-bot"
          disabled={emptySeats === 0}
          onClick={() => client.addBot(style, difficulty)}
        >
          {tr("Add to open seat", "加到空位")}
        </button>
      </div>
      {participants < 2 && (
        <div className="online-hint">{tr("Seat at least 2 players to start, or add an AI bot.", "至少 2 人坐下才能开始；也可以加 AI 补位。")}</div>
      )}
    </div>
  );
}
