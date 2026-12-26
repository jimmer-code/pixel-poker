// Display language shared by every package and the web app.
// In a browser the language is resolved once, before any module computes a
// label: `?lang=en|zh` wins and is remembered in localStorage, then the saved
// choice, then the browser language. Outside a browser (unit tests, the online
// server) it stays "zh", the source language the existing tests assert on.
// Tests switch it with `setLocale`.

export type Lang = "en" | "zh";

const LANG_KEY = "pixel-poker.lang";

export const isLang = (value: unknown): value is Lang => value === "en" || value === "zh";

// The browser globals this module reads; packages compile without the DOM lib.
interface BrowserGlobals {
  document?: unknown;
  location?: { search: string };
  localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  navigator?: { language?: string };
}

function resolveLang(): Lang {
  const g = globalThis as BrowserGlobals;
  if (g.document === undefined) return "zh";
  try {
    const query = new URLSearchParams(g.location?.search ?? "").get("lang");
    if (isLang(query)) {
      g.localStorage?.setItem(LANG_KEY, query);
      return query;
    }
    const saved = g.localStorage?.getItem(LANG_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // Private mode without storage: fall through to the browser language.
  }
  const browser = g.navigator?.language ?? "";
  return browser.toLowerCase().startsWith("zh") ? "zh" : "en";
}

let current: Lang = resolveLang();

/** The current display language. */
export function getLocale(): Lang {
  return current;
}

/** Switch the language for the rest of the process. Tests only; the web app reloads instead. */
export function setLocale(next: Lang): void {
  current = next;
}

/** Pick the string for the current language. Call it when the text is shown, not at module load. */
export function tr(en: string, zh: string): string {
  return current === "zh" ? zh : en;
}

export const LANG_STORAGE_KEY = LANG_KEY;
