// 我的能力：radar() 的 6–8 大类画成牌室风格雷达图；点一类展开概念列表、
// 熟练度条和辅助档位（L3 / L2 / L1，手动调时调用 setAssistOverride）。
import { useMemo, useState, type ReactNode } from "react";
import {
  assistTier,
  conceptSubtree,
  masteryOf,
  radar,
  type AssistTier,
  type EvalContext,
  type ProgressState,
} from "@pp/progress";
import { CONCEPT_NODES, CONCEPTS, conceptName as conceptLabel, MASTERY_CONFIG } from "./curriculum";
import { LeakReport } from "../training/LeakReport";
import { tr } from "../i18n";

export interface AbilityProps {
  state: ProgressState;
  ctx: EvalContext;
  onSetAssist: (conceptId: string, tier: AssistTier | null) => void;
  onPractice?: (conceptIds: string[]) => void;
}

// 和牌桌顶栏、设置弹窗同一套四个选项：Auto / Off / Guess / Full（P1-12）。
const TIERS: AssistTier[] = ["L1", "L2", "L3"];
const TIER_NAME: Record<AssistTier, string> = { L3: tr("Full", "全"), L2: tr("Guess", "半"), L1: tr("Off", "无") };

export function Ability({ state, ctx, onSetAssist, onPractice }: AbilityProps): ReactNode {
  const slices = radar(state, ctx);
  const [selected, setSelected] = useState<string>(slices[0]?.id ?? "");
  const group = MASTERY_CONFIG.radar.find((g) => g.id === selected) ?? MASTERY_CONFIG.radar[0];

  const nodes = useMemo(() => {
    if (!group) return [];
    const ids = new Set<string>();
    for (const root of group.roots) {
      for (const id of conceptSubtree(CONCEPTS, root)) ids.add(id);
    }
    return CONCEPT_NODES.filter((n) => ids.has(n.id));
  }, [group]);

  const rootId = group?.roots[0] ?? group?.id ?? "";
  const tier = assistTier(state, rootId);
  const manual = state.assist.manual[rootId] !== undefined;
  const groupSlice = slices.find((s) => s.id === group?.id);
  const groupScore = groupSlice?.score ?? 0;
  const groupTested = (groupSlice?.samples ?? 0) > 0;

  return (
    <div className="learn-ability" data-testid="ability">
      <LeakReport onPractice={onPractice ?? (() => undefined)} />
      <div className="learn-section-head">
        <div>
          <h2 className="learn-h2">{tr("My Skills", "我的能力")}</h2>
          <p className="learn-sub">
            {tr(
              "Six to eight skill groups, scored from your last 14 days of drills and table play with time decay. Pick a group to see its concepts and hint level.",
              "六到八个大类，分数来自最近 14 天的答题与实战，按时间衰减。点一类看它下面的概念和辅助档位。",
            )}
          </p>
        </div>
      </div>

      <div className="learn-ability-grid">
        <div className="learn-radar-card">
          <Radar slices={slices} selected={selected} onSelect={setSelected} />
          <p className="learn-radar-hint">
            {slices.every((s) => s.score < 1)
              ? tr("No evidence yet: do a few drills or play some hands at the practice table.", "还没有证据：去训练场做几题，或打几手自由桌。")
              : tr("Higher scores mean steadier play; hints step down automatically as you improve.", "分数越高，这类概念越稳；辅助档位会随之自动下降。")}
          </p>
        </div>

        <div className="learn-ability-detail" data-testid="ability-concepts">
          <div className="learn-ability-head">
            <div>
              <div className="learn-kicker">{tr("Group", "类别")}</div>
              <h3>{group ? (group.labelEn ? tr(group.labelEn, group.label) : group.label) : "—"}</h3>
            </div>
            <div className="learn-ability-score">
              <b>{groupTested ? Math.round(groupScore) : "—"}</b>
              <span>/ 100</span>
            </div>
          </div>

          <div className="learn-assist">
            <div className="learn-assist-head">
              <b>{tr("Hint level", "辅助档位")}</b>
              <span className="learn-muted">{manual ? tr("Manual override", "手动覆盖") : tr("Follows your skill (auto)", "跟随熟练度（自动）")}</span>
            </div>
            <div className="learn-assist-btns">
              <button
                type="button"
                data-testid="assist-auto"
                className={`learn-seg-btn${manual ? "" : " on"}`}
                aria-pressed={!manual}
                onClick={() => onSetAssist(rootId, null)}
              >
                {tr("Auto", "自动")}{manual ? "" : ` · ${TIER_NAME[tier]}`}
              </button>
              {TIERS.map((t) => (
                <button
                  key={t}
                  type="button"
                  data-testid={`assist-${t}`}
                  className={`learn-seg-btn${manual && tier === t ? " on" : ""}`}
                  aria-pressed={manual && tier === t}
                  onClick={() => onSetAssist(rootId, t)}
                >
                  {TIER_NAME[t]}
                </button>
              ))}
            </div>
            <p className="learn-muted learn-assist-note">
              {tr(
                `Auto level: skill ≥ ${MASTERY_CONFIG.assist.l1At} → L1, ≥ ${MASTERY_CONFIG.assist.l2At} → L2, otherwise L3; ${MASTERY_CONFIG.assist.hysteresis}-point hysteresis.`,
                `自动档位：熟练度 ≥ ${MASTERY_CONFIG.assist.l1At} → L1，≥ ${MASTERY_CONFIG.assist.l2At} → L2，否则 L3；带 ${MASTERY_CONFIG.assist.hysteresis} 分滞回。`,
              )}
            </p>
          </div>

          <ul className="learn-concept-list">
            {nodes.map((n) => {
              const score = masteryOf(state, n.id, ctx);
              const t = assistTier(state, n.id);
              const sub = conceptSubtree(CONCEPTS, n.id);
              const tested = state.mastery.events.some((e) => e.conceptIds.some((c) => sub.has(c)));
              return (
                <li key={n.id} className="learn-concept" data-testid={`concept-${n.id}`}>
                  <div className="learn-concept-line">
                    <span className="learn-concept-name">{conceptName(conceptLabel(n.id))}</span>
                    <span className="learn-concept-score">{tested ? Math.round(score) : tr("untested", "未测")}</span>
                    <span className="learn-concept-tier" title={tr("Current hint level", "当前辅助档位")}>
                      {t}
                    </span>
                  </div>
                  <div className="learn-concept-bar">
                    <i style={{ width: `${Math.max(1, Math.round(score))}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          {nodes.length === 0 ? <p className="learn-muted">{tr("No concepts in this group yet.", "这一类还没有概念节点。")}</p> : null}
        </div>
      </div>
    </div>
  );
}

function conceptName(name: string): ReactNode {
  const parts = name.split(/([A-Za-z][A-Za-z0-9]*)/g);
  return parts.map((part, index) => /^[A-Za-z]/.test(part)
    ? <span className="learn-latin-token" key={`${part}-${index}`}>{part}</span>
    : part);
}

function Radar({
  slices,
  selected,
  onSelect,
}: {
  slices: { id: string; label: string; score: number; samples: number }[];
  selected: string;
  onSelect: (id: string) => void;
}): ReactNode {
  const size = 360;
  const cx = 180;
  const cy = 168;
  const r = 116;
  const n = Math.max(3, slices.length);
  const angle = (i: number): number => -Math.PI / 2 + (i * Math.PI * 2) / n;
  const pt = (score: number, i: number): [number, number] => {
    const rad = (Math.max(0, Math.min(100, score)) / 100) * r;
    return [cx + Math.cos(angle(i)) * rad, cy + Math.sin(angle(i)) * rad];
  };
  const ring = (frac: number): string =>
    Array.from({ length: n }, (_, i) => {
      const [x, y] = pt(frac * 100, i);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
  const points = slices.map((s, i) => pt(s.score, i));
  const poly = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

  return (
    <svg
      className="learn-radar"
      viewBox="-40 0 440 340"
      role="img"
      aria-label={tr("Skill radar", "能力雷达图")}
      data-testid="ability-radar"
      shapeRendering="crispEdges"
    >
      <rect x="0" y="0" width={size} height="340" fill="transparent" />
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <polygon
          key={f}
          points={ring(f)}
          fill={f === 1 ? "rgba(198,166,107,0.06)" : "none"}
          stroke={f === 1 ? "#c6a66b" : "rgba(198,166,107,0.22)"}
          strokeWidth={1}
        />
      ))}
      {slices.map((s, i) => {
        const [x, y] = pt(100, i);
        return <line key={s.id} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(198,166,107,0.18)" strokeWidth="1" />;
      })}
      <polygon
        points={poly}
        fill="rgba(58,155,118,0.28)"
        stroke="#3a9b76"
        strokeWidth="2"
        strokeLinejoin="miter"
      />
      {slices.map((s, i) => {
        const [x, y] = pt(s.score, i);
        const [lx, ly] = pt(110, i);
        const anchor = lx > cx + 6 ? "start" : lx < cx - 6 ? "end" : "middle";
        const isOn = selected === s.id;
        return (
          <g
            key={s.id}
            className={`learn-radar-hit${isOn ? " on" : ""}`}
            data-testid={`ability-group-${s.id}`}
            role="button"
            tabIndex={0}
            aria-label={s.samples > 0 ? tr(`${s.label} ${Math.round(s.score)} points`, `${s.label} ${Math.round(s.score)} 分`) : tr(`${s.label} untested`, `${s.label} 未测`)}
            style={{ cursor: "pointer" }}
            onClick={() => onSelect(s.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(s.id);
            }}
          >
            <circle cx={x} cy={y} r={isOn ? 6 : 4} fill={isOn ? "#c6a66b" : "#3a9b76"} stroke="#0e1713" strokeWidth="1.5" />
            <text
              x={lx}
              y={ly}
              textAnchor={anchor}
              fontSize="12"
              fill={isOn ? "#c6a66b" : "#f2eddf"}
              fontWeight="normal"
            >
              {s.label}
            </text>
            <text x={lx} y={ly + 14} textAnchor={anchor} fontSize="12" fill="#a49e91">
              {s.samples > 0 ? Math.round(s.score) : tr("untested", "未测")}
            </text>
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r="2" fill="#c6a66b" />
    </svg>
  );
}
