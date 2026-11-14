import type { Speed } from "./game/controller";

export interface DebugOptions {
  autoplay: number | null;
  heroBot: "gto" | null;
  speed: Speed | null;
  seed: number | null;
  holdShowdown: boolean;
}

/**
 * 调试参数（只用于本地和 Playwright）：
 *   ?autoplay=200&speed=max   玩家座位也交给 Bot，连打 200 手
 *   ?seed=42                  牌堆和 Bot 随机数可复现
 *   ?hold=showdown            摊牌后停留不进入下一手，方便截图
 */
export function readDebugOptions(search: string, enabled = false): DebugOptions {
  // 生产构建里不认这些参数，避免 ?seed= 固定牌堆。
  if (!enabled) return { autoplay: null, heroBot: null, speed: null, seed: null, holdShowdown: false };
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const autoplayRaw = params.get("autoplay");
  const autoplayValue = Number(autoplayRaw);
  const autoplay =
    autoplayRaw !== null && Number.isFinite(autoplayValue) && autoplayValue > 0
      ? Math.floor(autoplayValue)
      : null;
  const heroBot = params.get("heroBot") === "gto" ? "gto" : null;

  const speedRaw = params.get("speed");
  const speed =
    speedRaw === "slow" || speedRaw === "normal" || speedRaw === "fast" || speedRaw === "max"
      ? speedRaw
      : null;

  const seedRaw = params.get("seed");
  const seedValue = Number(seedRaw);
  const seed =
    seedRaw !== null && seedRaw.trim() !== "" && Number.isFinite(seedValue)
      ? Math.floor(seedValue)
      : null;

  return {
    autoplay,
    heroBot,
    speed,
    seed,
    holdShowdown: params.get("hold") === "showdown",
  };
}
