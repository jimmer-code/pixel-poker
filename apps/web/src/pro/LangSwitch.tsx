import type { ReactNode } from "react";
import { lang, setLang } from "../i18n";

/** EN / 中文 toggle for top bars. Switching reloads the page in the new language. */
export function LangSwitch(): ReactNode {
  return (
    <span className="seg2 lang-switch" role="group" aria-label="Language / 语言" data-testid="lang-switch" data-lang={lang}>
      <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")} data-testid="lang-en">EN</button>
      <button type="button" aria-pressed={lang === "zh"} onClick={() => setLang("zh")} data-testid="lang-zh">中文</button>
    </span>
  );
}
