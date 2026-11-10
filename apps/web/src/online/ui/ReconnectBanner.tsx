import type { OnlineView } from "../net/types";

/** 自己掉线时顶部条：重连成功后由 status=online 自动消失。 */
export function ReconnectBanner({ view }: { view: OnlineView | null }) {
  if (!view || view.status !== "reconnecting") return null;
  const attempt = view.reconnectAttempt;
  return (
    <div className="online-banner" data-testid="online-reconnect-banner" role="status">
      正在重连…
      {attempt > 1 ? ` 第 ${attempt} 次尝试` : ""}
      <span className="online-banner-sub">座位会保留 60 秒，不要关页面</span>
    </div>
  );
}
