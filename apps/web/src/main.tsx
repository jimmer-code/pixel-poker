import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { applyDocumentLang } from "./i18n";
import { initTheme } from "./theme";

initTheme();
applyDocumentLang();

async function boot(): Promise<void> {
  try {
    await Promise.all([document.fonts.load('1rem "Space Grotesk"'), document.fonts.load('600 1rem "Barlow Condensed"', "0123456789.%")]);
    await document.fonts.ready;
  } catch {
    // 字体加载失败时退回系统字体，不阻塞开局。
  }
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(<App />);
}

void boot();
