import { useEffect, useRef, useState } from "react";
import type { GameView, Speed } from "../game/controller";
import { displayScale, type LayoutMode } from "../game/layout";
import { TableRenderer } from "../render/tableRenderer";

interface Props {
  view: GameView;
  mode: LayoutMode;
  speed: Speed;
}

/** Pixi 画布容器：按可用空间取整数倍缩放；模式切换时重建渲染器。 */
export function PokerCanvas({ view, mode, speed }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<TableRenderer | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = (): void => {
      const rect = host.getBoundingClientRect();
      // 牌桌留出边框/阴影的余量；PC 取可用区域的最大等比尺寸，手机和平板仍是整数倍。
      const margin = mode === "pc" ? 20 : 8;
      setScale(displayScale(mode, Math.max(1, rect.width - margin), Math.max(1, rect.height - margin)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new TableRenderer();
    rendererRef.current = renderer;
    let cancelled = false;
    void renderer.init(host, mode, scale, speed).then(() => {
      if (cancelled) {
        renderer.destroy();
      } else {
        renderer.setView(viewRef.current);
      }
    });
    return () => {
      cancelled = true;
      renderer.destroy();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
    // 只在布局模式变化时重建；scale / speed / view 由下面的 effect 增量更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    rendererRef.current?.setScale(scale);
  }, [scale]);

  useEffect(() => {
    rendererRef.current?.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    rendererRef.current?.setView(view);
  }, [view]);

  return <div className="poker-canvas" ref={hostRef} data-testid="poker-canvas" />;
}
