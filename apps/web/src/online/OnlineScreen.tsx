// 联机模式入口（T-15）。App 只渲染 <OnlineScreen onExit />，其余都在 src/online/ 内。
// 路由：邀请链接用查询参数 `/?room=<roomId>`（见 PLAN 9.1 的 /r/<roomId> 等价实现）。
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { OnlineClient } from "./net/client";
import {
  hostKey,
  NAME_KEY,
  readStored,
  safeStorage,
  sessionKey,
} from "./net/storage";
import type { OnlineView } from "./net/types";
import { JoinScreen } from "./ui/JoinScreen";
import { LobbyScreen } from "./ui/LobbyScreen";
import { NoticeScreen } from "./ui/NoticeScreen";
import { OnlineMenu } from "./ui/OnlineMenu";
import { OnlineTableScreen } from "./ui/OnlineTableScreen";
import { ReconnectBanner } from "./ui/ReconnectBanner";
import { useLayoutMode } from "./ui/useLayoutMode";
import { tr } from "../i18n";
import "./online.css";

export interface OnlineScreenProps {
  onExit: () => void;
}

function readRoomId(): string | null {
  const room = new URLSearchParams(window.location.search).get("room");
  return room && room.trim().length > 0 ? room.trim() : null;
}

const noopSubscribe = (): (() => void) => () => {};
const getNull = (): null => null;

export function OnlineScreen({ onExit }: OnlineScreenProps) {
  const layout = useLayoutMode();
  const [roomId, setRoomId] = useState<string | null>(() => readRoomId());

  useEffect(() => {
    const onPop = (): void => setRoomId(readRoomId());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const enterRoom = (id: string): void => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", id);
    window.history.pushState(null, "", url);
    setRoomId(id);
  };

  const leaveRoom = (): void => {
    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    window.history.replaceState(null, "", url);
    setRoomId(null);
  };

  if (roomId === null) {
    return <OnlineMenu layout={layout} onEnter={enterRoom} onExit={onExit} />;
  }
  return (
    <RoomSession key={roomId} roomId={roomId} layout={layout} onLeave={leaveRoom} />
  );
}

interface RoomSessionProps {
  roomId: string;
  layout: ReturnType<typeof useLayoutMode>;
  onLeave: () => void;
}

/** 一个房间的会话：自动/手动 join → 大厅或牌桌。 */
function RoomSession({ roomId, layout, onLeave }: RoomSessionProps) {
  const storage = useMemo(() => safeStorage(), []);
  const savedSession = useMemo(
    () => readStored(storage, sessionKey(roomId)),
    [storage, roomId],
  );
  const hostToken = useMemo(() => readStored(storage, hostKey(roomId)), [storage, roomId]);
  const savedName = useMemo(() => readStored(storage, NAME_KEY) ?? "", [storage]);

  // 有 sessionToken（或房主刚建房留下的 hostToken + 名字）时直接进；否则先输入显示名。
  const [client, setClient] = useState<OnlineClient | null>(() => {
    const token = savedSession ?? hostToken;
    if (!token) return null;
    if (!savedSession && !savedName) return null;
    return new OnlineClient({
      roomId,
      token,
      ...(savedSession ? {} : { name: savedName }),
      storage,
    });
  });

  useEffect(() => {
    if (!client) return;
    client.start();
    return () => client.close();
  }, [client]);

  const view: OnlineView | null = useSyncExternalStore(
    client ? client.subscribe : noopSubscribe,
    client ? client.getSnapshot : getNull,
    client ? client.getSnapshot : getNull,
  );

  // e2e/调试：把最新视图挂到 window，且只用 DEV 构建暴露断线模拟。
  useEffect(() => {
    if (!client) return;
    if (!(import.meta.env.DEV || import.meta.env.VITE_E2E === "1")) return;
    const target = window as unknown as {
      __ppOnline?: OnlineView;
      __ppOnlineDebug?: { drop: () => void };
    };
    const sync = (): void => {
      target.__ppOnline = client.getSnapshot();
    };
    sync();
    const unsubscribe = client.subscribe(sync);
    target.__ppOnlineDebug = { drop: () => client.dropForTest() };
    return () => {
      unsubscribe();
      delete target.__ppOnline;
      delete target.__ppOnlineDebug;
    };
  }, [client]);

  const join = (name: string): void => {
    const next = new OnlineClient({
      roomId,
      name,
      ...(hostToken ? { token: hostToken } : {}),
      storage,
    });
    setClient(next);
    // 上一个 client（比如 token 失效的自动连接）由 effect cleanup 关闭。
  };

  if (!client) {
    return (
      <JoinScreen
        roomId={roomId}
        layout={layout}
        hostMode={hostToken !== null}
        error={null}
        onJoin={join}
        onBack={onLeave}
      />
    );
  }

  if (view?.fatal) {
    return (
      <NoticeScreen
        kind={view.fatal.kind}
        message={view.fatal.message}
        onLeave={onLeave}
      />
    );
  }

  if (view?.joinError) {
    return (
      <JoinScreen
        roomId={roomId}
        layout={layout}
        hostMode={hostToken !== null}
        error={view.joinError}
        onJoin={join}
        onBack={onLeave}
      />
    );
  }

  if (!view || (!view.room && view.status !== "closed")) {
    return (
      <div className="online-screen" data-layout={layout} data-testid="online-loading">
        <ReconnectBanner view={view ?? null} />
        <div className="menu-screen">
          <div className="menu-card online-loading-card">
            <div className="online-kicker">{tr("Online room", "联机房间")}</div>
            <h1 className="online-title online-title-sm">{tr("Joining room…", "正在进入房间…")}</h1>
            <p className="menu-sub">{tr(`Room #${roomId}`, `房间号 ${roomId}`)}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!view.room) {
    return (
      <NoticeScreen
        kind="closed"
        message={tr("Connection lost. Return to the online lobby to rejoin.", "连接已断开，请回到联机大厅重新进入。")}
        onLeave={onLeave}
      />
    );
  }

  if (view.seat !== null && view.room.status !== "lobby") {
    return (
      <OnlineTableScreen
        view={view}
        client={client}
        layout={layout}
        onLeave={onLeave}
      />
    );
  }

  return <LobbyScreen view={view} client={client} layout={layout} onLeave={onLeave} />;
}
