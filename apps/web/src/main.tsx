import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

async function boot(): Promise<void> {
  try {
    await document.fonts.load(
      '12px "Fusion Pixel"',
      "自由桌底池弃牌跟注加注全下翻牌前摊牌筹码菜单设置",
    );
    await document.fonts.ready;
  } catch {
    // 字体加载失败时退回系统字体，不阻塞开局。
  }
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(<App />);
}

void boot();
