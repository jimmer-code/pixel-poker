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
  className?: string;
}

/** 共享的黄铜镶嵌条：用于策略混合、漏洞损失和训练结果。 */
export function InlayBar({ segments, trusted = true, selectedIndex, ariaLabel, className = "" }: InlayBarProps) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0);
  return (
    <div
      className={`inlay-bar${trusted ? "" : " inlay-bar--approx"}${className ? ` ${className}` : ""}`}
      data-trusted={trusted}
      role="img"
      aria-label={ariaLabel}
    >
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
      {!trusted ? <span className="inlay-approx-label">近似</span> : null}
    </div>
  );
}
