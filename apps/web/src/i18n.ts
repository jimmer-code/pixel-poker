// UI language. English is the default; browsers whose language starts with "zh"
// get Chinese. `?lang=en|zh` overrides and is remembered in localStorage.
// The language is fixed for the life of the page: switching saves and reloads,
// so module-level labels and React components read the same value.

export type Lang = "en" | "zh";

const LANG_KEY = "pixel-poker.lang";

const isLang = (value: unknown): value is Lang => value === "en" || value === "zh";

function resolveLang(): Lang {
  // Outside a browser (unit tests, build scripts) keep the source language the
  // existing tests assert on.
  if (typeof document === "undefined") return "zh";
  try {
    const query = new URLSearchParams(globalThis.location?.search ?? "").get("lang");
    if (isLang(query)) {
      globalThis.localStorage?.setItem(LANG_KEY, query);
      return query;
    }
    const saved = globalThis.localStorage?.getItem(LANG_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // Private mode without storage: fall through to the browser language.
  }
  const browser = globalThis.navigator?.language ?? "";
  return browser.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export const lang: Lang = resolveLang();

/** Pick the string for the current language. */
export function tr(en: string, zh: string): string {
  return lang === "zh" ? zh : en;
}

/** Save the language and reload so every label switches together. */
export function setLang(next: Lang): void {
  if (next === lang) return;
  try {
    globalThis.localStorage?.setItem(LANG_KEY, next);
  } catch {
    // Without storage the query parameter below still carries the choice.
  }
  const url = new URL(globalThis.location.href);
  url.searchParams.set("lang", next);
  globalThis.location.replace(url.toString());
}

const META = {
  en: {
    title: "Pixel Poker · GTO Study Trainer",
    description:
      "A mathematical game-theory study trainer for Texas Hold'em decisions. Daily GTO challenge, spot drills, leak report and mistake notebook, solved 100% in your browser with WebAssembly.",
  },
  zh: {
    title: "Pixel Poker · GTO 数学训练器",
    description: "德州扑克博弈论（GTO）决策分析与学习工具：每日挑战、局面快练、漏洞报告、错题本，全部在浏览器本地用 WebAssembly 计算。",
  },
} as const;

function setMeta(selector: string, attr: "name" | "property", key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

/** Sync <html lang>, <title> and share tags with the current language. */
export function applyDocumentLang(titleSuffix?: { en: string; zh: string }): void {
  if (typeof document === "undefined") return;
  const meta = META[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  const title = titleSuffix ? `Pixel Poker · ${tr(titleSuffix.en, titleSuffix.zh)}` : meta.title;
  document.title = title;
  setMeta('meta[name="description"]', "name", "description", meta.description);
  setMeta('meta[property="og:title"]', "property", "og:title", title);
  setMeta('meta[property="og:description"]', "property", "og:description", meta.description);
  setMeta('meta[property="og:locale"]', "property", "og:locale", lang === "zh" ? "zh_CN" : "en_US");
  setMeta('meta[name="twitter:title"]', "name", "twitter:title", title);
  setMeta('meta[name="twitter:description"]', "name", "twitter:description", meta.description);
}
