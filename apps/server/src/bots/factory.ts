// 联机 AI 补位工厂：正式 Bot 来自 @pp/bots（novice = NoviceBot，其余 = 风格 Bot，
// gto = createGtoBot + @pp/advisor 的 Node advisor）。
// 只能看 Observation（PLAN 6.4.1）；Room 只经 Bot 接口调用。
import { createGtoBot, createNoviceBot, createStyleBot, type Bot } from "@pp/bots";
import { createNodeAdvisor, type Advisor } from "@pp/advisor";
import type { BotDifficulty, BotStyle } from "@pp/protocol";

const NAMES: Record<BotStyle, string> = { novice: "新手", rock: "岩石", maniac: "疯子", fish: "鱼", reg: "老手", gto: "GTO" };

// 全进程共享一个 advisor：解库命中缓存、L3 子博弈缓存跨房间/跨 Bot 复用；
// 各 GTO Bot 自己的逐决策点缓存仍在各自实例里。
let sharedAdvisor: Advisor | null = null;
function gtoAdvisor(): Advisor {
  sharedAdvisor ??= createNodeAdvisor();
  return sharedAdvisor;
}

export function createBot(style: BotStyle, difficulty: BotDifficulty): Bot {
  if (style === "novice") return createNoviceBot({ name: NAMES.novice });
  if (style === "gto") return createGtoBot({ advisor: gtoAdvisor(), name: NAMES.gto });
  return createStyleBot({ persona: style, difficulty, name: NAMES[style] });
}
