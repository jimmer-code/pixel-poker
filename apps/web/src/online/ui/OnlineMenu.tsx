import { useState } from "react";
import type { CreateRoomResponse } from "@pp/protocol";
import type { LayoutMode } from "../../game/layout";
import { createRoom } from "../net/http";
import {
  hostKey,
  NAME_KEY,
  readStored,
  safeStorage,
  writeStored,
} from "../net/storage";
import { InviteLink } from "./InviteLink";
import { tr } from "../../i18n";
import { ThemeToggle } from "../../ui/ThemeToggle";

interface Props {
  layout: LayoutMode;
  onEnter: (roomId: string) => void;
  onExit: () => void;
}

const TIMEOUTS = [15, 30, 45, 60, 120];

function parseRoomInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    const room = url.searchParams.get("room");
    if (room) return room;
  } catch {
    // 不是 URL，继续按房间号处理
  }
  return /^[A-Za-z0-9_-]{6,}$/.test(value) ? value : null;
}

/** 建房页：设置盲注/起始筹码/行动时限/补码 → POST /api/rooms → 邀请链接 + 复制。 */
export function OnlineMenu({ layout, onEnter, onExit }: Props) {
  const storage = safeStorage();
  const [name, setName] = useState(() => readStored(storage, NAME_KEY) ?? "");
  const [smallBlind, setSmallBlind] = useState("1");
  const [bigBlind, setBigBlind] = useState("2");
  const [startStack, setStartStack] = useState("200");
  const [timeoutSec, setTimeoutSec] = useState("30");
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateRoomResponse | null>(null);
  const [joinCode, setJoinCode] = useState("");

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    const displayName = name.trim();
    const sb = Number(smallBlind);
    const bb = Number(bigBlind);
    const stack = Number(startStack);
    const timeout = Number(timeoutSec);
    if (displayName.length === 0 || displayName.length > 24) {
      setError(tr("Enter a display name (1–24 chars).", "先填一个 1–24 字的显示名"));
      return;
    }
    if (!Number.isInteger(sb) || sb <= 0) {
      setError(tr("Small blind must be a positive integer.", "小盲要是正整数"));
      return;
    }
    if (!Number.isInteger(bb) || bb <= sb) {
      setError(tr("Big blind must be a positive integer greater than the small blind.", "大盲要是正整数，而且必须大于小盲"));
      return;
    }
    if (!Number.isInteger(stack) || stack < bb) {
      setError(tr("Starting stack must be at least 1 big blind.", "起始筹码至少要有一个大盲"));
      return;
    }
    setBusy(true);
    try {
      const room = await createRoom("", {
        seats: 6,
        smallBlind: sb,
        bigBlind: bb,
        startStack: stack,
        actionTimeoutMs: timeout * 1000,
        allowRebuy,
        maxStack: stack,
      });
      writeStored(storage, hostKey(room.roomId), room.hostToken);
      writeStored(storage, NAME_KEY, displayName);
      setName(displayName);
      setCreated(room);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const enterCode = (): void => {
    const roomId = parseRoomInput(joinCode);
    if (!roomId) {
      setError(tr("Invalid room ID or invite link.", "房间号或邀请链接不对"));
      return;
    }
    const displayName = name.trim();
    if (displayName) writeStored(storage, NAME_KEY, displayName);
    onEnter(roomId);
  };

  return (
    <div className="online-screen online-menu-screen" data-layout={layout} data-testid="online-menu">
      <div className="online-scroll">
        <div className="online-wrap">
          <header className="online-page-head">
            <button type="button" className="btn btn-ghost" data-testid="online-back" onClick={onExit}>
              {tr("← Main menu", "← 主菜单")}
            </button>
            <div className="online-head-right">
              <span className="online-kicker">{tr("PIXEL POKER · Online Room", "PIXEL POKER · 联机牌室")}</span>
              <ThemeToggle />
            </div>
          </header>

          {created ? (
            <section className="online-card" data-testid="online-created">
              <div className="online-kicker">{tr("Room created", "房间已创建")}</div>
              <h1 className="online-title">{tr("Share the link with friends", "把链接发给朋友")}</h1>
              <p className="online-sub">
                {tr("Room ", "房间号 ")}<b>{created.roomId}</b>{" · "}
                {tr(
                  `Blinds ${created.config.smallBlind}/${created.config.bigBlind} · Start ${created.config.startStack} chips · Clock ${Math.round(created.config.actionTimeoutMs / 1000)}s`,
                  `盲注 ${created.config.smallBlind}/${created.config.bigBlind} · 起始 ${created.config.startStack} 筹码 · 行动时限 ${Math.round(created.config.actionTimeoutMs / 1000)} 秒`,
                )}
                {created.config.allowRebuy ? tr(" · Rebuys on", " · 允许补码") : tr(" · No rebuys", " · 不补码")}
              </p>
              <InviteLink roomId={created.roomId} />
              <div className="online-actions online-actions-end">
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="online-enter-room"
                  onClick={() => onEnter(created.roomId)}
                >
                  {tr("Enter room (as host)", "进入房间（我是房主）")}
                </button>
              </div>
            </section>
          ) : (
            <section className="online-card">
              <div className="online-kicker">{tr("Create room", "创建房间")}</div>
              <h1 className="online-title">
                {tr("Online ", "联机")}<span>{tr("Play", "对战")}</span>
              </h1>
              <p className="online-sub">{tr("6-max, server-dealt. Humans sit freely; host can add AI bots to fill seats.", "6 人桌，服务器发牌，只允许真人坐下或房主加 AI 补位。")}</p>

              <form className="online-form" onSubmit={(event) => void submit(event)}>
                <label className="online-field online-span-2">
                  <span>{tr("Your display name", "你的显示名")}</span>
                  <input
                    data-testid="online-create-name"
                    value={name}
                    maxLength={24}
                    placeholder={tr("Name friends see at the table", "朋友在座位上看到的名字")}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="online-field">
                  <span>{tr("Small blind", "小盲")}</span>
                  <input
                    data-testid="online-create-sb"
                    type="number"
                    min={1}
                    step={1}
                    value={smallBlind}
                    onChange={(event) => setSmallBlind(event.target.value)}
                  />
                </label>
                <label className="online-field">
                  <span>{tr("Big blind", "大盲")}</span>
                  <input
                    data-testid="online-create-bb"
                    type="number"
                    min={1}
                    step={1}
                    value={bigBlind}
                    onChange={(event) => setBigBlind(event.target.value)}
                  />
                </label>
                <label className="online-field">
                  <span>{tr("Starting stack", "起始筹码")}</span>
                  <input
                    data-testid="online-create-stack"
                    type="number"
                    min={1}
                    step={1}
                    value={startStack}
                    onChange={(event) => setStartStack(event.target.value)}
                  />
                </label>
                <label className="online-field">
                  <span>{tr("Action clock", "行动时限")}</span>
                  <select
                    data-testid="online-create-timeout"
                    value={timeoutSec}
                    onChange={(event) => setTimeoutSec(event.target.value)}
                  >
                    {TIMEOUTS.map((sec) => (
                      <option key={sec} value={String(sec)}>
                        {tr(`${sec}s`, `${sec} 秒`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="online-check online-span-2">
                  <input
                    data-testid="online-create-rebuy"
                    type="checkbox"
                    checked={allowRebuy}
                    onChange={(event) => setAllowRebuy(event.target.checked)}
                  />
                  <span>{tr("Allow rebuys (reload to starting stack when busted)", "允许补码（输光后可以补到起始筹码）")}</span>
                </label>
                <div className="online-actions online-span-2">
                  <button
                    type="submit"
                    className="btn btn-primary online-big-btn"
                    data-testid="online-create-submit"
                    disabled={busy}
                  >
                    {busy ? tr("Creating…", "创建中…") : tr("Create room", "创建房间")}
                  </button>
                </div>
              </form>
              {error && (
                <div className="online-error" data-testid="online-create-error">
                  {error}
                </div>
              )}
            </section>
          )}

          {!created && (
            <section className="online-card online-card-small">
              <div className="online-kicker">{tr("Join a room", "已有房间")}</div>
              <div className="online-join-row">
                <input
                  className="online-link-input"
                  data-testid="online-join-code"
                  placeholder={tr("Paste invite link or room ID", "粘贴邀请链接或房间号")}
                  value={joinCode}
                  onChange={(event) => setJoinCode(event.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  data-testid="online-join-code-submit"
                  onClick={enterCode}
                >
                  {tr("Join", "加入")}
                </button>
              </div>
              <p className="online-hint">
                {tr("Invite links look like ", "邀请链接形如 ")}<code>{window.location.origin}/?room=&lt;{tr("roomId", "房间号")}&gt;</code>
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
