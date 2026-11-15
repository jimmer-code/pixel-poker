import { useEffect, useState } from "react";
import { layoutFor, type LayoutMode } from "../game/layout";

/** 视口 → PC / 平板 / 手机布局，折叠屏开合时实时切换。 */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => layoutFor(window.innerWidth, window.innerHeight));
  useEffect(() => {
    const update = (): void => setMode(layoutFor(window.innerWidth, window.innerHeight));
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  return mode;
}
