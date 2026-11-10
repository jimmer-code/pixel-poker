// 学习模式的公开入口。以后 HUD / 点评卡打开手册时：
//   import { openHandbook } from "../learn";
//   openHandbook("MDF");
// 会返回目标册/节，并在学习页已挂载时自动切过去。
export { LearnScreen, openHandbook, type LearnScreenProps, type HandbookLocation } from "./LearnScreen";
export { HANDBOOK } from "./handbook/data";
