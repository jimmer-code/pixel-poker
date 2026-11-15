import type { CSSProperties } from "react";

export interface InlaySegment {
  label: string;
  value: number;
  color?: string;
}

export interface InlayBarProps {
  segments: InlaySegment[];
  trusted?: boolean;
  selectedIndex?: number;
  ariaLabel?: string;
  label?: string;
  className?: string;
}

/** 共享的黄铜镶嵌条：用于策略混合、漏洞损失和训练结果。 */
export function InlayBar({ segments, trusted = true, selectedIndex, ariaLabel, label, className = "" }: InlayBarProps) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0);
  const selectedOffset = selectedIndex === undefined
    ? null
    : segments.slice(0, selectedIndex).reduce((sum, segment) => sum + Math.max(0, segment.value), 0) / Math.max(total, 1);
  return (
    <div
      className={`inlay-wrap${className ? ` ${className}` : ""}`}
      data-trusted={trusted}
      role="img"
      aria-label={ariaLabel}
    >
      {label || !trusted ? <div className="inlay-meta"><span>{label ?? ""}</span>{!trusted ? <em>近似</em> : null}</div> : null}
      <div className="inlay-bar">
        <div className="inlay-track">
          {segments.map((segment, index) => {
            const share = total > 0 ? Math.max(0, segment.value) / total : 0;
            const style = { "--inlay-share": share, "--inlay-color": segment.color ?? "var(--jade)" } as CSSProperties;
            return (
              <span
                className={`inlay-segment${selectedIndex === index ? " is-selected" : ""}`}
                key={`${segment.label}-${index}`}
                style={style}
                title={`${segment.label} ${Math.round(share * 100)}%`}
              >
                <b>{share >= 0.12 ? `${Math.round(share * 100)}%` : ""}</b>
              </span>
            );
          })}
        </div>
        {selectedOffset !== null ? <span className="inlay-notch" style={{ left: `${selectedOffset * 100}%` }} aria-hidden="true" /> : null}
      </div>
    </div>
  );
}
