// 由 data/preflop/convert-leakproof.mjs 生成的 JSON 在构建期打包进来（不读文件系统，浏览器可用）。
import type { PreflopTable } from "./types";

import rfiBTN from "../../../../data/preflop/6max-100bb/rfi-BTN.json";
import rfiCO from "../../../../data/preflop/6max-100bb/rfi-CO.json";
import rfiHJ from "../../../../data/preflop/6max-100bb/rfi-HJ.json";
import rfiSB from "../../../../data/preflop/6max-100bb/rfi-SB.json";
import rfiUTG from "../../../../data/preflop/6max-100bb/rfi-UTG.json";
import vs3betBTNVsBB from "../../../../data/preflop/6max-100bb/vs-3bet-BTN-vs-BB.json";
import vs3betBTNVsSB from "../../../../data/preflop/6max-100bb/vs-3bet-BTN-vs-SB.json";
import vs3betCOVsBB from "../../../../data/preflop/6max-100bb/vs-3bet-CO-vs-BB.json";
import vs3betCOVsBTN from "../../../../data/preflop/6max-100bb/vs-3bet-CO-vs-BTN.json";
import vs3betCOVsSB from "../../../../data/preflop/6max-100bb/vs-3bet-CO-vs-SB.json";
import vs3betHJVsBB from "../../../../data/preflop/6max-100bb/vs-3bet-HJ-vs-BB.json";
import vs3betHJVsBTN from "../../../../data/preflop/6max-100bb/vs-3bet-HJ-vs-BTN.json";
import vs3betHJVsCO from "../../../../data/preflop/6max-100bb/vs-3bet-HJ-vs-CO.json";
import vs3betHJVsSB from "../../../../data/preflop/6max-100bb/vs-3bet-HJ-vs-SB.json";
import vs3betSBVsBB from "../../../../data/preflop/6max-100bb/vs-3bet-SB-vs-BB.json";
import vs3betUTGVsBB from "../../../../data/preflop/6max-100bb/vs-3bet-UTG-vs-BB.json";
import vs3betUTGVsBTN from "../../../../data/preflop/6max-100bb/vs-3bet-UTG-vs-BTN.json";
import vs3betUTGVsCO from "../../../../data/preflop/6max-100bb/vs-3bet-UTG-vs-CO.json";
import vs3betUTGVsHJ from "../../../../data/preflop/6max-100bb/vs-3bet-UTG-vs-HJ.json";
import vs3betUTGVsSB from "../../../../data/preflop/6max-100bb/vs-3bet-UTG-vs-SB.json";
import vs4betBBVsBTN from "../../../../data/preflop/6max-100bb/vs-4bet-BB-vs-BTN.json";
import vs4betBBVsCO from "../../../../data/preflop/6max-100bb/vs-4bet-BB-vs-CO.json";
import vs4betBBVsHJ from "../../../../data/preflop/6max-100bb/vs-4bet-BB-vs-HJ.json";
import vs4betBBVsSB from "../../../../data/preflop/6max-100bb/vs-4bet-BB-vs-SB.json";
import vs4betBBVsUTG from "../../../../data/preflop/6max-100bb/vs-4bet-BB-vs-UTG.json";
import vs4betBTNVsCO from "../../../../data/preflop/6max-100bb/vs-4bet-BTN-vs-CO.json";
import vs4betBTNVsHJ from "../../../../data/preflop/6max-100bb/vs-4bet-BTN-vs-HJ.json";
import vs4betBTNVsUTG from "../../../../data/preflop/6max-100bb/vs-4bet-BTN-vs-UTG.json";
import vs4betCOVsHJ from "../../../../data/preflop/6max-100bb/vs-4bet-CO-vs-HJ.json";
import vs4betCOVsUTG from "../../../../data/preflop/6max-100bb/vs-4bet-CO-vs-UTG.json";
import vs4betHJVsUTG from "../../../../data/preflop/6max-100bb/vs-4bet-HJ-vs-UTG.json";
import vs4betSBVsBTN from "../../../../data/preflop/6max-100bb/vs-4bet-SB-vs-BTN.json";
import vs4betSBVsCO from "../../../../data/preflop/6max-100bb/vs-4bet-SB-vs-CO.json";
import vs4betSBVsHJ from "../../../../data/preflop/6max-100bb/vs-4bet-SB-vs-HJ.json";
import vs4betSBVsUTG from "../../../../data/preflop/6max-100bb/vs-4bet-SB-vs-UTG.json";
import vs5betBTNVsBB from "../../../../data/preflop/6max-100bb/vs-5bet-BTN-vs-BB.json";
import vs5betBTNVsSB from "../../../../data/preflop/6max-100bb/vs-5bet-BTN-vs-SB.json";
import vs5betCOVsBB from "../../../../data/preflop/6max-100bb/vs-5bet-CO-vs-BB.json";
import vs5betCOVsBTN from "../../../../data/preflop/6max-100bb/vs-5bet-CO-vs-BTN.json";
import vs5betCOVsSB from "../../../../data/preflop/6max-100bb/vs-5bet-CO-vs-SB.json";
import vs5betHJVsBB from "../../../../data/preflop/6max-100bb/vs-5bet-HJ-vs-BB.json";
import vs5betHJVsBTN from "../../../../data/preflop/6max-100bb/vs-5bet-HJ-vs-BTN.json";
import vs5betHJVsCO from "../../../../data/preflop/6max-100bb/vs-5bet-HJ-vs-CO.json";
import vs5betHJVsSB from "../../../../data/preflop/6max-100bb/vs-5bet-HJ-vs-SB.json";
import vs5betSBVsBB from "../../../../data/preflop/6max-100bb/vs-5bet-SB-vs-BB.json";
import vs5betUTGVsBB from "../../../../data/preflop/6max-100bb/vs-5bet-UTG-vs-BB.json";
import vs5betUTGVsBTN from "../../../../data/preflop/6max-100bb/vs-5bet-UTG-vs-BTN.json";
import vs5betUTGVsCO from "../../../../data/preflop/6max-100bb/vs-5bet-UTG-vs-CO.json";
import vs5betUTGVsHJ from "../../../../data/preflop/6max-100bb/vs-5bet-UTG-vs-HJ.json";
import vs5betUTGVsSB from "../../../../data/preflop/6max-100bb/vs-5bet-UTG-vs-SB.json";
import vsRfiBBVsBTN from "../../../../data/preflop/6max-100bb/vs-rfi-BB-vs-BTN.json";
import vsRfiBBVsCO from "../../../../data/preflop/6max-100bb/vs-rfi-BB-vs-CO.json";
import vsRfiBBVsHJ from "../../../../data/preflop/6max-100bb/vs-rfi-BB-vs-HJ.json";
import vsRfiBBVsSB from "../../../../data/preflop/6max-100bb/vs-rfi-BB-vs-SB.json";
import vsRfiBBVsUTG from "../../../../data/preflop/6max-100bb/vs-rfi-BB-vs-UTG.json";
import vsRfiBTNVsCO from "../../../../data/preflop/6max-100bb/vs-rfi-BTN-vs-CO.json";
import vsRfiBTNVsHJ from "../../../../data/preflop/6max-100bb/vs-rfi-BTN-vs-HJ.json";
import vsRfiBTNVsUTG from "../../../../data/preflop/6max-100bb/vs-rfi-BTN-vs-UTG.json";
import vsRfiCOVsHJ from "../../../../data/preflop/6max-100bb/vs-rfi-CO-vs-HJ.json";
import vsRfiCOVsUTG from "../../../../data/preflop/6max-100bb/vs-rfi-CO-vs-UTG.json";
import vsRfiHJVsUTG from "../../../../data/preflop/6max-100bb/vs-rfi-HJ-vs-UTG.json";
import vsRfiSBVsBTN from "../../../../data/preflop/6max-100bb/vs-rfi-SB-vs-BTN.json";
import vsRfiSBVsCO from "../../../../data/preflop/6max-100bb/vs-rfi-SB-vs-CO.json";
import vsRfiSBVsHJ from "../../../../data/preflop/6max-100bb/vs-rfi-SB-vs-HJ.json";
import vsRfiSBVsUTG from "../../../../data/preflop/6max-100bb/vs-rfi-SB-vs-UTG.json";

