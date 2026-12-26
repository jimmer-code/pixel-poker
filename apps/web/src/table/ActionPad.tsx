// 动作按钮（PLAN 10.1）：GTO 的答案直接长在按钮上——按钮按频率填色，最常选的标 ★，
// 下面一行写这个动作比最佳少赚多少。实战、快练、联机共用。
import { useEffect, useState, type ReactNode } from "react";
import { NEED_SEP, type Choice } from "./choices";
import { tr } from "../i18n";
import "./pad.css";

export interface Sizer {
  min: number;
  max: number;
  value: number;
  step: number;
  bigBlind: number;
  onChange: (value: number) => void;
  /** 底池（含本街所有人面前的注），用来算「≈ 底池百分比」和底池芯片。 */
  pot?: number;
  /** 本街当前最高注；hero 已投入的本街注 heroBet。没有人下注时 facing = 0。 */
  facing?: number;
  heroBet?: number;
}

/** 底池比例芯片（P1-4）：下注 = 比例 × 底池；面对下注时按「跟注后的底池」算加注到多少。 */
const POT_CHIPS: readonly { f: number; en: string; zh: string }[] = [
  { f: 0.5, en: "½ pot", zh: "½ 池" },
  { f: 2 / 3, en: "⅔ pot", zh: "⅔ 池" },
  { f: 1, en: "Pot", zh: "满池" },
  { f: 2, en: "2× pot", zh: "2 倍池" },
];

function potSizeTo(sizer: Sizer, f: number): number | null {
  if (sizer.pot === undefined) return null;
  const facing = sizer.facing ?? 0;
  const call = Math.max(0, facing - (sizer.heroBet ?? 0));
  const to = Math.round(facing + f * (sizer.pot + call));
  return Math.max(sizer.min, Math.min(sizer.max, to));
}

/** 当前滑块值约等于多少底池（下注额 ÷ 跟注后的底池）。 */
function potPctOf(sizer: Sizer): number | null {
  if (sizer.pot === undefined) return null;
  const facing = sizer.facing ?? 0;
  const call = Math.max(0, facing - (sizer.heroBet ?? 0));
  const base = sizer.pot + call;
  return base > 0 ? Math.round(((sizer.value - facing) / base) * 100) : null;
}

export interface ActionPadProps {
  choices: Choice[];
  onChoose: (choice: Choice) => void;
  /** 把频率画到按钮上（L3 行动前，或行动后揭晓）。 */
  reveal: boolean;
  /** 已选的按钮（行动后高亮）。 */
  pickedKey?: string | null;
  disabled?: boolean;
  /** 按键 F / C / R / A / 1–9。 */
  keyboard?: boolean;
  /** 全下要再点一次确认（手机防误触）。 */
  confirmAllIn?: boolean;
  /** 自定义尺度（实战用）；不传就不显示「自定义」。 */
  sizer?: Sizer | null;
  onCustom?: (to: number) => void;
  footer?: ReactNode;
  testId?: string;
  /** 求解超过 500ms 还没出频率：按钮上显示骨架闪烁，告诉玩家正在算。 */
  solving?: boolean;
}

const COLOR: Record<string, string> = {
  fold: "var(--a-fold)",
  check: "var(--a-call)",
  call: "var(--a-call)",
  bet: "var(--a-raise)",
  raise: "var(--a-raise)",
  allin: "var(--a-allin)",
};
const KEY_HINT: Record<string, string> = { fold: "F", check: "C", call: "C", bet: "R", raise: "R", allin: "A" };

function testIdOf(choice: Choice, all: Choice[]): string {
  if (choice.kind === "fold") return "btn-fold";
  if (choice.kind === "check" || choice.kind === "call") return "btn-call";
  if (choice.kind === "allin") return "btn-allin";
  const sized = all.filter((c) => c.kind === "bet" || c.kind === "raise");
  const i = sized.indexOf(choice);
  return i <= 0 ? "btn-raise" : `btn-raise-${i + 1}`;
}

