// Wires static HTML pages (legal docs) to the shared theme state.
import { getTheme, setTheme } from "./theme";
import { getLocale } from "@pp/i18n";

function isZh(): boolean {
  try {
    return getLocale() === "zh";
  } catch {
    return document.documentElement.lang.startsWith("zh");
  }
}

function syncButton(btn: HTMLButtonElement): void {
  const dark = getTheme() === "dark";
  const zh = isZh();
  btn.setAttribute("aria-checked", String(dark));
  btn.setAttribute("data-theme-state", dark ? "dark" : "light");
  btn.setAttribute("aria-label", zh ? "黑夜模式" : "Night mode");
  const action = dark
    ? zh ? "切换到白天模式" : "Switch to day mode"
    : zh ? "切换到黑夜模式" : "Switch to night mode";
  btn.setAttribute("title", action);
}

function init(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]"));
  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      setTheme(getTheme() === "dark" ? "light" : "dark");
      for (const b of buttons) syncButton(b);
    });
    syncButton(btn);
  }
  globalThis.addEventListener("pixel-poker:theme-change", () => {
    for (const b of buttons) syncButton(b);
  });
}

init();
