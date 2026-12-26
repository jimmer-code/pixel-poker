// 可点开的数字（PLAN 6.5.5）：每个教学数字都能看到「公式 + 代入当前局面的数」。
// 做法与 T-12 原型一致，样式按学习页重写，不依赖原型目录。
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { tr } from "../../i18n";

export interface HowSpec {
  title: string;
  /** 公式 */
  formula?: string;
  /** 代入当前局面的数 */
  substitution?: string;
  /** 结果 */
  result?: string;
  /** 一句解释 */
  note?: string;
  /** 数据来源（哪个包 / 哪张表） */
  method?: string;
}

interface HowApi {
  open: (spec: HowSpec) => void;
}

const HowContext = createContext<HowApi>({ open: () => undefined });

export function useHow(): HowApi {
  return useContext(HowContext);
}

export function HowProvider({ children }: { children: ReactNode }) {
  const [spec, setSpec] = useState<HowSpec | null>(null);
  const open = useCallback((s: HowSpec) => setSpec(s), []);
  const api = useMemo(() => ({ open }), [open]);
  return (
    <HowContext.Provider value={api}>
      {children}
      {spec ? (
        <div
          className="learn-modal-backdrop"
          role="presentation"
          onClick={() => setSpec(null)}
        >
          <div
            className="learn-modal"
            data-testid="how-modal"
            role="dialog"
            aria-modal="true"
            aria-label={spec.title}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="learn-modal-head">
              <b>{tr("How it's calculated", "怎么算出来的")}</b>
              <button
                type="button"
                className="learn-modal-x"
                data-testid="how-close"
                aria-label={tr("Close", "关闭")}
                onClick={() => setSpec(null)}
              >
                ×
              </button>
            </div>
            <div className="learn-modal-body">
              <h3>{spec.title}</h3>
              {spec.formula ? (
                <div className="learn-how-row">
                  <span className="learn-how-k">{tr("Formula", "公式")}</span>
                  <code>{spec.formula}</code>
                </div>
              ) : null}
              {spec.substitution ? (
                <div className="learn-how-row">
                  <span className="learn-how-k">{tr("Plug in", "代入")}</span>
                  <code>{spec.substitution}</code>
                </div>
              ) : null}
              {spec.result ? (
                <div className="learn-how-row learn-how-result">
                  <span className="learn-how-k">{tr("Result", "结果")}</span>
                  <b>{spec.result}</b>
                </div>
              ) : null}
              {spec.note ? <p className="learn-how-note">{spec.note}</p> : null}
              {spec.method ? <p className="learn-how-method">{tr("Source: ", "数据来源：")}{spec.method}</p> : null}
            </div>
          </div>
        </div>
      ) : null}
    </HowContext.Provider>
  );
}

/** 可点击的数字。渲染成行内按钮，点开算式弹窗。 */
export function Num({
  children,
  spec,
  testid,
}: {
  children: ReactNode;
  spec: HowSpec;
  testid?: string;
}): ReactNode {
  const { open } = useHow();
  return (
    <button
      type="button"
      className="learn-num"
      data-testid={testid}
      onClick={() => open(spec)}
      title={tr("See the math", "看怎么算出来的")}
    >
      {children}
    </button>
  );
}