export function ActionPad({ choices, onChoose, reveal, pickedKey = null, disabled = false, keyboard = true, confirmAllIn = false, sizer, onCustom, footer, testId = "action-pad", solving = false }: ActionPadProps) {
  const [armed, setArmed] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const top = reveal ? Math.max(0, ...choices.map((c) => c.freq ?? 0)) : 0;

  useEffect(() => {
    setArmed(null);
  }, [choices]);

  const choose = (choice: Choice): void => {
    if (disabled) return;
    if (confirmAllIn && choice.kind === "allin" && armed !== choice.key) {
      setArmed(choice.key);
      return;
    }
    setArmed(null);
    setCustom(false);
    onChoose(choice);
  };

  useEffect(() => {
    if (!keyboard || disabled) return;
    const handler = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      let found: Choice | undefined;
      if (key === "f") found = choices.find((c) => c.kind === "fold");
      else if (key === "c") found = choices.find((c) => c.kind === "check" || c.kind === "call");
      else if (key === "r") found = choices.find((c) => c.kind === "bet" || c.kind === "raise");
      else if (key === "a") found = choices.find((c) => c.kind === "allin");
      else if (/^[1-9]$/.test(key)) found = choices[Number(key) - 1];
      if (found) {
        event.preventDefault();
        choose(found);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  return (
    <div className={`ap${reveal ? " is-reveal" : ""}${solving && !reveal ? " is-solving" : ""}`} data-testid={testId} data-reveal={reveal}>
      {solving && !reveal ? <span className="ap-solving" data-testid="ap-solving" role="status">{tr("Solving…", "求解中…")}</span> : null}
      <div className="ap-row" style={{ ["--n" as string]: String(Math.max(1, choices.length)) }}>
        {choices.map((choice) => {
          const freq = choice.freq ?? 0;
          const isTop = reveal && choice.freq !== null && freq > 0 && freq === top;
          const isArmed = armed === choice.key;
          return (
            <button
              key={choice.key}
              type="button"
              className={`ap-btn${pickedKey === choice.key ? " is-picked" : ""}${isTop ? " is-top" : ""}${isArmed ? " is-armed" : ""}`}
              style={{ ["--c" as string]: COLOR[choice.kind] }}
              data-testid={testIdOf(choice, choices)}
              data-kind={choice.kind}
              data-freq={choice.freq ?? undefined}
              disabled={disabled}
              onClick={() => choose(choice)}
            >
              <span className="ap-fill" style={{ width: reveal && choice.freq !== null ? `${Math.round(freq * 100)}%` : "0%" }} />
              <span className="ap-label">{isArmed ? tr("Confirm all-in", "确认全下") : choice.label}</span>
              {reveal && choice.freq !== null ? <span className="ap-freq">{Math.round(freq * 100)}%</span> : solving ? <span className="ap-freq ap-skel" aria-hidden="true" /> : <span className="ap-key" aria-hidden="true">{KEY_HINT[choice.kind]}</span>}
              <span className="ap-detail">{detailParts(choice)}</span>
              {reveal && choice.freq !== null && choice.lossBb !== null ? (
                <span className={`ap-ev${choice.lossBb < 0.005 ? " is-best" : ""}`}>{choice.lossBb < 0.005 ? tr("Top EV", "EV 最高") : `${tr("−", "少赚 ")}${choice.lossBb < 0.1 ? choice.lossBb.toFixed(2) : choice.lossBb.toFixed(1)}bb`}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {(sizer && onCustom) || footer ? (
        <div className="ap-foot">
          {sizer && onCustom ? (
            custom ? (
              <div className="ap-sizer">
                {sizer.pot !== undefined ? (
                  <span className="ap-potchips" role="group" aria-label={tr("Pot-sized presets", "底池比例")}>
                    {POT_CHIPS.map((c) => {
                      const to = potSizeTo(sizer, c.f);
                      return to === null ? null : (
                        <button key={c.en} type="button" className={`ap-chip ap-mini${to === sizer.value ? " is-sel" : ""}`} data-testid={`bet-preset-${c.f.toFixed(2)}`} disabled={disabled} onClick={() => sizer.onChange(to)}>{tr(c.en, c.zh)}</button>
                      );
                    })}
                  </span>
                ) : null}
                <input
                  type="range"
                  aria-label={tr("Bet size", "下注金额")}
                  data-testid="bet-slider"
                  min={sizer.min}
                  max={sizer.max}
                  step={sizer.step}
                  value={sizer.value}
                  disabled={disabled}
                  onChange={(e) => sizer.onChange(Number(e.target.value))}
                />
                <button type="button" className="ap-chip is-on" data-testid="bet-custom-go" disabled={disabled} onClick={() => { setCustom(false); onCustom(sizer.value); }}>
                  {tr("to ", "到 ")}{(sizer.value / Math.max(1, sizer.bigBlind)).toFixed(1).replace(/\.0$/, "")}bb
                  {potPctOf(sizer) !== null ? <small className="ap-potpct" data-testid="bet-pot-pct">{tr(`≈ ${potPctOf(sizer)}% pot`, `≈ 底池 ${potPctOf(sizer)}%`)}</small> : null}
                </button>
                <button type="button" className="ap-chip" onClick={() => setCustom(false)}>{tr("Cancel", "取消")}</button>
              </div>
            ) : (
              <button type="button" className="ap-chip" data-testid="bet-custom" disabled={disabled} onClick={() => setCustom(true)}>{tr("Custom size", "自定义尺度")}</button>
            )
          ) : null}
          {footer}
        </div>
      ) : null}
    </div>
  );
}

/** 下注/跟注副标签的第二段（金额 / 需要的胜率）单独包一层，窄屏隐藏。跟注的副标签「金额 · 需 xx%」：胜率那段单独包一层，窄屏时隐藏，免得和频率挤在一起。 */
function detailParts(choice: Choice): ReactNode {
  if (!choice.detail) return " ";
  if ((choice.kind === "bet" || choice.kind === "raise") && choice.detail.includes(NEED_SEP)) {
    // 下注的「底池比例 · 金额」：窄屏只留比例，金额收起，免得被省略号截断。
    const [pct, amount] = choice.detail.split(NEED_SEP);
    return <>{pct}<span className="ap-need">{NEED_SEP}{amount}</span></>;
  }
  if (choice.kind !== "call" || !choice.detail.includes(NEED_SEP)) return choice.detail;
  const [amount, need] = choice.detail.split(NEED_SEP);
  return <>{amount}<span className="ap-need" title={tr("Equity needed to call (pot odds)", "跟注需要的胜率（底池赔率）")}>{NEED_SEP}{need}</span></>;
}
