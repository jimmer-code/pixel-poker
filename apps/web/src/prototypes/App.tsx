// 原型入口页：/prototypes.html
// 顶部：局面、简明/专业、PC/手机、辅助档位、组件切换。
// PC 是「牌桌 + 右侧 420px 教练面板」；手机是「牌桌 + 底部抽屉（可上拉）」。
import { useMemo, useRef, useState, type ReactNode } from "react";
import { HowProvider } from "./components/How";
import { Hud } from "./components/Hud";
import { ReviewCard } from "./components/ReviewCard";
import { RangeHeatmap } from "./components/RangeHeatmap";
import { RangeCompare } from "./components/RangeCompare";
import { Replay } from "./components/Replay";
import { ActionDock, TableStage } from "./components/TableStage";
import { combosOf } from "@pp/evaluator";
import { fixtures, scenario, SCENARIOS, type ScenarioKey } from "./data";
import { actionClass, freqShort, type Assist, type Mode } from "./format";
import type { ActionDef, AnyFixture, ClassAgg, FixtureA, FixtureB, FixtureC, HeroFreq, RangeSnapshot, SolverHand } from "./types";

type ComponentKey = "hud" | "review" | "heatmap" | "compare" | "replay";

const COMPONENTS: { key: ComponentKey; label: string; plan: string }[] = [
  { key: "hud", label: "实时 HUD", plan: "6.1A" },
  { key: "review", label: "点评卡", plan: "6.1B" },
  { key: "heatmap", label: "范围热力图", plan: "6.5.2" },
  { key: "compare", label: "范围对比", plan: "6.5.3" },
  { key: "replay", label: "复盘", plan: "6.1C" },
];

function defaultAction(kind: ScenarioKey): HeroFreq | null {
  const f = scenario(kind);
  const preferred = kind === "C" ? "bet" : "call";
  return f.heroFreqs.find((x) => x.kind === preferred) ?? f.heroFreqs[0] ?? null;
}

function snapshotB(b: FixtureB): RangeSnapshot {
  const actions: ActionDef[] = [{ kind: "fold" }, { kind: "call" }, { kind: "raise" }];
  const classes: Record<string, ClassAgg> = {};
  let combos = 0;
  for (const [hc, cell] of Object.entries(b.table)) {
    const n = combosOf(hc).length;
    combos += n;
    classes[hc] = { combos: n, freqs: [cell.fold, cell.call, cell.raise], evs: [0, 0, 0], ev: 0 };
  }
  return {
    label: "BB 面对 BTN 开池 · Leakproof 全表",
    source: b.source,
    actions,
    classes,
    tiers: b.tiers,
    combos,
  };
}

function snapshotFor(kind: ScenarioKey, fixture: AnyFixture): { snap: RangeSnapshot; hands?: SolverHand[]; showEv: boolean } {
  if (kind === "B") {
    return { snap: snapshotB(fixture as FixtureB), showEv: false };
  }
  const f = fixture as FixtureA | FixtureC;
  return {
    snap: {
      label: kind === "A" ? "BTN 面对 BB 转牌下注 · 求解器策略" : "BTN 面对 BB 河牌过牌 · 求解器策略",
      source: `WASM solve() · ${f.solver.tree}`,
      actions: f.node.actions,
      classes: f.node.classes,
      tiers: f.tiersHero,
      combos: f.node.hands.length,
    },
    hands: f.node.hands,
    showEv: true,
  };
}

