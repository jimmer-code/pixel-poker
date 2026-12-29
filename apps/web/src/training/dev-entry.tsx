import { createRoot } from "react-dom/client";
import React from "react";
import { seededRng } from "@pp/evaluator";
import { generateSpots } from "./spots";
import { SpotTrainer } from "./SpotTrainer";
import "../styles.css";
import { initTheme } from "../theme";

initTheme();

function DevTrainer(): React.ReactElement {
  const [state, setState] = React.useState<{ spots: Awaited<ReturnType<typeof generateSpots>> | null; error: string | null }>({ spots: null, error: null });
  React.useEffect(() => {
    void generateSpots({ count: 20, rng: seededRng(36) }).then((spots) => setState({ spots, error: null })).catch((error: unknown) => setState({ spots: null, error: error instanceof Error ? error.message : "出题失败" }));
  }, []);
  if (state.error) return <main className="st-shell"><section className="st-summary"><h1>局面快练</h1><p>出题失败：{state.error}</p></section></main>;
  if (!state.spots) return <main className="st-shell"><section className="st-loading">正在准备 20 道局面…</section></main>;
  return <SpotTrainer spots={state.spots} onFinish={() => {}} title="局面快练（开发入口）" />;
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(<DevTrainer />);
