// 计算器页外壳：顶部三个标签（计算器 / 心算速练 / 速查卡）。
import { useState } from "react";
import { Calculator } from "./Calculator";
import { CheatSheet } from "./CheatSheet";
import { MentalDrill } from "./MentalDrill";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";

type Tab = "calc" | "drill" | "sheet";

const TABS: readonly { id: Tab; en: string; zh: string }[] = [
  { id: "calc", en: "Equity Calculator", zh: "计算器" },
  { id: "drill", en: "Mental Math", zh: "心算速练" },
  { id: "sheet", en: "Cheat Sheet", zh: "速查卡" },
];

export function App() {
  const [tab, setTab] = useState<Tab>("calc");
  return (
    <div className="app calc-app">
      <header className="calc-topbar">
        <b>{tr("Pixel Poker · Equity Calculator", "牌室 · 算牌器")}</b>
        <span>{tr("Post-session analysis + mental math practice", "赛后复盘 + 心算练习")}</span>
        <div className="calc-topbar-actions">
          <a
            href="/"
            style={{
              minHeight: "44px",
              display: "inline-flex",
              alignItems: "center",
              color: "var(--ink-2)",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            ← {tr("Home", "回首页")}
          </a>
          <ThemeToggle />
        </div>
      </header>
      <nav className="calc-tabs" data-testid="calc-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`calc-tab${tab === t.id ? " on" : ""}`}
            data-testid={`tab-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            {tr(t.en, t.zh)}
          </button>
        ))}
      </nav>
      <main className="calc-main">
        {tab === "calc" && <Calculator />}
        {tab === "drill" && <MentalDrill />}
        {tab === "sheet" && <CheatSheet />}
      </main>
    </div>
  );
}
