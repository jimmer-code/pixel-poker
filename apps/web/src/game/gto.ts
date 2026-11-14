// 练习桌 GTO 的浏览器端 advisor 装配（PLAN 7.x / 9.3）。
// 全桌共享一个实例：解库命中缓存、L3 子博弈缓存与求解 Worker 跨座位/跨手复用，
// 不给每个座位各开一个昂贵 Worker。createBrowserAdvisor 优先用 Web Worker 跑
// L3（不阻塞主线程）；Worker 构造失败或不存在时它自带主线程内联 WASM 回退。
import { createBrowserAdvisor, type Advisor } from "@pp/advisor";
import type { AdvisorLike } from "@pp/bots";

/** 解库静态文件前缀：按 <base>/<场景 id>/<代表翻牌>.ppflop 取文件。 */
export const SOLVE_LIB_BASE_URL = "/data/solves/lib";

let shared: Advisor | null = null;

/** 共享的浏览器 advisor（懒建，只在真有 GTO 座位时才创建）。 */
export function browserGtoAdvisor(): Advisor {
  shared ??= createBrowserAdvisor({ solveLibBaseUrl: SOLVE_LIB_BASE_URL });
  return shared;
}

/**
 * roster 默认的 GTO advisor 工厂：globalThis.__PP_GTO_ADVISOR__ 存在时优先
 * （e2e/调试注入的稳定假实现，不依赖解库文件/Worker/WASM），否则用共享的
 * 浏览器 advisor。每次开局调用一次，返回的实例供本桌所有 GTO 座位共用。
 */
export function gtoAdvisorFactory(): AdvisorLike {
  const injected = (globalThis as { __PP_GTO_ADVISOR__?: () => AdvisorLike })
    .__PP_GTO_ADVISOR__;
  return injected?.() ?? browserGtoAdvisor();
}
