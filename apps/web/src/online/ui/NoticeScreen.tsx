import { tr } from "../../i18n";

interface Props {
  kind: "kicked" | "closed" | "not-found";
  message: string;
  onLeave: () => void;
}

const TITLE_PAIRS: Record<Props["kind"], readonly [string, string]> = {
  kicked: ["Removed from room", "已被移出房间"],
  closed: ["Room closed", "房间已关闭"],
  "not-found": ["Room not found", "房间不存在"],
};

const HINT_PAIRS: Record<Props["kind"], readonly [string, string]> = {
  kicked: [
    "The host removed you from this room. You can create a new room anytime.",
    "房主把你移出了这个房间。想继续玩可以自己再建一个。",
  ],
  closed: [
    "The room expired after everyone left or the server restarted.",
    "所有真人离开太久，或者服务器重启，房间已经销毁。",
  ],
  "not-found": [
    "We couldn't find that room ID. It may have closed or the link may be incomplete.",
    "链接里的房间号找不到：可能房间已被销毁，或链接不完整。",
  ],
};

function noticeTitle(kind: Props["kind"]): string {
  const [en, zh] = TITLE_PAIRS[kind];
  return tr(en, zh);
}

function noticeHint(kind: Props["kind"]): string {
  const [en, zh] = HINT_PAIRS[kind];
  return tr(en, zh);
}

/** 被踢 / 房间关闭 / 房间不存在：不可恢复的提示页。 */
export function NoticeScreen({ kind, message, onLeave }: Props) {
  return (
    <div className="menu-screen">
      <div className="menu-card online-notice" data-testid="online-notice" data-kind={kind}>
        <div className="online-kicker">{tr("Online play", "联机对战")}</div>
        <h1 className="menu-title online-notice-title">{noticeTitle(kind)}</h1>
        <p className="menu-sub">{noticeHint(kind)}</p>
        {message && <p className="online-notice-reason">{message}</p>}
        <div className="online-actions">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="online-notice-back"
            onClick={onLeave}
          >
            {tr("Back to online lobby", "返回联机大厅")}
          </button>
        </div>
      </div>
    </div>
  );
}
