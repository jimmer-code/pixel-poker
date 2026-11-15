import { useState } from "react";
import type { Speed } from "../game/controller";
import { loadCoachAssist, loadCoachMode, saveCoachAssist, saveCoachMode, type AssistLevel, type CoachMode } from "../settings";

const OPTIONS: { value: Speed; label: string; hint: string }[] = [
  { value: "slow", label: "慢", hint: "思考久一点，看牌更从容" },
  { value: "normal", label: "正常", hint: "接近真人的节奏" },
  { value: "fast", label: "快", hint: "缩短思考时间" },
  { value: "max", label: "极速", hint: "不等思考，关闭发牌动画" },
];

interface Props {
  speed: Speed;
  onChange: (speed: Speed) => void;
  onClose: () => void;
}

export function SettingsDialog({ speed, onChange, onClose }: Props) {
  const [assist, setAssist] = useState<AssistLevel>(() => loadCoachAssist());
  const [coachMode, setCoachMode] = useState<CoachMode>(() => loadCoachMode() ?? "simple");

  const changeAssist = (next: AssistLevel): void => {
    setAssist(next);
    saveCoachAssist(next);
    window.dispatchEvent(new CustomEvent("pixel-poker:coach-assist", { detail: next }));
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
          <h2>设置</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <h4>动画速度</h4>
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
          。极速模式会跳过思考延迟与发牌/筹码动画。
        </p>
        <h4>教练默认显示</h4>
        <div className="seg-group" data-testid="coach-settings-mode">
          {(["simple", "pro"] as CoachMode[]).map((value) => (
            <button type="button" key={value} className={`seg-btn${coachMode === value ? " on" : ""}`} aria-pressed={coachMode === value} onClick={() => changeCoachMode(value)}>
              {value === "simple" ? "简明" : "专业"}
            </button>
          ))}
        </div>
        <h4>提示档位</h4>
        <div className="seg-group" data-testid="coach-settings-assist">
          {(["L1", "L2", "L3"] as AssistLevel[]).map((value) => (
            <button type="button" key={value} className={`seg-btn${assist === value ? " on" : ""}`} aria-pressed={assist === value} onClick={() => changeAssist(value)}>
              {value === "L1" ? "无" : value === "L2" ? "半" : "全"}
            </button>
          ))}
        </div>
        <p className="hint">和牌桌顶栏的「提示」是同一个开关：全 = 按钮上直接显示 GTO 频率；半 = 先估胜率再看答案；无 = 行动后才点评。</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
