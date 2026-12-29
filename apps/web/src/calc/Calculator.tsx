// 计算器：输局面 → 精确胜率 + 心算估法对照。全部数字由 compute.ts（evaluator/strategy）算出。
import { useMemo, useRef, useState } from "react";
import { cryptoRng, type Card, type Rng } from "@pp/evaluator";
import { CardChip, CardPicker, CardsRow } from "./cards";
import {
  bluffFoldNeeded,
  callEv,
  equityVsHand,
  equityVsRange,
  outsEstimate,
  outsInfo,
  parseVillainRange,
  RANGE_PRESETS,
  requiredEquity,
} from "./compute";
import { calculatorRunout } from "../training/runout";
import { RunoutMatrix } from "../training/RunoutMatrix";
import { tr } from "../i18n";
import {
  buildSlotOrder,
  focusAfterBoardResize,
  getSlotValue,
  resolveCardPick,
  sameSlot,
  type Slot,
  type SlotRef,
} from "./slots";

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;
const fmt = (x: number): string => (Math.round(x * 100) / 100).toString();

export function Calculator() {
  const [hero, setHero] = useState<Slot[]>([null, null]);
  const [board, setBoard] = useState<Slot[]>([null, null, null, null, null]);
  const [boardN, setBoardN] = useState(0);
  const [villain, setVillain] = useState<Slot[]>([null, null]);
  const [oppMode, setOppMode] = useState<"hand" | "range">("hand");
  const [rangeText, setRangeText] = useState<string>(RANGE_PRESETS[1]!.text);
  const [betMode, setBetMode] = useState<"facing" | "betting">("facing");
  const [potStr, setPotStr] = useState("10");
  const [betStr, setBetStr] = useState("5");
  const [active, setActive] = useState<SlotRef>({ area: "hero", idx: 0 });
  const rngRef = useRef<Rng>(cryptoRng());

  // 已占用的牌（不能重复发）
  const used = useMemo(() => {
    const s = new Set<Card>();
    for (const c of hero) if (c) s.add(c);
    for (let i = 0; i < boardN; i++) {
      const c = board[i];
      if (c) s.add(c);
    }
    if (oppMode === "hand") for (const c of villain) if (c) s.add(c);
    return s;
  }, [hero, board, boardN, villain, oppMode]);

  // 自动补位顺序：hero → 公共牌 → 对手
  const slotOrder = useMemo(() => buildSlotOrder(boardN, oppMode), [boardN, oppMode]);

  const getSlot = (ref: SlotRef): Slot => getSlotValue({ hero, board, villain }, ref);

  const setSlot = (ref: SlotRef, c: Slot): void => {
    const set = ref.area === "hero" ? setHero : ref.area === "board" ? setBoard : setVillain;
    set((old) => {
      const next = old.slice();
      next[ref.idx] = c;
      return next;
    });
  };

  const onBoardCount = (n: number): void => {
    if (n === boardN) return;
    setBoardN(n);
    setActive((cur) => focusAfterBoardResize(board, n, cur));
  };

  const onPick = (c: Card): void => {
    const { target, nextActive } = resolveCardPick({ hero, board, villain }, slotOrder, active);
    setSlot(target, c);
    setActive(nextActive);
  };

  const onSlotClick = (ref: SlotRef): void => {
    if (getSlot(ref) !== null) setSlot(ref, null);
    setActive(ref);
  };

  const clearAll = (): void => {
    setHero([null, null]);
    setBoard([null, null, null, null, null]);
    setVillain([null, null]);
    setActive({ area: "hero", idx: 0 });
  };

  // ---------- 输入校验 ----------
  const heroC = hero[0] && hero[1] ? ([hero[0], hero[1]] as [Card, Card]) : null;
  const boardCards = board.slice(0, boardN);
  const boardC = boardCards.every((c) => c !== null) ? (boardCards as Card[]) : null;
  const villainC =
    oppMode === "hand" && villain[0] && villain[1] ? ([villain[0], villain[1]] as [Card, Card]) : null;

  const p = Number(potStr);
  const b = Number(betStr);
  const pOk = potStr.trim() !== "" && Number.isFinite(p) && p >= 0;
  const bOk = betStr.trim() !== "" && Number.isFinite(b) && b >= 0;

  const { range, rangeErr } = useMemo(() => {
    if (oppMode !== "range") return { range: null, rangeErr: "" };
    if (rangeText.trim() === "") return { range: null, rangeErr: tr("Range can't be empty", "范围不能为空") };
    try {
      const r = parseVillainRange(rangeText);
      return r.length === 0
        ? { range: null, rangeErr: tr("Range can't be empty", "范围不能为空") }
        : { range: r, rangeErr: "" };
    } catch (e) {
      return { range: null, rangeErr: e instanceof Error ? e.message : String(e) };
    }
  }, [oppMode, rangeText]);

  const ready =
    heroC !== null && boardC !== null && pOk && bOk && (villainC !== null || range !== null);

  // ---------- 计算 ----------
  const result = useMemo(() => {
    if (!ready) return null;
    const eq = villainC
      ? equityVsHand(heroC!, villainC, boardC!)
      : equityVsRange(heroC!, range!, boardC!, rngRef.current);
    const need = betMode === "facing" ? requiredEquity(p, b) : 0;
    const ev = betMode === "facing" ? callEv(eq.equity, p, b) : 0;
    const foldNeed = betMode === "betting" ? bluffFoldNeeded(p, b) : 0;
    const outs = villainC ? outsInfo(heroC!, villainC, boardC!) : null;
    const oppOuts =
      outs && !outs.behind && boardC!.length < 5
        ? outsInfo(villainC!, heroC!, boardC!)
        : null;
    return { eq, need, ev, foldNeed, outs, oppOuts };
    // rngRef.current 是稳定引用；输入一变 useMemo 就重算
  }, [ready, villainC, heroC, boardC, range, betMode, p, b]);

  const runout = ready && heroC && boardC && (boardN === 3 || boardN === 4)
    ? calculatorRunout(heroC, boardC, villainC, range, p)
    : null;
  const missing: string[] = [];
  if (!heroC) missing.push(tr("your two hole cards", "你的两张手牌"));
  if (!boardC) missing.push(tr(`board cards (${boardN} selected, some slots empty)`, `公共牌（选了 ${boardN} 张还有空位）`));
  if (oppMode === "hand" && !villainC) missing.push(tr("opponent's hand", "对手手牌"));
  if (!pOk || !bOk) missing.push(tr("pot and bet sizes", "底池/下注数字"));

  const slotBtn = (ref: SlotRef, label: string) => {
    const c = getSlot(ref);
    return (
      <button
        key={`${ref.area}-${ref.idx}`}
        type="button"
        className={`card-slot${sameSlot(active, ref) ? " on" : ""}`}
        data-empty={c === null}
        data-testid={`slot-${ref.area}-${ref.idx}`}
        onClick={() => onSlotClick(ref)}
        aria-label={label}
      >
        {c ? <CardChip card={c} /> : "＋"}
      </button>
    );
  };

  return (
    <>
      {ready && result && (
        <div className="calc-sticky" data-testid="calc-sticky" aria-hidden="true">
          <span><em>{tr("Equity", "胜率")}</em><b>{pct(result.eq.equity)}</b></span>
          {betMode === "facing" ? (
            <>
              <span><em>{tr("Need", "需要")}</em><b>{pct(result.need)}</b></span>
              <span><em>{tr("Call EV", "跟注 EV")}</em><b>{fmt(result.ev)} bb</b></span>
            </>
          ) : (
            <span><em>{tr("Fold needed", "需要弃牌率")}</em><b>{pct(result.foldNeed)}</b></span>
          )}
        </div>
      )}
      <div className="calc-cols">
        <section className="calc-section">
          <h3>{tr("Your hand", "你的手牌")}</h3>
          <div className="slot-row">
            {slotBtn({ area: "hero", idx: 0 }, tr("Hole card 1", "手牌 1"))}
            {slotBtn({ area: "hero", idx: 1 }, tr("Hole card 2", "手牌 2"))}
          </div>
          <h3 style={{ marginTop: 12 }}>{tr("Board", "公共牌")}</h3>
          <div className="board-count" data-testid="board-count">
            {[0, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                className={boardN === n ? "on" : ""}
                onClick={() => onBoardCount(n)}
              >
                {n === 0 ? tr("Preflop", "翻前") : tr(`${n} cards`, `${n} 张`)}
              </button>
            ))}
          </div>
          {boardN > 0 && (
            <div className="slot-row">
              {Array.from({ length: boardN }, (_, i) =>
                slotBtn({ area: "board", idx: i }, tr(`Board card ${i + 1}`, `公共牌 ${i + 1}`)),
              )}
            </div>
          )}
          <h3 style={{ marginTop: 12 }}>{tr("Opponent", "对手")}</h3>
          <div className="calc-seg" data-testid="opp-mode">
            <button
              type="button"
              className={oppMode === "hand" ? "on" : ""}
              onClick={() => setOppMode("hand")}
            >
              {tr("Exact hand", "具体手牌")}
            </button>
            <button
              type="button"
              className={oppMode === "range" ? "on" : ""}
              onClick={() => setOppMode("range")}
            >
              {tr("Range", "范围")}
            </button>
          </div>
          {oppMode === "hand" ? (
            <div className="slot-row">
              {slotBtn({ area: "villain", idx: 0 }, tr("Opponent card 1", "对手手牌 1"))}
              {slotBtn({ area: "villain", idx: 1 }, tr("Opponent card 2", "对手手牌 2"))}
            </div>
          ) : (
            <>
              <textarea
                className="range-input"
                data-testid="range-input"
                value={rangeText}
                onChange={(e) => setRangeText(e.target.value)}
                spellCheck={false}
                placeholder="QQ+,AKs,AQo"
              />
              <div className="preset-row">
                {RANGE_PRESETS.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    className={`preset-chip${rangeText === pr.text ? " on" : ""}`}
                    data-testid={`preset-${pr.id}`}
                    onClick={() => setRangeText(pr.text)}
                  >
                    {pr.label}
                  </button>
                ))}
              </div>
              {rangeErr !== "" && <div className="calc-error">{rangeErr}</div>}
              {range !== null && (
                <p className="calc-hint" data-testid="range-count">
                  {tr(
                    `${range.length} combos in range (combos that clash with your hand or the board are removed during the calculation).`,
                    `范围共 ${range.length} 个组合（去除与你手牌、公共牌冲突的由计算时自动排除）。`,
                  )}
                </p>
              )}
            </>
          )}
          <button type="button" className="ghost-btn" data-testid="clear-cards" onClick={clearAll}>
            {tr("Clear all cards", "清空所有牌")}
          </button>
        </section>

        <section className="calc-section">
          <h3>{tr("Pick cards (tap a slot above, then a card)", "选牌（先点上面空位，再点牌）")}</h3>
          <CardPicker used={used} onPick={onPick} />
        </section>
      </div>

      <section className="calc-section">
        <h3>{tr("Pot and sizing", "底池与下注")}</h3>
        <div className="calc-seg" data-testid="bet-mode">
          <button
            type="button"
            className={betMode === "facing" ? "on" : ""}
            onClick={() => setBetMode("facing")}
          >
            {tr("Facing a bet: call or fold?", "对手下注，我跟不跟")}
          </button>
          <button
            type="button"
            className={betMode === "betting" ? "on" : ""}
            onClick={() => setBetMode("betting")}
          >
            {tr("Sizing my own bet", "我想下注")}
          </button>
        </div>
        <div className="calc-field">
          <label>{betMode === "facing" ? tr("Pot (before their bet)", "底池（对手下注前）") : tr("Pot (before my bet)", "底池（我下注前）")}</label>
          <input
            data-testid="input-pot"
            inputMode="decimal"
            value={potStr}
            onChange={(e) => setPotStr(e.target.value)}
          />
          <span className="unit">bb</span>
        </div>
        <div className="calc-field">
          <label>{betMode === "facing" ? tr("Their bet (can be 0)", "对手下注（可为 0）") : tr("My bet size", "我想下注")}</label>
          <input
            data-testid="input-bet"
            inputMode="decimal"
            value={betStr}
            onChange={(e) => setBetStr(e.target.value)}
          />
          <span className="unit">bb</span>
        </div>
      </section>

      {!ready && (
        <section className="calc-section" data-testid="calc-missing">
          <p className="calc-hint">{tr("Still needed: ", "还差：")}{missing.join(tr(", ", "、"))}{tr(".", "。")}</p>
        </section>
      )}

      {ready && result && (
        <section className="calc-section" data-testid="calc-out">
          <h3>{tr("Results", "结果")}</h3>
          {runout && <RunoutMatrix input={runout} calculator />}

          <div className="out-row" data-testid="out-equity">
            <div className="out-head">
              <span className="out-label">{tr("Your equity", "你的胜率")}</span>
              <span className="out-value">{pct(result.eq.equity)}</span>
            </div>
            <div className="out-sub" data-testid="equity-note">
              {result.eq.exact
                ? tr(`Exact enumeration of ${result.eq.samples.toLocaleString()} runouts`, `精确枚举 ${result.eq.samples.toLocaleString()} 种发牌`)
                : tr(`${result.eq.samples.toLocaleString()} samples, about ±${result.eq.marginPct.toFixed(1)}%`, `抽样 ${result.eq.samples.toLocaleString()} 次，误差约 ±${result.eq.marginPct.toFixed(1)}%`)}
            </div>
            <details className="how">
              <summary>{tr("How it works", "怎么算")}</summary>
              {result.eq.exact ? (
                <p>
                  {tr(
                    `Every remaining runout (${result.eq.samples.toLocaleString()} of them) is dealt out and compared at showdown. Your wins plus half the ties, divided by the total, gives ${pct(result.eq.equity)}.`,
                    `把没发完的公共牌（${result.eq.samples.toLocaleString()} 种发法）全部枚举一遍，每种都摊牌比大小；你赢的次数加上平分的一半，除以总发法数，就是 ${pct(result.eq.equity)}。`,
                  )}
                </p>
              ) : (
                <p>
                  {tr(
                    `The range has too many combos to enumerate, so opponent hands and runouts are sampled by weight ${result.eq.samples.toLocaleString()} times. Your win/tie share ≈ ${pct(result.eq.equity)}, sampling error about ±${result.eq.marginPct.toFixed(1)}% (95% confidence). Raise the sample size for more precision.`,
                    `对手范围组合太多，改为按权重随机抽对手手牌和公共牌 ${result.eq.samples.toLocaleString()} 次，统计你赢/平的占比 ≈ ${pct(result.eq.equity)}。抽样误差约 ±${result.eq.marginPct.toFixed(1)}%（95% 置信），想要更准可以把样本调大。`,
                  )}
                </p>
              )}
            </details>
          </div>

          {betMode === "facing" && (
            <>
              <div className="out-row" data-testid="out-need">
                <div className="out-head">
                  <span className="out-label">{tr("Equity needed", "需要的胜率")}</span>
                  <span className="out-value">{pct(result.need)}</span>
                </div>
                <div
                  className="out-sub"
                  data-testid="verdict"
                  style={{ color: result.eq.equity >= result.need ? "var(--a-call-text)" : "var(--a-raise-text)" }}
                >
                  {result.eq.equity >= result.need
                    ? tr(`Equity ${pct(result.eq.equity)} ≥ needed ${pct(result.need)} → call (on price alone)`, `胜率 ${pct(result.eq.equity)} ≥ 需要 ${pct(result.need)} → 跟注（单看价格）`)
                    : tr(`Equity ${pct(result.eq.equity)} < needed ${pct(result.need)} → fold (on price alone)`, `胜率 ${pct(result.eq.equity)} < 需要 ${pct(result.need)} → 弃牌（单看价格）`)}
                </div>
                <details className="how">
                  <summary>{tr("How it works", "怎么算")}</summary>
                  <p>
                    {tr("Equity needed = call ÷ final pot = ", "需要的胜率 = 跟注 ÷ 跟注后总底池 = ")}{fmt(b)} ÷ ({fmt(p)} + 2×{fmt(b)}) = {fmt(b)} ÷{" "}
                    {fmt(p + 2 * b)} = {pct(result.need)}{tr(".", "。")}
                  </p>
                  <p>
                    {tr(
                      "This is the price-only answer. Position, stack depth and opponent tendencies matter too, but calling at a bad price needs another reason.",
                      "这是「单看价格」的结论：实际还要考虑位置、后手筹码和对手打法，但价格不对时一定要有别的理由才能跟。",
                    )}
                  </p>
                </details>
              </div>

              <div className="out-row" data-testid="out-ev">
                <div className="out-head">
                  <span className="out-label">{tr("EV of calling", "跟注的 EV")}</span>
                  <span className={`out-value ${result.ev >= 0 ? "good" : "bad"}`}>
                    {result.ev >= 0 ? "+" : ""}
                    {fmt(result.ev)} bb
                  </span>
                </div>
                <div className="out-sub">
                  {result.ev >= 0
                    ? tr(`Each call like this gains ${fmt(Math.abs(result.ev))} bb on average.`, `每次这样跟注，长期平均赚 ${fmt(Math.abs(result.ev))} bb。`)
                    : tr(`Each call like this loses ${fmt(Math.abs(result.ev))} bb on average.`, `每次这样跟注，长期平均亏 ${fmt(Math.abs(result.ev))} bb。`)}
                </div>
                <details className="how">
                  <summary>{tr("How it works", "怎么算")}</summary>
                  <p>
                    {tr("EV = equity × (pot + their bet) − (1 − equity) × call = ", "EV = 胜率 ×（底池 + 对手下注） − 输率 × 跟注 = ")}{pct(result.eq.equity)} × {fmt(p + b)} −{" "}
                    {pct(1 - result.eq.equity)} × {fmt(b)} = {fmt(result.ev)} bb{tr(".", "。")}
                  </p>
                  <p>{tr("Folding is always 0 EV, so any call with EV > 0 beats folding.", "弃牌的 EV 恒为 0，所以 EV > 0 的跟注比弃牌好。")}</p>
                </details>
              </div>
            </>
          )}

          {betMode === "betting" && (
            <div className="out-row" data-testid="out-alpha">
              <div className="out-head">
                <span className="out-label">{tr("Break-even fold rate for a bluff", "诈唬要对手弃牌多少才不亏")}</span>
                <span className="out-value">{pct(result.foldNeed)}</span>
              </div>
              <div className="out-sub">
                {tr(
                  `If they fold more than ${pct(result.foldNeed)}, this bet shows an immediate profit in EV terms, even with zero equity.`,
                  `对手弃牌率高于 ${pct(result.foldNeed)}，你这注（哪怕纯空气）就立刻是正 EV。`,
                )}
              </div>
              <details className="how">
                <summary>{tr("How it works", "怎么算")}</summary>
                <p>
                  {tr("Fold rate needed = bet ÷ (pot + bet) = ", "需要的弃牌率 = 下注 ÷（底池 + 下注） = ")}{fmt(b)} ÷ ({fmt(p)} + {fmt(b)}) = {pct(result.foldNeed)}{tr(".", "。")}
                </p>
                <p>
                  {tr(
                    `Intuition: you risk ${fmt(b)} to win ${fmt(p)}, so ${fmt(b)} ÷ ${fmt(p + b)} is how often the play must succeed.`,
                    `直觉：下注 ${fmt(b)} 去赢 ${fmt(p)}，${fmt(b)} ÷ ${fmt(p + b)} 就是你这笔买卖要成功的概率。`,
                  )}
                </p>
              </details>
            </div>
          )}

          {oppMode === "range" && (
            <p className="calc-hint" data-testid="outs-na">
              {tr("Outs need an exact opponent hand to enumerate, so they're hidden in range mode.", "outs 需要对手的一手具体牌才能枚举，范围模式下不显示。")}
            </p>
          )}

          {result.outs && (
            <div className="out-row" data-testid="out-outs">
              <div className="out-head">
                <span className="out-label">{result.outs.behind ? tr("Your outs", "你的 outs") : tr("Opponent's outs to overtake you", "对手的反超 outs")}</span>
                <span className="out-value">
                  {result.outs.behind ? result.outs.outs.length : (result.oppOuts?.outs.length ?? 0)}{tr(" cards", " 张")}
                </span>
              </div>
              {boardC!.length >= 5 ? (
                <div className="out-sub">{tr("The river is out; no cards to come, so outs = 0.", "河牌圈牌已发完，没有下一张，outs = 0。")}</div>
              ) : (
                <>
                  <div className="outs-cards">
                    <CardsRow cards={result.outs.behind ? result.outs.outs : (result.oppOuts?.outs ?? [])} />
                  </div>
                  {(result.outs.behind ? result.outs.dirty : (result.oppOuts?.dirty ?? [])).length > 0 && (
                    <div className="out-sub" data-testid="dirty-outs">
                      {tr("Dirty outs (improve you but still lose, not counted): ", "脏 outs（能成牌但对手仍更大，不算）：")}
                      <CardsRow cards={result.outs.behind ? result.outs.dirty : (result.oppOuts?.dirty ?? [])} />
                    </div>
                  )}
                  {boardC!.length === 3 && result.outs.behind && (
                    <>
                      <div className="out-sub" data-testid="outs-est-one">
                        {tr("Next card: mental ", "下一张：心算 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "one").estimateText}{" "}
                        / {tr("exact ", "精确 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "one").exactText}
                      </div>
                      <div className="out-sub" data-testid="outs-est-two">
                        {tr("By the river: mental ", "看到河牌：心算 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "two").estimateText}{" "}
                        / {tr("exact ", "精确 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "two").exactText}
                      </div>
                    </>
                  )}
                  {boardC!.length === 4 && result.outs.behind && (
                    <div className="out-sub" data-testid="outs-est-one">
                      {tr("Next card: mental ", "下一张：心算 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "one").estimateText}{" "}
                      / {tr("exact ", "精确 ")}{outsEstimate(result.outs.outs.length, result.outs.live, "one").exactText}
                    </div>
                  )}
                  {!result.outs.behind && (
                    <div className="out-sub">{tr("You're ahead — these are the cards that let your opponent overtake you.", "你现在领先 — 上面是对手能反超你的牌。")}</div>
                  )}
                  <details className="how">
                    <summary>{tr("How it works", "怎么算")}</summary>
                    <p>
                      {tr(
                        `Outs are the cards that take you from behind to ahead (each of the ${result.outs.behind ? result.outs.live : (result.oppOuts?.live ?? 0)} unseen cards is checked). Mental math: ×2 for the next card, ×4 to the river; above 8 outs ×4 overshoots, so use outs×4−(outs−8).`,
                        `outs = 发出来后能让你从落后变领先的牌（逐张枚举 ${result.outs.behind ? result.outs.live : (result.oppOuts?.live ?? 0)} 张没见过的牌）。心算：只看下一张 ×2，看到河牌 ×4；outs 超过 8 张时 ×4 会高估，改算 outs×4−(outs−8)。`,
                      )}
                    </p>
                  </details>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
