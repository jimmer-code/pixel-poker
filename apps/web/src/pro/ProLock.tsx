import type { ReactNode } from "react";
import { tr } from "../i18n";
import "./pro.css";

/** Event the app listens for to open the Pro Study Pass screen from anywhere. */
export const OPEN_UPGRADE_EVENT = "pixel-poker:open-upgrade";

export function openUpgrade(): void {
  globalThis.dispatchEvent(new CustomEvent(OPEN_UPGRADE_EVENT));
}

/** Card shown in place of a Pro feature on the free tier. */
export function ProLock({ title, detail, compact = false, testId = "pro-lock" }: { title: string; detail: string; compact?: boolean; testId?: string }): ReactNode {
  return (
    <section className={`pro-lock${compact ? " is-compact" : ""}`} data-testid={testId}>
      <span className="pro-badge">PRO</span>
      <div className="pro-lock-text">
        <b>{title}</b>
        <span>{detail}</span>
      </div>
      <button type="button" className="pro-btn" data-testid={`${testId}-upgrade`} onClick={openUpgrade}>
        {tr("See Pro Study Pass", "查看 Pro 通行证")}
      </button>
    </section>
  );
}

/** Modal version of ProLock for buttons that would open a Pro-only panel mid-hand. */
export function ProDialog({ title, detail, onClose }: { title: string; detail: string; onClose: () => void }): ReactNode {
  return (
    <div className="overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="dialog pro-dialog" data-testid="pro-dialog" onClick={(e) => e.stopPropagation()}>
        <ProLock title={title} detail={detail} testId="pro-dialog-lock" />
        <div className="dialog-actions">
          <button type="button" className="btn" data-testid="pro-dialog-close" onClick={onClose}>{tr("Not now", "暂不")}</button>
        </div>
      </div>
    </div>
  );
}
