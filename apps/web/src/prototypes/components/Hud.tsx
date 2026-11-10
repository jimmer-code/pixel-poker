// 实时 HUD（PLAN 6.1A / 6.5.1 第①②层）：
// 一句话 + 动作频率条 → 口诀 → 推理链（每步可展开）→ 账本（默认折叠）→ 反事实一行。
// L3/L2/L1 三档：L2 先让玩家估胜率，L1 什么都不显示。
import { useState, type ReactNode } from "react";
import { mdf } from "@pp/strategy";
import { Num, Term } from "./How";
import { CardRow } from "./Cards";
import {
  actionClass,
  actionName,
  actionText,
  chips,
  chipsSigned,
  freq,
  freqShort,
  freqTight,
  prob,
  type Assist,
  type Mode,
} from "../format";
import { findFreq, isMixedStrategy, type ScenarioKey } from "../data";
import type { AnyFixture, FixtureA, FixtureB, FixtureC, HeroFreq } from "../types";
import {
  specSolverEv,
  specArithmetic,
  specEquityVsRange,
  specEvCall,
  specFreq,
  specOutsCount,
  specOutsEquity,
  specPot,
  specPotOdds,
  specRuleOf24,
} from "../specs";

interface Step {
  id: string;
  body: ReactNode;
  detail?: ReactNode;
  ok?: boolean;
}

const ASSIST_LABEL: Record<Assist, string> = {
  L1: "L1 无辅助",
  L2: "L2 半辅助",
  L3: "L3 全辅助",
};