export function App(): ReactNode {
  const [kind, setKind] = useState<ScenarioKey>("A");
  const [mode, setMode] = useState<Mode>("simple");
  const [device, setDevice] = useState<"pc" | "mobile">(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches ? "mobile" : "pc",
  );
  const [assist, setAssist] = useState<Assist>("L3");
  const [component, setComponent] = useState<ComponentKey>("hud");
  const [chosen, setChosen] = useState<HeroFreq | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dragY = useRef<number | null>(null);
  const dragged = useRef(false);

  const fixture = scenario(kind);
  const built = useMemo(() => snapshotFor(kind, fixture), [kind, fixture]);
  const defaultPick = defaultAction(kind);

  const chooseScenario = (k: ScenarioKey): void => {
    setKind(k);
    setChosen(component === "review" ? defaultAction(k) : null);
    if (device === "mobile" && component !== "hud") setDrawerOpen(true);
  };

  const chooseAction = (f: HeroFreq): void => {
    setChosen(f);
    setComponent("review");
    if (device === "mobile") setDrawerOpen(true);
  };

  const go = (c: ComponentKey): void => {
    setComponent(c);
    if (c === "review" && !chosen) setChosen(defaultAction(kind));
    if (device === "mobile" && c !== "hud") setDrawerOpen(true);
  };

  const coach = (() => {
    switch (component) {
      case "hud":
        return (
          <Hud
            key={kind}
            kind={kind}
            fixture={fixture}
            mode={mode}
            assist={assist}
            onMode={setMode}
            onShowRange={() => go("heatmap")}
          />
        );
      case "review":
        return <ReviewCard fixture={fixture} chosen={chosen} onChoose={setChosen} mode={mode} />;
      case "heatmap":
        return (
          <RangeHeatmap
            snapshot={built.snap}
            mode={mode}
            heroClass={kind === "B" ? (fixture as FixtureB).heroClass : "K8s"}
            hands={built.hands}
            showEv={built.showEv}
            onPro={() => setMode("pro")}
            title={kind === "B" ? "13×13 · Leakproof 防守表" : "13×13 · 求解器每手牌策略"}
          />
        );
      case "compare":
        return <RangeCompare kind={kind} fixture={fixture} mode={mode} />;
      case "replay":
        return <Replay replay={fixtures.replay} mode={mode} />;
    }
  })();

  const summary = summaryFor(kind);

  return (
    <HowProvider>
      <div className="proto-page" data-testid="prototypes-page" data-mode={mode} data-device={device} data-assist={assist} data-scenario={kind}>
        <header className="topbar">
          <div className="brand">
            <i>♠</i>
            <div>
              <h1>HUD / 热力图 / 复盘 · 可交互原型</h1>
              <p>PLAN 6.5.6 · 数据来自求解器 / 评估器 / Leakproof 表 · 给 Jimmy 拍板</p>
            </div>
          </div>
          <div className="global-switches">
            <Seg
              label="局面"
              items={SCENARIOS.map((s) => ({ value: s.key, label: `${s.short} ${s.label}`, testid: `scenario-${s.key}` }))}
              value={kind}
              onChange={(v) => chooseScenario(v as ScenarioKey)}
              wide
            />
            <Seg
              label="模式"
              items={[
                { value: "simple", label: "简明", testid: "mode-simple" },
                { value: "pro", label: "专业", testid: "mode-pro" },
              ]}
              value={mode}
              onChange={(v) => setMode(v as Mode)}
            />
            <Seg
              label="预览"
              items={[
                { value: "pc", label: "PC", testid: "device-pc" },
                { value: "mobile", label: "手机", testid: "device-mobile" },
              ]}
              value={device}
              onChange={(v) => {
                setDevice(v as "pc" | "mobile");
                if (v === "mobile" && component !== "hud") setDrawerOpen(true);
              }}
            />
            <Seg
              label="辅助"
              items={[
                { value: "L3", label: "L3 全辅助", testid: "assist-L3" },
                { value: "L2", label: "L2 半辅助", testid: "assist-L2" },
                { value: "L1", label: "L1 无辅助", testid: "assist-L1" },
              ]}
              value={assist}
              onChange={(v) => setAssist(v as Assist)}
              wide
            />
          </div>
        </header>

        <nav className="tabs" aria-label="组件">
          <span className="tabs-label">组件</span>
          {COMPONENTS.map((c) => (
            <button
              key={c.key}
              className={`tab ${component === c.key ? "on" : ""}`}
              data-testid={`tab-${c.key}`}
              aria-pressed={component === c.key}
              onClick={() => go(c.key)}
            >
              {c.label}
              <small>{c.plan}</small>
            </button>
          ))}
          <span className="tabs-hint">
            {device === "pc" ? "PC：右侧教练面板 420px" : "手机：底部抽屉 · 上拉展开"}
          </span>
        </nav>

        <main className="stage">
          {device === "pc" ? (
            component === "replay" ? (
              <div className="pc-replay" data-testid="pc-replay">
                {coach}
              </div>
            ) : (
              <div className="pc-stage">
                <div className="pc-table">
                  <TableStage
                    kind={kind}
                    fixture={fixture}
                    mode={mode}
                    variant="pc"
                    chosen={chosen}
                    onChoose={chooseAction}
                    showFreq={assist === "L3"}
                  />
                </div>
                <aside className="coach" data-testid="coach-panel">
                  <div className="coach-head">
                    <b>教练面板</b>
                    <span className="muted small">420px · 与牌桌同屏</span>
                  </div>
                  <div className="coach-scroll">{coach}</div>
                </aside>
              </div>
            )
          ) : (
            <div className="phone-wrap">
              <div className="phone" data-testid="phone">
                <div className="statusbar">
                  <span>9:41</span>
                  <span className="status-icons">▮▮▮ 5G ▰</span>
                </div>
                <div className="m-top">
                  <span className="m-brand">♠ 自由桌 · 10/20</span>
                  <span className="m-tag">{device === "mobile" ? "手机竖屏" : "PC"}</span>
                </div>
                <div className="m-table" data-testid="phone-table">
                  <TableStage
                    kind={kind}
                    fixture={fixture}
                    mode={mode}
                    variant="mobile"
                    chosen={chosen}
                    onChoose={chooseAction}
                    showFreq={assist === "L3"}
                    withDock={false}
                  />
                  <div className={`drawer ${drawerOpen ? "open" : ""}`} data-testid="drawer" data-expanded={drawerOpen ? "true" : "false"}>
                    <button
                      className="drawer-grip"
                      data-testid="drawer-grip"
                      aria-label={drawerOpen ? "收起抽屉" : "上拉展开抽屉"}
                      onPointerDown={(e) => {
                        dragY.current = e.clientY;
                        dragged.current = false;
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                      onPointerMove={(e) => {
                        if (dragY.current !== null && e.clientY - dragY.current < -24) {
                          dragged.current = true;
                          dragY.current = null;
                          setDrawerOpen(true);
                        }
                      }}
                      onPointerUp={() => {
                        dragY.current = null;
                      }}
                      onClick={() => {
                        if (dragged.current) {
                          dragged.current = false;
                          return;
                        }
                        setDrawerOpen((v) => !v);
                      }}
                    >
                      <i />
                    </button>
                    {drawerOpen ? (
                      <div className="drawer-body" data-testid="drawer-body">
                        <div className="drawer-head">
                          <span className="muted small">教练 · 手机抽屉</span>
                          <button className="btn btn-ghost btn-xs" data-testid="drawer-close" onClick={() => setDrawerOpen(false)}>
                            收起 ▾
                          </button>
                        </div>
                        <div className="drawer-scroll">{coach}</div>
                      </div>
                    ) : (
                      <div className="drawer-summary" data-testid="drawer-summary">
                        <div className="verdict" style={{ fontSize: 14 }}>
                          <em>{summary.verdict}</em>
                        </div>
                        <div className="freq" style={{ height: 22 }}>
                          {fixture.heroFreqs
                            .filter((f) => f.freq > 0.0005)
                            .map((f) => (
                              <div
                                key={`${f.kind}-${f.amount ?? ""}`}
                                className={`fseg f-${actionClass(f.kind)}`}
                                style={{ width: `${f.freq * 100}%` }}
                              >
                                {f.freq >= 0.2 ? <span>{freqShort(f.freq, mode)}</span> : null}
                              </div>
                            ))}
                        </div>
                        <div className="koujue mini">
                          <span className="k">口诀</span>
                          <span>{summary.koujue}</span>
                        </div>
                        <div className="drawer-hint">▴ 上拉看为什么（{component === "hud" ? "推理链" : COMPONENTS.find((c) => c.key === component)?.label}）</div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="m-dock">
                  <ActionDock
                    kind={kind}
                    fixture={fixture}
                    mode={mode}
                    chosen={chosen}
                    onChoose={chooseAction}
                    showFreq={assist === "L3"}
                  />
                </div>
              </div>
            </div>
          )}
        </main>

        <footer className="proto-foot">
          <span>
            动作颜色全站固定：<i className="lg f-fold" /> 弃牌冷灰 / <i className="lg f-call" /> 过牌跟注绿 / <i className="lg f-raise" /> 下注加注红，尺度越大越深（PLAN 6.5.2）。
          </span>
          <span className="muted">所有数字都可点开看「怎么算出来的」；简明模式用自然频数，专业模式百分比保留一位小数。</span>
        </footer>
      </div>
    </HowProvider>
  );
}

function summaryFor(kind: ScenarioKey): { verdict: string; koujue: string } {
  return {
    verdict:
      kind === "A"
        ? "跟注为主，偶尔加注，别弃牌。"
        : kind === "B"
          ? "100% 跟注。"
          : "100% 下注：小注为主，偶尔全下。",
    koujue:
      kind === "A"
        ? "我的胜算 > 需要的胜算 → 可以跟"
        : kind === "B"
          ? "面对开池先查表：在防守范围里就跟"
          : "没有摊牌价值 + 对手范围弱 → 可以诈唬",
  };
}

function Seg({
  label,
  items,
  value,
  onChange,
  wide,
}: {
  label: string;
  items: { value: string; label: string; testid: string }[];
  value: string;
  onChange: (v: string) => void;
  wide?: boolean;
}): ReactNode {
  return (
    <div className={`switch ${wide ? "wide" : ""}`}>
      <span className="switch-label">{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {items.map((item) => (
          <button
            key={item.value}
            className={value === item.value ? "on" : ""}
            data-testid={item.testid}
            aria-pressed={value === item.value}
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
