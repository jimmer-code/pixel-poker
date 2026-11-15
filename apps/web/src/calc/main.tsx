import { createRoot } from "react-dom/client";
import { App } from "./App";
import "../styles.css";
import "./calc.css";

async function boot(): Promise<void> {
  try {
    await document.fonts.load('1rem "Josefin Sans"', "计算器心算速练速查卡底池胜率弃牌跟注下注范围公共牌手牌对手 outs");
    await document.fonts.ready;
  } catch {
    // 字体加载失败时退回系统字体，不阻塞页面。
  }
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(<App />);
}

void boot();
