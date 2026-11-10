interface Props {
  kind: "kicked" | "closed" | "not-found";
  message: string;
  onLeave: () => void;
}

const TITLES: Record<Props["kind"], string> = {
  kicked: "已被移出房间",
  closed: "房间已关闭",
  "not-found": "房间不存在",
};

const HINTS: Record<Props["kind"], string> = {
  kicked: "房主把你移出了这个房间。想继续玩可以自己再建一个。",
  closed: "所有真人离开太久，或者服务器重启，房间已经销毁。",
  "not-found": "链接里的房间号找不到：可能房间已被销毁，或链接不完整。",
};

/** 被踢 / 房间关闭 / 房间不存在：不可恢复的提示页。 */
export function NoticeScreen({ kind, message, onLeave }: Props) {
  return (
    <div className="menu-screen">
      <div className="menu-card online-notice" data-testid="online-notice" data-kind={kind}>
        <div className="online-kicker">联机对战</div>
        <h1 className="menu-title online-notice-title">{TITLES[kind]}</h1>
        <p className="menu-sub">{HINTS[kind]}</p>
        {message && <p className="online-notice-reason">{message}</p>}
        <div className="online-actions">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="online-notice-back"
            onClick={onLeave}
          >
            返回联机大厅
          </button>
        </div>
      </div>
    </div>
  );
}
