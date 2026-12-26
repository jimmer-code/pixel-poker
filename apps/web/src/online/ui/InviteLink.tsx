import { useRef, useState } from "react";
import { copyText } from "./clipboard";
import { inviteLink } from "./format";
import { tr } from "../../i18n";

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
      {!compact && <div className="online-kicker">{tr("Invite link", "邀请链接")}</div>}
      <div className="online-invite-row">
        <input
          ref={inputRef}
          className="online-link-input"
          data-testid="online-invite-link"
          aria-label={tr("Invite link", "邀请链接")}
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
          {tr("Copy link", "复制链接")}
        </button>
      </div>
      {state === "ok" && (
        <div className="online-ok" data-testid="online-copy-ok">
          {tr("Copied — share it with friends to join.", "已复制，发给朋友打开就能加入")}
        </div>
      )}
      {state === "fail" && (
        <div className="online-hint" data-testid="online-copy-fail">
          {tr("Auto-copy is blocked; the link is selected so you can copy it manually.", "浏览器不允许自动复制，链接已选中，请手动复制。")}
        </div>
      )}
    </div>
  );
}
