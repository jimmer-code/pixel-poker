import { shortcutKey } from "../table/shortcuts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RANKS, type Card } from "@pp/evaluator";
import { tr } from "../i18n";
import { CardRow } from "../table/Card";
import "../table/table.css";
import { matchesTexture, type Texture } from "./cardTexture";
import { runoutCards, startRunouts, type RunoutCell, type RunoutInput } from "./runout";
import "./runout.css";

const suits = { s: "♠", h: "♥", d: "♦", c: "♣" };
const ranks = [...RANKS].reverse();
const deck = (Object.keys(suits) as (keyof typeof suits)[]).flatMap(
  (suit) => ranks.map((rank) => ({ card: `${rank}${suit}` as Card, label: rank + suits[suit] })),
);
const percent = (n: number) => Math.round(n * 100) + "%";

export function RunoutMatrix({ input, calculator = false }: { input: RunoutInput; calculator?: boolean }) {
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (calculator) return;
    function toggle(event: KeyboardEvent) {
      if (shortcutKey(event) !== "r") return;
      if (!open && document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      setOpen(!open);
    }
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [open, calculator]);

  return (
    <>
      <button className="rm-launch" type="button" data-testid="runout-toggle" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(true)} aria-keyshortcuts={calculator ? undefined : "R"}>
        <span>{tr("Runout matrix", "发牌热力图")}</span>
        {!calculator && <kbd className="drill-key" aria-hidden="true">R</kbd>}
      </button>
      {open && <Matrix input={input} calculator={calculator} close={() => setOpen(false)} />}
    </>
  );
}

