// 速查卡：一页能截图收藏的常用数字。全部由公式/评估器现算，不手写死。
// 翻前对抗每行约 200ms（1.7M 组合枚举），异步构建避免首屏卡顿。
import { useEffect, useState } from "react";
import { CardsRow } from "./cards";
import { drawRows, evExample, preflopRows, sizingRows, type PreflopRow } from "./compute";
import { tr } from "../i18n";

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;

export function CheatSheet() {
  const [matchups, setMatchups] = useState<PreflopRow[] | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setMatchups(preflopRows()), 30);
    return () => clearTimeout(id);
  }, []);

  const ev = evExample();

  return (
    <>
      <section className="calc-section" data-testid="sheet-need">
        <h3>{tr("Common bet sizes: equity needed / fold equity needed", "常见尺度：跟注需要的胜率 / 诈唬需要的弃牌率")}</h3>
        <table className="sheet-table">
          <thead>
            <tr>
              <th>{tr("Bet size", "对手下注")}</th>
              <th>{tr("Equity needed", "跟注需要")}</th>
              <th>{tr("Fold eq. needed", "诈唬需弃牌")}</th>
            </tr>
          </thead>
          <tbody>
            {sizingRows().map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td>{pct(r.need)}</td>
                <td>{pct(r.foldNeed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="sheet-note">
          {tr(
            "Required equity = bet ÷ (pot + 2×bet); fold equity needed = bet ÷ (pot + bet).",
            "需要的胜率 = 下注 ÷（底池 + 2×下注）；诈唬弃牌率 = 下注 ÷（底池 + 下注）。",
          )}
        </p>
      </section>

      <section className="calc-section" data-testid="sheet-outs">
        <h3>{tr("Common draws: outs → equity (flop)", "常见听牌：outs → 胜率（翻牌圈）")}</h3>
        <table className="sheet-table">
          <thead>
            <tr>
              <th>{tr("Draw", "听牌")}</th>
              <th>outs</th>
              <th>{tr("Next ×2", "下一张 ×2")}</th>
              <th>{tr("Exact", "精确")}</th>
              <th>{tr("River ×4", "到河牌 ×4")}</th>
              <th>{tr("Exact", "精确")}</th>
            </tr>
          </thead>
          <tbody>
            {drawRows().map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td>{r.outs}</td>
                <td>{pct(r.estOne, 0)}</td>
                <td>{pct(r.exactOne)}</td>
                <td>{pct(r.estTwo, 0)}</td>
                <td>{pct(r.exactTwo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="sheet-note">
          {tr(
            "Exact: next card = outs ÷ 47; by the river = 1 − C(47−outs,2) ÷ C(47,2). Above 8 outs, ×4 overshoots — use outs×4−(outs−8).",
            "精确：下一张 = outs ÷ 47；到河牌 = 1 − C(47−outs,2) ÷ C(47,2)。outs 超过 8 时 ×4 会高估，改算 outs×4−(outs−8)。",
          )}
        </p>
      </section>

      <section className="calc-section" data-testid="sheet-preflop">
        <h3>{tr("Common preflop matchups (exact equity)", "翻前常见对抗（精确胜率）")}</h3>
        {matchups === null ? (
          <p className="sheet-note" data-testid="preflop-loading">{tr("Calculating…", "计算中…")}</p>
        ) : (
          <table className="sheet-table" data-testid="preflop-table">
            <thead>
              <tr>
                <th>{tr("Matchup", "对抗")}</th>
                <th>{tr("Hands", "牌")}</th>
                <th>{tr("Your equity", "你的胜率")}</th>
              </tr>
            </thead>
            <tbody>
              {matchups.map((m) => (
                <tr key={m.label}>
                  <td>{m.label}</td>
                  <td>
                    <CardsRow cards={m.hero} /> vs <CardsRow cards={m.villain} />
                  </td>
                  <td>{pct(m.equity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="calc-section" data-testid="sheet-ev">
        <h3>{tr("Call EV formula", "跟注 EV 公式")}</h3>
        <p className="sheet-note" style={{ fontSize: 14, color: "var(--ink)" }}>
          {tr("EV = equity × (pot + bet) − (1 − equity) × call", "EV = 胜率 ×（底池 + 对手下注） − 输率 × 跟注额")}
        </p>
        <p className="sheet-note" data-testid="ev-example">
          {tr(
            `Example: pot ${ev.p} bb, opponent bets ${ev.b} bb, you hold a flush draw (9 outs, flop equity ${pct(ev.equity)}): EV = ${pct(ev.equity)} × ${ev.p + ev.b} − ${pct(1 - ev.equity)} × ${ev.b} = ${ev.ev.toFixed(2)} bb. EV > 0 → call on price alone.`,
            `例：底池 ${ev.p} bb、对手下注 ${ev.b} bb，你拿同花听牌（9 outs，翻牌圈胜率 ${pct(ev.equity)}）：EV = ${pct(ev.equity)} × ${ev.p + ev.b} − ${pct(1 - ev.equity)} × ${ev.b} = ${ev.ev.toFixed(2)} bb。EV > 0 → 单看价格能跟。`,
          )}
        </p>
      </section>
    </>
  );
}
