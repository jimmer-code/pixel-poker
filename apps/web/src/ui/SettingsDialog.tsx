import { useState } from "react";
import type { Speed } from "../game/controller";
import { loadCoachAssist, loadCoachMode, saveCoachAssist, saveCoachMode, type AssistLevel, type CoachMode, loadCoachAssistAuto, saveCoachAssistAuto } from "../settings";
import { tr } from "../i18n";
import { IconClose } from "./Brand";

const OPTIONS: { value: Speed; label: string; hint: string }[] = [
  { value: "slow", label: tr("Slow", "慢"), hint: tr("Bots think longer; more time to read the board", "思考久一点，看牌更从容") },
  { value: "normal", label: tr("Normal", "正常"), hint: tr("Close to a live-table pace", "接近真人的节奏") },
  { value: "fast", label: tr("Fast", "快"), hint: tr("Shorter think time", "缩短思考时间") },
  { value: "max", label: tr("Instant", "极速"), hint: tr("No think time, no dealing animation", "不等思考，关闭发牌动画") },
];

interface Props {
  speed: Speed;
  onChange: (speed: Speed) => void;
  onClose: () => void;
}

export function SettingsDialog({ speed, onChange, onClose }: Props) {
  const [assist, setAssist] = useState<AssistLevel>(() => loadCoachAssist());
  const [auto, setAuto] = useState(loadCoachAssistAuto);
  const [coachMode, setCoachMode] = useState<CoachMode>(() => loadCoachMode() ?? "simple");

  const changeAssist = (next: AssistLevel): void => {
    setAssist(next);
    setAuto(false);
    saveCoachAssist(next);
    saveCoachAssistAuto(false);
    window.dispatchEvent(new CustomEvent("pixel-poker:coach-assist", { detail: next }));
  };

  const chooseAuto = (): void => {
    setAuto(true);
    saveCoachAssistAuto(true);
    window.dispatchEvent(new Event("pixel-poker:coach-assist-auto"));
  };

  const changeCoachMode = (next: CoachMode): void => {
    setCoachMode(next);
    saveCoachMode(next);
    window.dispatchEvent(new CustomEvent("pixel-poker:coach-mode", { detail: next }));
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="dialog settings-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="dialog-head">
          <h2>{tr("Settings", "设置")}</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label={tr("Close", "关闭")}>
            <IconClose size={18} />
          </button>
        </div>
        <h4>{tr("Animation speed", "动画速度")}</h4>
        <div className="seg-group" data-testid="speed-options">
          {OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              className={`seg-btn${speed === option.value ? " on" : ""}`}
              data-testid={`speed-${option.value}`}
              aria-pressed={speed === option.value}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="hint">
          {OPTIONS.find((option) => option.value === speed)?.hint ?? ""}
          {tr(". Instant skips think delays and card/chip animations.", "。极速模式会跳过思考延迟与发牌/筹码动画。")}
        </p>
        <h4>{tr("Default coach depth", "教练默认显示")}</h4>
        <div className="seg-group" data-testid="coach-settings-mode">
          {(["simple", "pro"] as CoachMode[]).map((value) => (
            <button type="button" key={value} className={`seg-btn${coachMode === value ? " on" : ""}`} aria-pressed={coachMode === value} onClick={() => changeCoachMode(value)}>
              {value === "simple" ? tr("Simple", "简明") : tr("Pro", "专业")}
            </button>
          ))}
        </div>
        <h4>{tr("Hint level", "提示档位")}</h4>
        <div className="seg-group" data-testid="coach-settings-assist">
          <button type="button" className={`seg-btn${auto ? " on" : ""}`} aria-pressed={auto} data-testid="settings-assist-auto" onClick={chooseAuto}>
            {tr("Auto", "自动")}
          </button>
          {(["L1", "L2", "L3"] as AssistLevel[]).map((value) => (
            <button type="button" key={value} className={`seg-btn${!auto && assist === value ? " on" : ""}`} aria-pressed={!auto && assist === value} onClick={() => changeAssist(value)}>
              {value === "L1" ? tr("Off", "无") : value === "L2" ? tr("Guess", "半") : tr("Full", "全")}
            </button>
          ))}
        </div>
        <p className="hint">{tr(
          "Same switch as Hints in the table bar. Auto = follows your skill level; Full = GTO frequencies on the buttons; Guess = estimate equity first, then reveal; Off = feedback only after you act.",
          "和牌桌顶栏的「提示」是同一个开关：自动 = 跟随熟练度；全 = 按钮上直接显示 GTO 频率；半 = 先估胜率再看答案；无 = 行动后才点评。",
        )}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {tr("Done", "完成")}
          </button>
        </div>
      </div>
    </div>
  );
}
