// 三档布局（pc / tablet / mobile）：沿用牌桌的判定规则，窗口尺寸变化时实时切换。
import { useEffect, useState } from "react";
import { layoutFor, type LayoutMode } from "../game/layout";

export function useLayout(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() =>
    typeof window === "undefined" ? "pc" : layoutFor(window.innerWidth, window.innerHeight),
  );
  useEffect(() => {
    const onResize = (): void => setMode(layoutFor(window.innerWidth, window.innerHeight));
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  return mode;
}