export const PREFLOP_TABLES: PreflopTable[] = [
  rfiBTN as PreflopTable,
  rfiCO as PreflopTable,
  rfiHJ as PreflopTable,
  rfiSB as PreflopTable,
  rfiUTG as PreflopTable,
  vs3betBTNVsBB as PreflopTable,
  vs3betBTNVsSB as PreflopTable,
  vs3betCOVsBB as PreflopTable,
  vs3betCOVsBTN as PreflopTable,
  vs3betCOVsSB as PreflopTable,
  vs3betHJVsBB as PreflopTable,
  vs3betHJVsBTN as PreflopTable,
  vs3betHJVsCO as PreflopTable,
  vs3betHJVsSB as PreflopTable,
  vs3betSBVsBB as PreflopTable,
  vs3betUTGVsBB as PreflopTable,
  vs3betUTGVsBTN as PreflopTable,
  vs3betUTGVsCO as PreflopTable,
  vs3betUTGVsHJ as PreflopTable,
  vs3betUTGVsSB as PreflopTable,
  vs4betBBVsBTN as PreflopTable,
  vs4betBBVsCO as PreflopTable,
  vs4betBBVsHJ as PreflopTable,
  vs4betBBVsSB as PreflopTable,
  vs4betBBVsUTG as PreflopTable,
  vs4betBTNVsCO as PreflopTable,
  vs4betBTNVsHJ as PreflopTable,
  vs4betBTNVsUTG as PreflopTable,
  vs4betCOVsHJ as PreflopTable,
  vs4betCOVsUTG as PreflopTable,
  vs4betHJVsUTG as PreflopTable,
  vs4betSBVsBTN as PreflopTable,
  vs4betSBVsCO as PreflopTable,
  vs4betSBVsHJ as PreflopTable,
  vs4betSBVsUTG as PreflopTable,
  vs5betBTNVsBB as PreflopTable,
  vs5betBTNVsSB as PreflopTable,
  vs5betCOVsBB as PreflopTable,
  vs5betCOVsBTN as PreflopTable,
  vs5betCOVsSB as PreflopTable,
  vs5betHJVsBB as PreflopTable,
  vs5betHJVsBTN as PreflopTable,
  vs5betHJVsCO as PreflopTable,
  vs5betHJVsSB as PreflopTable,
  vs5betSBVsBB as PreflopTable,
  vs5betUTGVsBB as PreflopTable,
  vs5betUTGVsBTN as PreflopTable,
  vs5betUTGVsCO as PreflopTable,
  vs5betUTGVsHJ as PreflopTable,
  vs5betUTGVsSB as PreflopTable,
  vsRfiBBVsBTN as PreflopTable,
  vsRfiBBVsCO as PreflopTable,
  vsRfiBBVsHJ as PreflopTable,
  vsRfiBBVsSB as PreflopTable,
  vsRfiBBVsUTG as PreflopTable,
  vsRfiBTNVsCO as PreflopTable,
  vsRfiBTNVsHJ as PreflopTable,
  vsRfiBTNVsUTG as PreflopTable,
  vsRfiCOVsHJ as PreflopTable,
  vsRfiCOVsUTG as PreflopTable,
  vsRfiHJVsUTG as PreflopTable,
  vsRfiSBVsBTN as PreflopTable,
  vsRfiSBVsCO as PreflopTable,
  vsRfiSBVsHJ as PreflopTable,
  vsRfiSBVsUTG as PreflopTable,
];