export function Hud({
  kind,
  fixture,
  mode,
  assist,
  onMode,
  onShowRange,
}: {
  kind: ScenarioKey;
  fixture: AnyFixture;
  mode: Mode;
  assist: Assist;
  onMode: (m: Mode) => void;
  onShowRange: () => void;
}): ReactNode {
  const [openSteps, setOpenSteps] = useState<Set<string>>(
    new Set(kind === "A" ? ["odds"] : kind === "B" ? ["table"] : ["bluff"]),
  );
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const toggleLedger = (): void => {
    const next = !ledgerOpen;
    setLedgerOpen(next);
    if (next) setOpenSteps((prev) => new Set(prev).add("ok"));
  };
  const [guess, setGuess] = useState("");
  const [revealed, setRevealed] = useState(false);

  const toggleStep = (id: string): void => {
    setOpenSteps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const heroFreqs = fixture.heroFreqs;
  const mixed = isMixedStrategy(heroFreqs);
  const best = heroFreqs.reduce((a, b) => ((b.freq ?? 0) > (a.freq ?? 0) ? b : a), heroFreqs[0]!);
  const actualEquity =
    kind === "A" ? (fixture as FixtureA).equityOuts : kind === "B" ? (fixture as FixtureB).heroEquity : (fixture as FixtureC).equityVsRange;

  const verdict =
    kind === "A"
      ? { main: "跟注为主，偶尔加注，别弃牌。", why: "15 张 outs 让你的胜算略高于需要的胜算。" }
      : kind === "B"
        ? { main: "100% 跟注。", why: "A5s 在 Leakproof 的 BB 防守范围里是纯跟注。" }
        : { main: "100% 下注：75.9% 小注 + 24.1% 全下。", why: "K 高很少赢摊牌，但阻断了一些强牌，适合诈唬。" };

  const guessResult = (): ReactNode => {
    const g = Number(guess);
    if (!guess.trim() || Number.isNaN(g) || g < 0 || g > 100) {
      return <span className="guess-hint">输入 0–100 之间的百分数</span>;
    }
    const diff = (g / 100 - actualEquity) * 100;
    return (
      <div className="guess-result" data-testid="guess-result">
        你估 {g.toFixed(0)}%，实际 <b>{prob(actualEquity, "pro")}</b>，差 {diff >= 0 ? "+" : ""}
        {diff.toFixed(1)} 个百分点。
      </div>
    );
  };

  return (
    <section className="panel hud" data-testid="hud" data-kind={kind}>
      <div className="panel-head">
        <div className="ph-left">
          <b>实时 HUD</b>
          <span className="tag">{ASSIST_LABEL[assist]}</span>
        </div>
        <span className="ph-note">PLAN 6.5.1 · 第①②层</span>
      </div>

      <div className="panel-body hud-body">
        {assist === "L1" ? (
          <div className="l1-box" data-testid="l1-placeholder">
            <b>L1 无辅助</b>
            <p>不显示任何数字。先按自己的判断行动，行动后看点评卡。</p>
            <div className="l1-demo">
              <CardRow cards={fixture.hero} size="sm" />
              <span>
                底池 {chips(fixture.pot)} · {kind === "A" ? `对手下注 ${chips((fixture as FixtureA).bet)}` : kind === "B" ? "BTN 开池 50" : "BB 过牌"}
              </span>
            </div>
            <p className="muted">提示：切到 L2 可以先估胜率，切到 L3 看完整推理链。</p>
          </div>
        ) : (
          <>
            <div className="verdict" data-testid="verdict">
              <em>{verdict.main}</em>
              <span className="verdict-why">{verdict.why}</span>
            </div>

            {assist === "L2" ? (
              <div className="l2-box" data-testid="l2-panel">
                <div className="l2-row">
                  <span className="l2-k">L2 只看这两个数</span>
                  {kind === "A" ? (
                    <span>
                      你有{" "}
                      <Num
                        spec={specOutsCount(
                          (fixture as FixtureA).outs,
                          (fixture as FixtureA).outGroups[0]?.cards.length ?? 9,
                          (fixture as FixtureA).outGroups[1]?.cards.length ?? 6,
                          (fixture as FixtureA).dirtyOuts,
                        )}
                      >
                        {(fixture as FixtureA).outs} 张 outs
                      </Num>{" "}
                      · 底池赔率{" "}
                      <Num spec={specPotOdds(fixture.pot, (fixture as FixtureA).bet)}>
                        {prob((fixture as FixtureA).potOdds, mode)}
                      </Num>
                    </span>
                  ) : (
                    <span>
                      底池 {chips(fixture.pot)} ·{" "}
                      {kind === "B" ? `你要跟 30（${prob(30 / 140, mode)} 底池赔率）` : "过牌到你了"}
                    </span>
                  )}
                </div>
                <div className="guess-row">
                  <label htmlFor="equity-guess">先估一下你的胜率：</label>
                  <input
                    id="equity-guess"
                    data-testid="equity-guess"
                    inputMode="decimal"
                    value={guess}
                    onChange={(e) => setGuess(e.target.value)}
                    placeholder="例如 30"
                  />
                  <span>%</span>
                  <button className="btn" data-testid="reveal-equity" onClick={() => setRevealed(true)}>
                    揭晓
                  </button>
                </div>
                {revealed ? guessResult() : <div className="guess-hint">揭晓前不显示胜率、动作频率和 EV。</div>}
              </div>
            ) : (
              <>
                <div className="freq-wrap">
                  <div className="freq" data-testid="freq-bar">
                    {heroFreqs
                      .filter((f) => f.freq > 0.0005)
                      .map((f) => (
                        <div
                          key={`${f.kind}-${f.amount ?? ""}`}
                          className={`fseg f-${actionClass(f.kind)}`}
                          style={{ width: `${f.freq * 100}%` }}
                          data-testid={`freq-seg-${f.kind}`}
                        >
                          {f.freq >= 0.16 ? <span>{freqShort(f.freq, mode)}</span> : null}
                        </div>
                      ))}
                  </div>
                  {mode === "simple" ? (
                    <div className="freq-legend" data-testid="freq-legend">
                      <span>
                        {heroFreqs
                          .filter((f) => f.freq > 0.0005)
                          .map((f, i) => (i === 0 ? `${freq(f.freq, mode)}${actionName(f.kind)}` : `${Math.round(f.freq * 100)} 次${actionName(f.kind)}`))
                          .join("、")}
                      </span>
                      {mixed ? <span className="mixed-tag">混合策略</span> : null}
                    </div>
                  ) : (
                    <div className="ev-list" data-testid="ev-list">
                      {heroFreqs.map((f) => {
                        const maxAbs = Math.max(1, ...heroFreqs.map((x) => Math.abs(x.ev ?? 0)));
                        return (
                          <div className="ev-row" key={`${f.kind}-${f.amount ?? ""}`}>
                            <span className="ev-name">{actionText(f)}</span>
                            <span className="ev-bar">
                              <i
                                className={`f-${actionClass(f.kind)}`}
                                style={{ width: `${Math.max(0, ((f.ev ?? 0) / maxAbs) * 100)}%` }}
                              />
                            </span>
                            <span className="ev-v">
                              {f.ev === null || fixture.kind === "B" ? "—" : (
                                <Num
                                  spec={specSolverEv(actionText(f), f.ev, fixture.solver)}
                                  testid={`ev-num-${f.kind}`}
                                >
                                  {chipsSigned(f.ev)}
                                </Num>
                              )}
                            </span>
                            <span className="ev-f">{freqTight(f.freq, mode)}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="mixed-note" data-testid="mixed-note">
                  {mixed ? (
                    <>
                      <b>混合策略</b>
                      <span>
                        GTO 在这一个局面按配比出招，不是固定答案；对手才猜不透你手里是什么。频率 &gt;5% 的动作都算「最佳」。
                      </span>
                    </>
                  ) : (
                    <>
                      <b>不是混合</b>
                      <span>{best.kind === "fold" ? "大多数时候弃牌。" : `这手牌在表里几乎只有「${actionName(best.kind)}」。`}</span>
                    </>
                  )}
                </div>
              </>
            )}

            <div className="koujue" data-testid="koujue">
              <span className="k">口诀</span>
              <span>
                {kind === "A"
                  ? "我的胜算 > 需要的胜算 → 可以跟"
                  : kind === "B"
                    ? "面对开池先查表：在防守范围里就跟"
                    : "没有摊牌价值 + 对手范围弱 → 可以诈唬"}
              </span>
              <button
                className="book"
                data-testid="koujue-book"
                onClick={() =>
                  onShowRange()
                }
              >
                范围
              </button>
            </div>

            <Explanation
              kind={kind}
              fixture={fixture}
              mode={mode}
              assist={assist}
              revealed={revealed}
              openSteps={openSteps}
              toggleStep={toggleStep}
              ledgerOpen={ledgerOpen}
              toggleLedger={toggleLedger}
            />

            <div className="hud-foot">
              {mode === "simple" ? (
                <button className="btn btn-ghost" data-testid="to-pro" onClick={() => onMode("pro")}>
                  专业视图：精确频率 + 每个动作 EV →
                </button>
              ) : (
                <button className="btn btn-ghost" data-testid="to-heatmap" onClick={onShowRange}>
                  13×13 范围热力图 →
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Explanation({
  kind,
  fixture,
  mode,
  assist,
  revealed,
  openSteps,
  toggleStep,
  ledgerOpen,
  toggleLedger,
}: {
  kind: ScenarioKey;
  fixture: AnyFixture;
  mode: Mode;
  assist: Assist;
  revealed: boolean;
  openSteps: Set<string>;
  toggleStep: (id: string) => void;
  ledgerOpen: boolean;
  toggleLedger: () => void;
}): ReactNode {
  const steps: Step[] =
    kind === "A" ? stepsA(fixture as FixtureA, mode, assist, revealed, ledgerOpen, toggleLedger) : kind === "B" ? stepsB(fixture as FixtureB, mode) : stepsC(fixture as FixtureC, mode);

  return (
    <div className="chain-wrap">
      <div className="chain" data-testid="chain">
        {steps.map((s, i) => {
          const open = openSteps.has(s.id);
          return (
            <div className={`step ${s.ok ? "ok" : ""} ${open ? "open" : ""}`} key={s.id} data-testid={`chain-step-${i}`}>
              <div className="step-line">
                <span className="step-i">{i + 1}</span>
                <div className="step-body">{s.body}</div>
                {s.detail ? (
                  <button
                    className="expand-link"
                    data-testid={`chain-toggle-${s.id}`}
                    onClick={() => toggleStep(s.id)}
                    aria-expanded={open}
                  >
                    {open ? "收起 ▴" : "展开 ▾"}
                  </button>
                ) : null}
              </div>
              {s.detail && open ? <div className="step-detail">{s.detail}</div> : null}
            </div>
          );
        })}
      </div>
      <div className="counterfactual" data-testid="counterfactual">
        {kind === "A" ? (
          <>
            <b>换个条件：</b>如果没有同花听牌（只剩{" "}
            <Num spec={specArithmetic("只剩 8 张 outs", "8 ÷ 46", "8 ÷ 46 = 17.4%", "17.4% < 30%")}>8 张 outs</Num>
            ），10 次赢不到 2 次 → <span className="flip">该弃牌</span>。
          </>
        ) : kind === "B" ? (
          <>
            <b>换个条件：</b>同样是 A 带 5，不同花的{" "}
            <Num spec={specFreq("A5o 在表里的 3bet 频率", 1, "Leakproof vs-rfi BB vs BTN：A5o 100% 3bet")}>A5o</Num>{" "}
            在表里是 100% 3bet，不是跟注 —— 同花潜力决定了它是跟注还是 3bet。
          </>
        ) : (
          <>
            <b>换个条件：</b>如果 BB 从不弃牌，按 15.4% 胜率算，下注 375 的 EV = 0.154 × 875 − 0.846 × 375 ={" "}
            <span className="flip">−182.5</span>，诈唬就亏了。
          </>
        )}
      </div>
    </div>
  );
}

function EvNum({
  label,
  ev,
  fixture,
  mode,
}: {
  label: string;
  ev: number;
  fixture: AnyFixture;
  mode: Mode;
}): ReactNode {
  if (fixture.kind === "B") return <span>{chipsSigned(ev)}</span>;
  return (
    <Num spec={specSolverEv(label, ev, fixture.solver)} testid={`solver-ev-${label}`}>
      {mode === "pro" ? chipsSigned(ev) : `${chipsSigned(ev)} 筹码`}
    </Num>
  );
}

function FreqNum({
  kind,
  f,
  source,
  mode,
}: {
  kind: ScenarioKey;
  f: HeroFreq;
  source: string;
  mode: Mode;
}): ReactNode {
  return (
    <Num spec={specFreq(`${actionName(f.kind)}`, f.freq, source)} testid={`hero-freq-${f.kind}`}>
      {prob(f.freq, mode)}
    </Num>
  );
}

function Slots({ equity, needed, label }: { equity: number; needed: number; label?: string }): ReactNode {
  const full = Math.floor(equity * 10);
  const part = equity * 10 - full;
  return (
    <div className="slots" aria-label={label ?? "10 次里赢几次"}>
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} className={`slot ${i < full ? "full" : i === full && part > 0.08 ? "part" : ""}`} />
      ))}
      <span className="be" style={{ left: `${needed * 100}%` }}>
        <span>保本线</span>
      </span>
    </div>
  );
}

function stepsA(
  a: FixtureA,
  mode: Mode,
  assist: Assist,
  revealed: boolean,
  ledgerOpen: boolean,
  toggleLedger: () => void,
): Step[] {
  const potNum = <Num spec={specPot(a.pot, "翻前 110 + 翻牌 45 + 45 = 200")}>{chips(a.pot)}</Num>;
  const betNum = <Num spec={specArithmetic("对手下注 150", "底池 200 × 75%", "200 × 0.75 = 150", "150")}>{chips(a.bet)}</Num>;
  const callNum = <Num spec={specArithmetic("跟注 150", "对手下注 150，你跟满", "150", "150")}>{chips(a.bet)}</Num>;
  const potWonNum = <Num spec={specArithmetic("跟注后底池 500", "p + 2b", "200 + 150 + 150 = 500", "500")}>{chips(a.pot + 2 * a.bet)}</Num>;
  const oddsNum = (
    <Num spec={specPotOdds(a.pot, a.bet)} testid="num-pot-odds">
      {prob(a.potOdds, mode)}
    </Num>
  );
  const outsNum = (
    <Num spec={specOutsCount(a.outs, a.outGroups[0]?.cards.length ?? 9, a.outGroups[1]?.cards.length ?? 6, a.dirtyOuts)} testid="num-outs">
      {a.outs} 张牌
    </Num>
  );
  const equityNum = (
    <Num spec={specOutsEquity(a.outs, a.unseen)} testid="num-equity">
      {prob(a.equityOuts, mode)}
    </Num>
  );
  const ruleNum = (
    <Num spec={specRuleOf24(a.outs)} testid="num-rule24">
      {mode === "pro" ? `${(a.ruleOf24 * 100).toFixed(0)}%` : "30%"}
    </Num>
  );

  const steps: Step[] = [
    {
      id: "pot",
      body: (
        <>
          对手往 {potNum} 的底池里下注 {betNum}。
        </>
      ),
    },
    {
      id: "call",
      body: (
        <>
          你跟注 {callNum}，赢了能拿走 {potWonNum} 的底池。
        </>
      ),
      detail: (
        <p className="detail-p">
          500 = 原来的 200 + 对手的 150 + 你的 150。相当于出 1 份钱，争 3.3 份。
        </p>
      ),
    },
    {
      id: "odds",
      body:
        mode === "pro" ? (
          <>
            所以需要的胜率是 {oddsNum}；10 次里赢 3 次就不亏。
          </>
        ) : (
          <>
            所以 {oddsNum} 就不亏。
          </>
        ),
      detail: (
        <div className="detail-stack">
          <Slots equity={a.potOdds} needed={a.potOdds} label="保本线" />
          <p className="detail-p">
            这条线叫 <Term spec={{ title: "底池赔率", formula: "b ÷ (p + 2b)", substitution: "150 ÷ 500 = 30%", note: "出 150 去争 500，10 次赢 3 次就不亏。", method: "@pp/strategy potOdds()" }}>底池赔率</Term>。
          </p>
          {mode === "pro" ? <code className="exact">需要的胜算 = 150 ÷ (200 + 150 + 150) = 30.0%</code> : null}
        </div>
      ),
    },
    {
      id: "outs",
      body: (
        <>
          你有 {outsNum} 能成牌：方块 9 张 → 同花，J、7 共 6 张 → 顺子。
        </>
      ),
      detail: (
        <div className="detail-stack">
          <div className="outgroups">
            {a.outGroups.map((g) => (
              <div className="outgroup" key={g.key}>
                <span className="outgroup-l">{g.label}</span>
                <span className="outgroup-cards">
                  {g.cards.map((c) => (
                    <span key={c} className={g.dirty.includes(c) ? "outcard dirty" : "outcard"}>
                      {c[0]}
                      {c[1] === "d" ? "♦" : c[1] === "h" ? "♥" : c[1] === "c" ? "♣" : "♠"}
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <p className="detail-p">
            变淡的 <b>Q♦、6♦</b> 会让牌面成对，也可能帮对手成葫芦 —— 这叫脏 outs。
          </p>
          <p className="detail-p">
            这里算的是<b>成牌率</b>（来一张就成同花或顺子），不等于摊牌必胜；对手也可能成更大的牌。
          </p>
          {mode === "pro" ? <OutsBoard known={a.outsGrid.known} out={a.outsGrid.out} dirty={a.outsGrid.dirty} /> : null}
          <div className="slots-row">
            <Slots equity={a.equityOuts} needed={a.potOdds} />
            <span className="slots-label">
              河牌 {equityNum}；速算 {ruleNum}
              {mode === "pro" ? `（低估 ${(a.ruleOf24Diff * 100).toFixed(1)} 个百分点）` : null}
            </span>
          </div>
          {mode === "pro" ? (
            <code className="exact">
              {a.outs} ÷ {a.unseen} = {(a.equityOuts * 100).toFixed(1)}% 成牌率；对 BB 下注范围精确胜率 {(a.equityVsBetRange * 100).toFixed(1)}%（@pp/evaluator）
            </code>
          ) : null}
        </div>
      ),
    },
    {
      id: "ok",
      body: (
        <>
          {mode === "pro" ? `${((a.equityOuts * 10)).toFixed(1)} 次 > ${(a.potOdds * 10).toFixed(1)} 次` : "3.3 次 > 3 次"}，跟注不亏。{" "}
          <button
            className="expand-link"
            data-testid="ledger-toggle"
            onClick={toggleLedger}
            aria-expanded={ledgerOpen}
          >
            {ledgerOpen ? "收起账本 ▴" : "看账本 ▾"}
          </button>
        </>
      ),
      ok: true,
      detail:
        ledgerOpen ? (
          <div className="ledger" data-testid="ledger">
            <div className="ledger-h">假设同样的局面，你跟注 10 次：</div>
            <div className="ledger-row">
              <span>
                赢 <Num spec={specArithmetic("10 次赢 3.26 次", "10 × 32.6%", "10 × 0.326 = 3.26", "3.26 次")}>{a.ledger.wins.toFixed(2)}</Num> 次 × 每次赢{" "}
                <Num spec={specArithmetic("赢的时候拿 350", "对手的 150 + 原来的 200", "150 + 200 = 350", "350")}>{chips(a.ledger.winAmount)}</Num>
              </span>
              <span className="plus">+{chips(a.ledger.plus)}</span>
            </div>
            <div className="ledger-row">
              <span>
                输 <Num spec={specArithmetic("10 次输 6.74 次", "10 − 3.26", "10 − 3.26 = 6.74", "6.74 次")}>{a.ledger.losses.toFixed(2)}</Num> 次 × 每次输{" "}
                <Num spec={specArithmetic("输的时候输 150", "只输自己跟注的 150", "150", "150")}>{chips(a.ledger.loseAmount)}</Num>
              </span>
              <span className="minus">−{chips(a.ledger.minus)}</span>
            </div>
            <div className="ledger-row total">
              <span>10 次合计，平均每次</span>
              <span className="plus">
                +{chips(a.ledger.net)} ·{" "}
                <Num spec={specEvCall(a.equityOuts, a.pot + a.bet, a.bet)} testid="num-ev-call">
                  {chipsSigned(a.ledger.perHand)}
                </Num>
              </span>
            </div>
            <div className="ledger-f">
              “平均每次能赚多少”就叫 <Term spec={{ title: "EV（期望值）", formula: "EV = Σ 概率 × 收益", substitution: "0.326 × 350 − 0.674 × 150 = +13.0", note: "弃牌的 EV 是 0；EV 为正的动作比弃牌好。", method: "@pp/strategy evCall()" }}>EV（期望值）</Term>。弃牌 EV = 0，所以跟注比弃牌好。
            </div>
          </div>
        ) : null,
    },
    {
      id: "raise",
      body: (
        <>
          加注还多一种赢法：对手可能直接弃牌。求解器给加注 {mode === "pro" ? `${((findFreq(a.heroFreqs, "raise")?.freq ?? 0) * 100).toFixed(1)}%` : freq(findFreq(a.heroFreqs, "raise")?.freq ?? 0, mode)}。
        </>
      ),
      detail: (
        <div className="detail-stack">
          <div className="kv">
            <span>跟注 EV</span>
            <b>
              <EvNum label="跟注" ev={findFreq(a.heroFreqs, "call")?.ev ?? 0} fixture={a} mode={mode} />
            </b>
          </div>
          <div className="kv">
            <span>加注到 450 EV</span>
            <b>
              <EvNum label="加注" ev={findFreq(a.heroFreqs, "raise")?.ev ?? 0} fixture={a} mode={mode} />
            </b>
          </div>
          <p className="detail-p">
            账本只算河牌这一张（+13）；求解器把河牌还能下注赢的钱也算进去，所以 EV 大得多。原型求解用的范围没有按翻牌行动收窄，EV 会偏大。
          </p>
          {mode === "pro" && assist !== "L2" ? (
            <code className="exact">
              equity vs 对手下注范围 {(a.equityVsBetRange * 100).toFixed(1)}%；equity vs 对手整段范围 {(a.equityVsRange * 100).toFixed(1)}%（@pp/evaluator 精确枚举）
            </code>
          ) : null}
        </div>
      ),
    },
  ];

  if (assist === "L2" && !revealed) {
    return steps.filter((s) => ["pot", "call", "odds"].includes(s.id));
  }
  return steps;
}

function stepsB(b: FixtureB, mode: Mode): Step[] {
  const btnA5s = b.heroFreqs.find((f) => f.kind === "call")!;
  return [
    {
      id: "pre",
      body: (
        <>
          BTN 开池到 <Num spec={specArithmetic("BTN 开池 50", "2.5bb × 20", "2.5 × 20 = 50", "50")}>{chips(b.openSize)}</Num>；底池{" "}
          <Num spec={specPot(b.pot, "BTN 50 + BB 20 + SB 10 = 110")}>{chips(b.pot)}</Num>，你跟注 30。
        </>
      ),
    },
    {
      id: "table",
      body: (
        <>
          查 Leakproof 表：A5s 在 BB 的防守范围里是{" "}
          <FreqNum kind="B" f={btnA5s} source="Leakproof Preflop Ranges v1.0.0 · vs-rfi BB vs BTN" mode={mode} /> 跟注。
        </>
      ),
      detail: (
        <div className="detail-stack">
          <p className="detail-p">
            翻前表按起手牌类别给出混合频率。A5s 这一类只有「跟注」一个动作，所以是纯跟注，不是随机混合。
          </p>
          <div className="kv">
            <span>整张表的组合加权</span>
            <b>
              弃 {prob(b.rangeMix.fold, mode)} · 跟 {prob(b.rangeMix.call, mode)} · 3bet {prob(b.rangeMix.raise, mode)}
            </b>
          </div>
          {mode === "pro" ? (
            <p className="detail-p">按类别数平均会得到 38/49/13；按组合数加权才是上面的数（对子 6 组、同花 4 组、不同花 12 组）。</p>
          ) : null}
        </div>
      ),
    },
    {
      id: "compare",
      body: (
        <>
          整张表（100 次里）：约 {Math.round(b.rangeMix.fold * 100)} 次弃牌、{Math.round(b.rangeMix.call * 100)} 次跟注、{Math.round(b.rangeMix.raise * 100)} 次 3bet
          {mode === "pro" ? `（${(b.rangeMix.fold * 100).toFixed(1)}% / ${(b.rangeMix.call * 100).toFixed(1)}% / ${(b.rangeMix.raise * 100).toFixed(1)}%）` : ""}。
        </>
      ),
      detail: (
        <p className="detail-p">
          3bet 尺度在 Leakproof 表里是 {b.threeBetBb}bb（{chips(b.threeBetSize)}），用于 A5s 这类有阻断的牌做混合。这张表没有 EV，只有频率。
        </p>
      ),
    },
    {
      id: "equity",
      body: (
        <>
          A5s 有 A 的阻断和同花潜力；对 BTN 开池范围约{" "}
          <Num
            spec={specEquityVsRange(b.heroEquity, "A5s 对 BTN 开池范围的胜率", "equityVsRanges（5 万次抽样，固定种子）")}
            testid="num-hero-equity"
          >
            {prob(b.heroEquity, mode)}
          </Num>{" "}
          胜率。
        </>
      ),
    },
  ];
}

function stepsC(c: FixtureC, mode: Mode): Step[] {
  const check = findFreq(c.heroFreqs, "check")!;
  const bet = findFreq(c.heroFreqs, "bet")!;
  const allin = findFreq(c.heroFreqs, "allin")!;
  const mdfValue = mdf(c.pot, bet.amount ?? 375);
  return [
    {
      id: "pot",
      body: (
        <>
          河牌底池 <Num spec={specPot(c.pot, "转牌底池 200 + 对手 150 + 你跟注 150 = 500")}>{chips(c.pot)}</Num>，BB 过牌。
        </>
      ),
    },
    {
      id: "equity",
      body: (
        <>
          你的 K 高对 BB 的过牌范围只有{" "}
          <Num spec={specEquityVsRange(c.equityVsRange, "K 高对 BB 过牌范围的胜率", "equityVsRanges 对 BB 过牌范围精确枚举")} testid="num-river-equity">
            {prob(c.equityVsRange, mode)}
          </Num>{" "}
          胜率；过牌 EV <EvNum label="过牌" ev={check.ev ?? 0} fixture={c} mode={mode} />。
        </>
      ),
      detail: (
        <p className="detail-p">
          有摊牌价值不代表要过牌：对手的过牌范围里有大量空气和中等牌，下注能把它们赶走，而 K 高很少能赢摊牌。
        </p>
      ),
    },
    {
      id: "bluff",
      body: (
        <>
          下注 {bet.amount ? chips(bet.amount) : "375"} 的 EV <EvNum label="下注" ev={bet.ev ?? 0} fixture={c} mode={mode} />；全下{" "}
          {allin.amount ? chips(allin.amount) : ""} 的 EV <EvNum label="全下" ev={allin.ev ?? 0} fixture={c} mode={mode} /> →{" "}
          {mode === "pro" ? `${((bet.freq + allin.freq) * 100).toFixed(1)}%` : "100 次里约 100 次"} 下注。
        </>
      ),
      detail: (
        <div className="detail-stack">
          <div className="kv">
            <span>小注 {bet.amount ? chips(bet.amount) : ""}</span>
            <b>{prob(bet.freq, mode)}</b>
          </div>
          <div className="kv">
            <span>全下 {allin.amount ? chips(allin.amount) : ""}</span>
            <b>{prob(allin.freq, mode)}</b>
          </div>
          <div className="kv">
            <span>MDF（BB 至少防守）</span>
            <b>
              <Num spec={{ title: "MDF（最小防守频率）", formula: "MDF = p ÷ (p + b)", substitution: `500 ÷ (500 + ${bet.amount ?? 375}) = ${(mdfValue * 100).toFixed(1)}%`, note: "BB 防守低于这个数，你随便诈唬都赚。", method: "@pp/strategy mdf()" }}>
                {(mdfValue * 100).toFixed(1)}%
              </Num>
            </b>
          </div>
        </div>
      ),
    },
    {
      id: "mixed",
      body: <>K 高没有摊牌价值，但小注和全下都出现：混合是为了让对手猜不透你手里是什么。</>,
      detail: (
        <p className="detail-p">
          这是混合策略：两个动作的 EV 非常接近（118.1 vs 115.2），求解器按配比随机化。玩家选其中任何一个都算「最佳」。
        </p>
      ),
    },
  ];
}

function OutsBoard({ known, out, dirty }: { known: readonly string[]; out: readonly string[]; dirty: readonly string[] }): ReactNode {
  const ranks = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];
  const suits: { key: string; sym: string }[] = [
    { key: "s", sym: "♠" },
    { key: "h", sym: "♥" },
    { key: "d", sym: "♦" },
    { key: "c", sym: "♣" },
  ];
  return (
    <div className="outs52" data-testid="outs-grid">
      <div className="o52-r">
        <span />
        {ranks.map((r) => (
          <span key={r} className="o52-h">
            {r}
          </span>
        ))}
      </div>
      {suits.map((s) => (
        <div className="o52-r" key={s.key}>
          <span className={`o52-h s-${s.key}`}>{s.sym}</span>
          {ranks.map((r) => {
            const card = `${r}${s.key}`;
            const cls = known.includes(card) ? "known" : dirty.includes(card) ? "dirty" : out.includes(card) ? "out" : "";
            return <span key={card} className={`o52-c ${cls}`} title={card} />;
          })}
        </div>
      ))}
      <div className="outs-legend">
        <span><i className="lg-known" />已知</span>
        <span><i className="lg-out" />outs</span>
        <span><i className="lg-dirty" />脏 outs</span>
      </div>
    </div>
  );
}