function Matrix({ input, calculator, close }: { input: RunoutInput; calculator: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef<ReturnType<typeof startRunouts> | null>(null);
  const available = useMemo(() => new Set(runoutCards(input)), [input]);
  const [cells, setCells] = useState(new Map<Card, RunoutCell | null>());
  const [selected, setSelected] = useState(() => deck.find(({ card }) => available.has(card))!.card);
  const [texture, setTexture] = useState<Texture>("all");
  const [metric, setMetric] = useState<"ev" | "attack">("ev");
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const update = (card: Card, cell: RunoutCell | null) =>
      setCells((prev) => new Map(prev).set(card, cell));
    job.current = startRunouts(input, (cell) => update(cell.card, cell), (card) => update(card, null));
    return () => {
      job.current?.dispose();
      modal.close();
    };
  }, [input]);

  useEffect(() => { job.current?.prioritize(selected); }, [selected]);
  const values = [...cells.values()].filter((cell) => cell !== null).map((cell) => cell.evBb);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const current = cells.get(selected);
  const filters = {
    all: tr("All", "全部"),
    high: tr("Overcard", "高牌"),
    flush: tr("Flush", "同花张"),
    straight: tr("Straight", "顺子张"),
  };
  const matches = (card: Card) => matchesTexture(input.board, card, texture);
  const title = input.board.length === 3 ? tr("Turn matrix", "转牌热力图") : tr("River matrix", "河牌热力图");
  return (
    <dialog ref={dialog} onCancel={close} className="rm" aria-label={title} data-testid="runout-matrix">
      <header className="rm-head">
        <h2>{title}</h2>
        <span className="rm-status" role="status">WASM · {cells.size}/{available.size}</span>
        <button type="button" onClick={close} data-testid="runout-close">{tr("Close", "收起")}</button>
      </header>
      <div className="rm-context">
        <CardRow cards={input.hero} />
        <CardRow cards={input.board} />
        <span>{input.position.toUpperCase()} · {+(input.pot / input.bigBlind).toFixed(2)} bb</span>
      </div>
      <div className="rm-tools">
        <div className="rm-switch" role="group" aria-label={tr("Color by", "着色指标")}>
          <button type="button" aria-pressed={metric === "ev"} onClick={() => setMetric("ev")}>EV</button>
          <button type="button" aria-pressed={metric === "attack"} onClick={() => setMetric("attack")}>{tr("Bet %", "进攻率")}</button>
        </div>
        <div className="rm-switch" role="group" aria-label={tr("Highlight cards", "高亮牌面")}>
          {(Object.keys(filters) as Texture[]).map((value) => (
            <button key={value} type="button" aria-pressed={texture === value}
              onClick={() => setTexture(value)}>{filters[value]}</button>
          ))}
        </div>
      </div>
      <div className="rm-grid">
        {deck.map(({ card, label }) => {
          const cell = cells.get(card);
          const blocked = !available.has(card);
          const attack = metric === "attack";
          const heat = cell && (attack ? cell.attack : high > low ? (cell.evBb - low) / (high - low) : 0.5);
          const value = cell ? (attack ? percent(cell.attack) : cell.evBb.toFixed(1)) : cell === null ? "!" : "…";
          return (
            <button type="button" key={card} disabled={blocked} data-card={card} data-ev={cell?.evBb}
              data-attack={cell?.attack} data-dim={!matches(card)} aria-pressed={selected === card}
              aria-label={blocked ? label : `${label} · ${value}${cell && !attack ? " bb" : ""}`}
              onClick={() => setSelected(card)}
              style={heat == null ? undefined : {
                backgroundColor: `color-mix(in srgb, var(${attack ? "--a-raise" : "--a-call"}) ${6 + heat * 40}%, var(--bg-2))`,
              }}>
              <span>{label}</span>
              {!blocked && <small>{value}</small>}
            </button>
          );
        })}
      </div>
      <div className="rm-legend">
        <span>{texture === "all" ? tr("Available", "可发") : filters[texture]} · {[...available].filter(matches).length}</span>
        {values.length > 0 && (metric === "ev" ? (
          <span>{low.toFixed(1)} <i /> {high.toFixed(1)} bb</span>
        ) : <span>{tr("Check", "过牌")} 0% <i className="is-attack" /> 100% {tr("Bet", "进攻")}</span>)}
      </div>
      {current ? <Strategy cell={current} /> : (
        <p className="rm-wait" role="status">{current === null
          ? tr("Solve failed. Reopen the matrix to retry.", "求解失败，请重新打开发牌热力图重试。")
          : tr("Solving the selected card…", "正在求解选中的牌…")}</p>
      )}
      <p className="rm-note">
        {calculator ? tr("100 bb effective. You act first next street.", "有效筹码 100 bb，下一街你先行动。")
          : tr("Check through or call this street.", "本街过牌到底或跟注。")}
        {input.position === "ip" && tr(" Opponent checks first.", "下一街对手先过牌。")}
        {tr(" Simplified betting tree.", "简化下注树。")}
        {current && tr(` Exploitability ${current.exploitabilityPct.toFixed(2)}% pot.`,
          ` 可剥削度为底池的 ${current.exploitabilityPct.toFixed(2)}%。`)}
      </p>
    </dialog>
  );
}

function Strategy({ cell }: { cell: RunoutCell }) {
  let cumulativeBet = 0;
  const percentages = cell.actions.map((action) => {
    if (action.kind === "check") return 100 - Math.round(cell.attack * 100);
    const previous = Math.round(cumulativeBet * 100);
    cumulativeBet += action.freq;
    return Math.round(cumulativeBet * 100) - previous;
  });
  return (
    <section className="rm-detail" data-testid="runout-detail" data-card={cell.card}>
      <div className="rm-total">
        <CardRow cards={[cell.card]} />
        <strong>EV {cell.evBb.toFixed(2)} bb</strong>
        <span>{tr("Bet", "进攻")} {percent(cell.attack)}</span>
      </div>
      {cell.actions.map((a, index) => (
        <div className="rm-action" key={a.kind + a.amountBb} data-freq={a.freq} data-ev={a.evBb}>
          <span>{a.kind === "check" ? tr("Check", "过牌") : a.kind === "allin" ? tr("All-in", "全下")
            : tr(`Bet ${+a.amountBb.toFixed(2)} bb`, `下注 ${+a.amountBb.toFixed(2)} bb`)}</span>
          <i><b style={{ width: `${a.freq * 100}%`, background: a.kind === "check" ? "var(--a-call)" : "var(--a-raise)" }} /></i>
          <b>{percentages[index]}%</b>
          <span>{a.evBb.toFixed(2)} bb</span>
        </div>
      ))}
    </section>
  );
}
