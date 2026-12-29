// Shared day/night theme state. First visit is always light; only an explicit
// saved choice flips to dark. System `prefers-color-scheme` never overrides it.
export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "pixel-poker.theme";
export const THEME_CHANGE_EVENT = "pixel-poker:theme-change";

const THEME_COLORS: Record<Theme, string> = {
  light: "#f5f0e5",
  dark: "#060a09",
};

export function readStoredTheme(): Theme | null {
  try {
    const value = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

export function getTheme(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function applyTheme(theme: Theme, persist = false): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const changed = root.dataset.theme !== theme;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
  if (persist) {
    try {
      globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Private mode: the current page still switches for this session.
    }
  }
  if (changed && typeof globalThis.dispatchEvent === "function") {
    globalThis.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }
}

/** Call once on app boot; keeps an inline head script's choice and the DOM in sync. */
export function initTheme(): Theme {
  const theme = readStoredTheme() ?? getTheme();
  applyTheme(theme === "dark" ? "dark" : "light");
  return theme;
}

export function setTheme(theme: Theme): void {
  applyTheme(theme, true);
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === "dark" ? "light" : "dark";
  applyTheme(next, true);
  return next;
}

export function subscribeTheme(onChange: () => void): () => void {
  if (typeof globalThis.addEventListener !== "function") return () => {};
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const next = event.newValue === "dark" ? "dark" : "light";
    applyTheme(next);
  };
  globalThis.addEventListener(THEME_CHANGE_EVENT, onChange);
  globalThis.addEventListener("storage", onStorage);
  return () => {
    globalThis.removeEventListener(THEME_CHANGE_EVENT, onChange);
    globalThis.removeEventListener("storage", onStorage);
  };
}
