// 计算器页外壳：顶部三个标签（计算器 / 心算速练 / 速查卡）。
import { useState } from "react";
import { Calculator } from "./Calculator";
import { CheatSheet } from "./CheatSheet";
import { MentalDrill } from "./MentalDrill";
import { tr } from "../i18n";

type Tab = "calc" | "drill" | "sheet";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "calc", label: tr("Equity Calculator", "计算器") },
  { id: "drill", label: tr("Mental Math", "心算速练") },
  { id: "sheet", label: tr("Cheat Sheet", "速查卡") },
];

export function App() {
  const [tab, setTab] = useState<Tab>("calc");
  return (
    <div className="app calc-app">
      <header className="calc-topbar">
        <b>{tr("Pixel Poker · Equity Calculator", "牌室 · 算牌器")}</b>
        <span>{tr("Post-session analysis + mental math practice", "赛后复盘 + 心算练习")}</span>
        <a
          href="/"
          style={{
            minHeight: "44px",
            display: "inline-flex",
            alignItems: "center",
            color: "var(--ink-2)",
            textDecoration: "none",
          }}
        >
          ← {tr("Home", "回首页")}
        </a>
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
            {t.label}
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
