import { useState } from "react";
import type { LayoutMode } from "../../game/layout";
import { NAME_KEY, readStored, safeStorage, writeStored } from "../net/storage";

interface Props {
  roomId: string;
  layout: LayoutMode;
  hostMode: boolean;
  error: string | null;
  onJoin: (name: string) => void;
  onBack: () => void;
}

/** 打开邀请链接后的输入显示名页（有 sessionToken 时不会走到这里）。 */
export function JoinScreen({ roomId, layout, hostMode, error, onJoin, onBack }: Props) {
  const saved = readStored(safeStorage(), NAME_KEY) ?? "";
  const [name, setName] = useState(saved);
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    const value = name.trim();
    if (value.length === 0) {
      setLocalError("先填一个显示名");
      return;
    }
    if (value.length > 24) {
      setLocalError("显示名最多 24 个字");
      return;
    }
    setLocalError(null);
    writeStored(safeStorage(), NAME_KEY, value);
    onJoin(value);
  };

  return (
    <div className="online-screen" data-layout={layout} data-testid="online-join-screen">
      <div className="online-scroll">
        <div className="online-wrap narrow">
          <div className="online-card">
            <div className="online-kicker">联机房间</div>
            <h1 className="online-title online-title-sm">输入显示名</h1>
            <p className="online-sub">
              房间号 <b>{roomId}</b> · 6 人桌
              {hostMode ? " · 你将作为房主进入" : ""}
            </p>
            <form className="online-form" onSubmit={submit}>
              <label className="online-field online-span-2">
                <span>显示名（最多 24 字）</span>
                <input
                  data-testid="online-name"
                  autoFocus
                  maxLength={24}
                  value={name}
                  placeholder="你的名字"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className="online-actions online-span-2">
                <button type="submit" className="btn btn-primary" data-testid="online-join">
                  进入房间
                </button>
              </div>
            </form>
            {(localError ?? error) && (
              <div className="online-error" data-testid="online-join-error">
                {localError ?? error}
              </div>
            )}
            <div className="online-actions">
              <button type="button" className="btn btn-ghost" onClick={onBack}>
                ← 返回联机大厅
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
