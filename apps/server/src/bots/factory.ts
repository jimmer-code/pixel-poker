// 联机 AI 补位工厂：正式 Bot 来自 @pp/bots（novice = NoviceBot，其余 = 风格 Bot）。
// 只能看 Observation、不跑求解器（PLAN 6.4.1 / 9.3）；Room 只经 Bot 接口调用。
import { createNoviceBot, createStyleBot, type Bot } from "@pp/bots";
import type { BotDifficulty, BotStyle } from "@pp/protocol";

const NAMES: Record<BotStyle, string> = { novice: "新手", rock: "岩石", maniac: "疯子", fish: "鱼", reg: "老手" };

export function createBot(style: BotStyle, difficulty: BotDifficulty): Bot {
  if (style === "novice") return createNoviceBot({ name: NAMES.novice });
  return createStyleBot({ persona: style, difficulty, name: NAMES[style] });
}
