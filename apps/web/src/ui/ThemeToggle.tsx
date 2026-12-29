import { useSyncExternalStore, type ReactNode } from "react";
import { getTheme, subscribeTheme, toggleTheme } from "../theme";
import { tr } from "../i18n";
import { IconMoon, IconSun } from "./Brand";

/** One-button day/night switch for top bars. Sun/moon icons swap via data-theme. */
export function ThemeToggle({ className = "" }: { className?: string }): ReactNode {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => "light" as const);
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className={`theme-toggle${className ? ` ${className}` : ""}`}
      role="switch"
      aria-checked={dark}
      aria-label={tr("Night mode", "黑夜模式")}
      title={dark ? tr("Switch to day mode", "切换到白天模式") : tr("Switch to night mode", "切换到黑夜模式")}
      data-testid="theme-toggle"
      data-theme-state={theme}
      onClick={() => toggleTheme()}
    >
      <IconSun className="theme-icon theme-icon-sun" size={18} />
      <IconMoon className="theme-icon theme-icon-moon" size={18} />
    </button>
  );
}
