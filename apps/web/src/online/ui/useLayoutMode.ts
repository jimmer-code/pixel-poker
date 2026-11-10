import { useEffect, useState } from "react";
import { layoutFor, type LayoutMode } from "../../game/layout";

/** 与单机 TableScreen 相同的三档布局判定（pc / tablet / mobile），折叠屏实时切换。 */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() =>
    layoutFor(window.innerWidth, window.innerHeight),
  );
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
