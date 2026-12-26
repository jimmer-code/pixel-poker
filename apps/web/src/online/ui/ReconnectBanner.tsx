import type { OnlineView } from "../net/types";
import { tr } from "../../i18n";

/** 自己掉线时顶部条：重连成功后由 status=online 自动消失。 */
export function ReconnectBanner({ view }: { view: OnlineView | null }) {
  if (!view || view.status !== "reconnecting") return null;
  const attempt = view.reconnectAttempt;
  const graceSec =
    view.room?.reconnectGraceMs != null
      ? Math.round(view.room.reconnectGraceMs / 1000)
      : null;
  return (
    <div className="online-banner" data-testid="online-reconnect-banner" role="status">
      {tr("Reconnecting…", "正在重连…")}
      {attempt > 1 ? tr(` Attempt ${attempt}`, ` 第 ${attempt} 次尝试`) : ""}
      <span className="online-banner-sub">
        {graceSec !== null
          ? tr(`Your seat is held for ${graceSec}s — keep this page open.`, `座位会保留 ${graceSec} 秒，不要关页面`)
          : tr("Your seat is held — keep this page open.", "座位会保留，不要关页面")}
      </span>
    </div>
  );
}
