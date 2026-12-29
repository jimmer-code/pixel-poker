import { createRoot } from "react-dom/client";
import { App } from "./App";
import "../styles.css";
import "./calc.css";
import { applyDocumentLang } from "../i18n";
import { initTheme } from "../theme";

initTheme();
applyDocumentLang({ en: "Equity Calculator & Mental Math", zh: "算牌器 + 心算速练" });

async function boot(): Promise<void> {
  try {
    await document.fonts.load('1rem "Space Grotesk"');
    await document.fonts.ready;
  } catch {
    // 字体加载失败时退回系统字体，不阻塞页面。
  }
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(<App />);
}

void boot();
