// 行动后点评卡（PLAN 6.1B）：评级徽章 / 一句话原因 / 每 100 手多输多少 bb /
// 混合策略说明 / 「为什么？」按钮（原型占位）。
import { useState, type ReactNode } from "react";
import { Num } from "./How";
import { actionClass, actionName, actionText, chips, chipsSigned, freq, type Mode } from "../format";
import { findFreq, isMixedStrategy, ratingOf, type Rating } from "../data";
import type { AnyFixture, HeroFreq } from "../types";
import { specArithmetic, specFreq, specSolverEv } from "../specs";

const RATING_CLASS: Record<Rating, string> = {
  最佳: "r-best",
  可接受: "r-ok",
  失误: "r-warn",
  大错: "r-bad",
};

export function ReviewCard({
  fixture,
  chosen,
  onChoose,
  mode,
}: {
  fixture: AnyFixture;
  chosen: HeroFreq | null;
  onChoose: (f: HeroFreq | null) => void;
  mode: Mode;
}): ReactNode {
  const [why, setWhy] = useState(false);

  if (!chosen) {
    return (
      <section className="panel review" data-testid="review-card" data-empty="true">
        <div className="panel-head">
          <div className="ph-left">
            <b>行动后点评卡</b>
            <span className="tag">PLAN 6.1B</span>
          </div>
          <span className="ph-note">先做一个动作</span>
        </div>
        <div className="panel-body">
          <p className="muted">在牌桌上选一个动作，这里会给出评级、EV 损失和混合策略说明。也可以直接点下面的演示按钮：</p>
          <div className="demo-actions">
            {fixture.heroFreqs.map((f) => (
              <button key={`${f.kind}-${f.amount ?? ""}`} className={`btn btn-${actionClass(f.kind)}`} data-testid={`demo-${f.kind}`} onClick={() => onChoose(f)}>
                {actionText(f)}
              </button>
            ))}
          </div>
        </div>
      </section>
    );
  }

  const best = fixture.heroFreqs.reduce((a, b) => ((b.ev ?? b.freq) > (a.ev ?? a.freq) ? b : a), fixture.heroFreqs[0]!);
  const bestByFreq = fixture.heroFreqs.reduce((a, b) => (b.freq > a.freq ? b : a), fixture.heroFreqs[0]!);
  const mixed = isMixedStrategy(fixture.heroFreqs);
  const mixCount = fixture.heroFreqs.filter((f) => f.freq >= 0.05).length;
  const hasEv = chosen.ev !== null;
  const loss = hasEv ? Math.max(0, (best.ev ?? 0) - (chosen.ev ?? 0)) : 0;
  const pot = fixture.pot;
  const rating: Rating = hasEv ? ratingOf(loss, pot, chosen.freq, mixCount) : chosen.freq >= 0.05 ? "最佳" : "失误";
  const lossBb100 = hasEv ? (loss / fixture.bb) * 100 : null;

  const reason = (() => {
    if (fixture.kind === "B") {
      if (chosen.freq >= 0.05) return "Leakproof 表里这手牌就在防守范围里；频率和 GTO 一致。翻前表没有 EV，所以不换算 bb 损失。";
      return chosen.kind === "fold"
        ? "Leakproof 表里 A5s 是 100% 跟注，弃牌会直接丢掉这手牌的防守价值。翻前表没有 EV，不换算 bb。"
        : "Leakproof 表里 A5s 是 100% 跟注，3bet 不在这个节点的策略里。翻前表没有 EV，不换算 bb。";
    }
    if (rating === "最佳" && mixed) return "这是混合策略的一部分：GTO 在这里按配比随机化，长期 EV 和另一个动作几乎一样。";
    if (rating === "最佳") return "这就是 GTO 频率最高的动作。";
    if (fixture.kind === "A" && chosen.kind === "fold") return "弃牌把跟注的 +EV 直接扔掉：15 张 outs 让跟注明显赚钱。求解器认为这是本手最贵的错误。";
    if (fixture.kind === "C" && chosen.kind === "check") return "K 高在河牌几乎没有摊牌价值；过牌把诈唬的机会让给了对手。";
    return `这个动作平均每次少赢 ${chips(loss)} 筹码（${((loss / pot) * 100).toFixed(1)}% 底池）。`;
  })();

  return (
    <section className="panel review" data-testid="review-card">
      <div className="panel-head">
        <div className="ph-left">
          <b>行动后点评卡</b>
          <span className="tag">PLAN 6.1B</span>
        </div>
        <span className="ph-note">EV 损失是真实求解器数字</span>
      </div>
      <div className="panel-body">
        <div className="review-top">
          <span className={`badge ${RATING_CLASS[rating]}`} data-testid="rating-badge" data-rating={rating}>
            {rating}
          </span>
          <div className="review-pick">
            <b>
              你选了 <span className={`act-dot f-${actionClass(chosen.kind)}`} /> {actionText(chosen)}
            </b>
            <span>
              GTO 最常选：{actionText(bestByFreq)}（{mode === "pro" ? freq(bestByFreq.freq, "pro") : freq(bestByFreq.freq, "simple")}）
            </span>
          </div>
        </div>

        <p className="reason" data-testid="review-reason">{reason}</p>

        <div className="loss-line" data-testid="loss-line">
          {hasEv ? (
            loss <= 0.05 ? (
              <>和最佳动作几乎一样：每 100 手多输 <b>≈0 bb</b>。</>
            ) : rating === "最佳" ? (
              <>
                和最佳动作几乎一样（每 100 手差{" "}
                <b>{(lossBb100 ?? 0).toFixed(0)} bb</b>），属于混合策略的正常波动。
              </>
            ) : (
              <>
                相当于每 100 手多输{" "}
                <b>
                  <Num
                    spec={{
                      title: "每 100 手多输多少 bb",
                      formula: "EV 损失 ÷ 1bb × 100",
                      substitution: `${chips(loss)} ÷ ${fixture.bb} × 100 = ${(lossBb100 ?? 0).toFixed(0)} bb`,
                      result: `${(lossBb100 ?? 0).toFixed(0)} bb / 100 手`,
                      note: "把单次 EV 损失换算成长期、直观的代价。",
                      method: "求解器 EV（@pp/solver WASM），1 bb = 20 筹码。",
                    }}
                    testid="num-bb100"
                  >
                    {(lossBb100 ?? 0).toFixed(0)} bb
                  </Num>
                </b>
                。
              </>
            )
          ) : (
            <span className="muted">翻前表只有频率、没有 EV，所以不估算「每 100 手多输多少 bb」。</span>
          )}
        </div>

        {mixed ? (
          <div className="mixed-note" data-testid="review-mixed">
            <b>混合策略</b>
            <span>
              GTO 在这个局面按配比出招：
              {fixture.heroFreqs
                .filter((f) => f.freq >= 0.05)
                .map((f) => ` ${actionName(f.kind)} ${freq(f.freq, mode)}`)
                .join(" / ")}
              。不能永远选同一个动作，否则对手会针对你。
            </span>
          </div>
        ) : (
          <div className="mixed-note" data-testid="review-mixed">
            <b>不是混合</b>
            <span>{actionName(bestByFreq.kind)} 是这里的固定答案（频率 {freq(bestByFreq.freq, mode)}）。</span>
          </div>
        )}

        <div className="review-numbers">
          <div className="kv">
            <span>你的动作频率</span>
            <b>
              <Num spec={specFreq(actionName(chosen.kind), chosen.freq, "WASM solve() / Leakproof 表")}>{freq(chosen.freq, mode)}</Num>
            </b>
          </div>
          <div className="kv">
            <span>你的动作 EV</span>
            <b>
              {chosen.ev === null ? (
                "—"
              ) : (
                <Num spec={specSolverEv(actionName(chosen.kind), chosen.ev, fixture.kind === "B" ? { iterations: 0, exploitabilityPct: 0, tree: "翻前表", ranges: "Leakproof" } : fixture.solver)}>
                  {chipsSigned(chosen.ev)}
                </Num>
              )}
            </b>
          </div>
          <div className="kv">
            <span>最佳动作 EV</span>
            <b>
              {best.ev === null ? (
                "—"
              ) : (
                <Num spec={specSolverEv(actionName(best.kind), best.ev, fixture.kind === "B" ? { iterations: 0, exploitabilityPct: 0, tree: "翻前表", ranges: "Leakproof" } : fixture.solver)}>
                  {chipsSigned(best.ev)}
                </Num>
              )}
            </b>
          </div>
          <div className="kv">
            <span>EV 损失（占底池）</span>
            <b>
              <Num
                spec={specArithmetic(
                  "EV 损失占底池",
                  "EV 损失 ÷ 决策时底池",
                  `${chips(loss)} ÷ ${pot} = ${((loss / pot) * 100).toFixed(1)}%`,
                  `${((loss / pot) * 100).toFixed(1)}%`,
                )}
              >
                {hasEv ? `${((loss / pot) * 100).toFixed(1)}%` : "—"}
              </Num>
            </b>
          </div>
        </div>

        <div className="review-actions">
          <button className="btn" data-testid="why-button" onClick={() => setWhy((v) => !v)} aria-expanded={why}>
            为什么？{why ? " ▴" : " ▾"}
          </button>
          <div className="demo-actions">
            {fixture.heroFreqs
              .filter((f) => f !== chosen)
              .map((f) => (
                <button key={`${f.kind}-${f.amount ?? ""}`} className="btn btn-ghost" data-testid={`try-${f.kind}`} onClick={() => onChoose(f)}>
                  换成{actionText(f)}
                </button>
              ))}
          </div>
        </div>
        {why ? (
          <div className="llm-placeholder" data-testid="llm-placeholder">
            <b>LLM 讲解（原型占位）</b>
            <p>
              正式版本这里会调用教练模型，用你自己的话解释这手牌：为什么 {actionName(chosen.kind)} 是{rating}、对手范围里哪些牌会付钱、下一次遇到同样牌面怎么想。数字仍由引擎给出，LLM 只负责润色和回答追问。
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
