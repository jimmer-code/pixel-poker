// PLAN 6.5.5：每个数字都能点开看「公式 + 代入当前局面的数」。
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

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
  /** 数据来源 */
  method?: string;
}

interface HowApi {
  open: (spec: HowSpec) => void;
}

const HowContext = createContext<HowApi>({ open: () => undefined });

export function useHow(): HowApi {
  return useContext(HowContext);
}

export function HowProvider({ children }: { children: ReactNode }): ReactNode {
  const [spec, setSpec] = useState<HowSpec | null>(null);
  const open = useCallback((s: HowSpec) => setSpec(s), []);
  const api = useMemo(() => ({ open }), [open]);
  return (
    <HowContext.Provider value={api}>
      {children}
      {spec ? (
        <div className="how-backdrop" data-testid="how-modal" role="dialog" aria-modal="true" aria-label={spec.title}>
          <div className="how-box">
            <div className="how-head">
              <b>怎么算出来的</b>
              <button className="how-x" data-testid="how-close" onClick={() => setSpec(null)} aria-label="关闭">
                ×
              </button>
            </div>
            <div className="how-body">
              <h3>{spec.title}</h3>
              {spec.formula ? (
                <div className="how-formula">
                  <span className="how-k">公式</span>
                  <code>{spec.formula}</code>
                </div>
              ) : null}
              {spec.substitution ? (
                <div className="how-sub">
                  <span className="how-k">代入</span>
                  <code>{spec.substitution}</code>
                </div>
              ) : null}
              {spec.result ? (
                <div className="how-result">
                  <span className="how-k">结果</span>
                  <b>{spec.result}</b>
                </div>
              ) : null}
              {spec.note ? <p className="how-note">{spec.note}</p> : null}
              {spec.method ? <p className="how-method">数据来源：{spec.method}</p> : null}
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
  className,
}: {
  children: ReactNode;
  spec: HowSpec;
  testid?: string;
  className?: string;
}): ReactNode {
  const { open } = useHow();
  return (
    <button
      type="button"
      className={`num ${className ?? ""}`}
      data-testid={testid}
      onClick={() => open(spec)}
      title="看怎么算出来的"
    >
      {children}
    </button>
  );
}

/** 术语：点开是一句话 + 比喻 + 精确定义（PLAN 6.5.3）。 */
export function Term({ children, spec }: { children: ReactNode; spec: HowSpec }): ReactNode {
  return (
    <Num className="term" spec={spec}>
      {children}
    </Num>
  );
}
