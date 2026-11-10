import { useRef, useState } from "react";
import { copyText } from "./clipboard";
import { inviteLink } from "./format";

interface Props {
  roomId: string;
  compact?: boolean;
}

/** 邀请链接 + 复制按钮；复制失败时把输入框全选，提示手动复制。 */
export function InviteLink({ roomId, compact = false }: Props) {
  const link = inviteLink(roomId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");

  const copy = async (): Promise<void> => {
    const ok = await copyText(link);
    setState(ok ? "ok" : "fail");
    if (!ok) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  return (
    <div className={`online-invite${compact ? " compact" : ""}`}>
      {!compact && <div className="online-kicker">邀请链接</div>}
      <div className="online-invite-row">
        <input
          ref={inputRef}
          className="online-link-input"
          data-testid="online-invite-link"
          aria-label="邀请链接"
          readOnly
          value={link}
          onClick={(event) => event.currentTarget.select()}
        />
        <button
          type="button"
          className="btn btn-primary online-copy"
          data-testid="online-copy-link"
          onClick={() => void copy()}
        >
          复制链接
        </button>
      </div>
      {state === "ok" && (
        <div className="online-ok" data-testid="online-copy-ok">
          已复制，发给朋友打开就能加入
        </div>
      )}
      {state === "fail" && (
        <div className="online-hint" data-testid="online-copy-fail">
          浏览器不允许自动复制，链接已选中，请手动复制。
        </div>
      )}
    </div>
  );
}
