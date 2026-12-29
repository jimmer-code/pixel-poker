// 首页：公开的 GTO 训练台入口。
// 首次访问 = 价值主张 + 真实示例局面 + Pro 价格 + 六个训练入口；有训练记录后右栏换成「今日训练」，
// 下方再显示真实走势 / 漏洞榜 / 最近几手（没数据就不画空卡片）。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadResetStacksEachHand, loadTableRoster, saveResetStacksEachHand, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";
import { dueSpots, listDecisionLogs } from "../training/store";
import { LeakRadar } from "../training/LeakRadar";
import { LeakReport } from "../training/LeakReport";
import type { DecisionLog } from "../training/types";
import { readDailyProgress, type DailyStep } from "../training/DailyScreen";
import { listHandRecords, type HandRecord } from "../review/record";
import { heroNet } from "../review/steps";
import { Card } from "../table/Card";
import { PokerTable } from "../table/PokerTable";
import { positionRecord, type SeatFrame, type TableFrame } from "../table/frame";
import { signedBb } from "../table/format";
import { tr } from "../i18n";
import { LangSwitch } from "../pro/LangSwitch";
import { spotsLeft, useLicense } from "../pro/license";
import { FALLBACK_PLANS, type Plan } from "../pro/billing";
import {
  BrandMark,
  IconArrowRight,
  IconBook,
  IconNotebook,
  IconPercent,
  IconReplay,
  IconSettings,
  IconTable,
  IconTarget,
} from "./Brand";
import { ThemeToggle } from "./ThemeToggle";
import "./menu.css";

interface Props {
  onStart: (roster: TableRoster, resetStacksEachHand: boolean) => void;
  onDaily: () => void;
  onSettings: () => void;
  onLearn: () => void;
  onReplayMistakes: () => void;
  onPractice: (focusConceptIds?: string[]) => void;
  onWrongbook: () => void;
  /** 打开某一手的复盘（listHandRecords 的下标，最新 = 0）。 */
  onReviewHand?: (index: number) => void;
  onHandbook: () => void;
  onOnline: () => void;
  onAbout: () => void;
  onUpgrade: () => void;
  onReview: () => void;
  onlineUnavailable?: boolean;
}

const TRUSTED = new Set(["L1", "L2", "L3"]);
const lossOf = (row: DecisionLog): number => row.evLossBb ?? (row.grade === "blunder" ? 1.5 : row.grade === "mistake" ? 0.5 : 0);

const DAILY_STEPS: readonly { id: DailyStep; label: string }[] = [
  { id: "wrongbook", label: tr("Review", "错题") },
  { id: "leaks", label: tr("20 spots", "快练 20") },
  { id: "hands", label: tr("30 hands", "实战 30") },
  { id: "summary", label: tr("Recap", "小结") },
];

/** 首页示例局面用的真实范围数据（data/preflop/6max-100bb/vs-rfi-BB-vs-BTN.json → Q4s）。 */
type MixKind = "call" | "raise" | "fold";
interface MixAction {
  kind: MixKind;
  freq: number;
}
const DEMO_HAND = "Q4s";
const DEMO_FALLBACK: MixAction[] = [
  { kind: "call", freq: 0.5 },
  { kind: "raise", freq: 0.5 },
];
const MIX_ORDER: readonly MixKind[] = ["call", "raise", "fold"];
const MIX_LABEL: Record<MixKind, { en: string; zh: string }> = {
  call: { en: "Call", zh: "跟注" },
  raise: { en: "Raise", zh: "加注" },
  fold: { en: "Fold", zh: "弃牌" },
};

function parseMix(row: unknown): MixAction[] | null {
  if (!row || typeof row !== "object") return null;
  const entries = Object.entries(row as Record<string, unknown>)
    .map(([k, v]) => ({ kind: k as MixKind, freq: Number(v) }))
    .filter((a): a is MixAction => MIX_ORDER.includes(a.kind) && Number.isFinite(a.freq) && a.freq > 0)
    .sort((a, b) => MIX_ORDER.indexOf(a.kind) - MIX_ORDER.indexOf(b.kind));
  return entries.length ? entries : null;
}

/** 读取仓库自带的 L1 翻前表；读不到时用同一份真实数值兜底（不会出现编造频率）。 */
function useDemoMix(): MixAction[] {
  const [actions, setActions] = useState<MixAction[]>(DEMO_FALLBACK);
  useEffect(() => {
    let alive = true;
    void fetch("/data/preflop/6max-100bb/vs-rfi-BB-vs-BTN.json")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!alive || !json || typeof json !== "object") return;
        const strat = (json as { strategy?: Record<string, unknown> }).strategy;
        const parsed = parseMix(strat?.[DEMO_HAND]);
        if (parsed) setActions(parsed);
      })
      .catch(() => {
        // Offline / static host without data: keep the checked-in real values.
      });
    return () => {
      alive = false;
    };
  }, []);
  return actions;
}

/** 首页示例牌桌：6-max 100bb，BTN 开池到 2.5bb，SB 弃牌，hero 在 BB 拿 Q♠4♠。 */
function demoFrame(): TableFrame {
  const seat = (seatNo: number, name: string, patch: Partial<SeatFrame>): SeatFrame => ({
    seat: seatNo,
    name,
    stack: 200,
    bet: 0,
    folded: false,
    allIn: false,
    inHand: true,
    isHero: false,
    cards: null,
    lastAct: null,
    won: 0,
    thinking: false,
    ...patch,
  });
  const seats: SeatFrame[] = [
    seat(0, tr("You", "你"), { isHero: true, cards: ["Qs", "4s"], stack: 198, bet: 2 }),
    seat(1, "UTG", { style: "rock", folded: true, foldedPreflop: true, lastAct: "fold" }),
    seat(2, "HJ", { style: "novice", folded: true, foldedPreflop: true, lastAct: "fold" }),
    seat(3, "CO", { style: "reg", folded: true, foldedPreflop: true, lastAct: "fold" }),
    seat(4, "Ari", { style: "gto", stack: 195, bet: 5, lastAct: "raise" }),
    seat(5, "SB", { style: "fish", stack: 199, bet: 1, folded: true, foldedPreflop: true, lastAct: "fold" }),
  ];
  return {
    seats,
    button: 4,
    heroSeat: 0,
    positionBySeat: positionRecord(seats.map((s) => s.seat), 4),
    board: [],
    pot: 0,
    bigBlind: 2,
    street: "preflop",
    toAct: 0,
    finished: false,
  };
}

function usd(plan: Plan): string {
  return `$${plan.priceUsd % 1 === 0 ? plan.priceUsd.toFixed(0) : plan.priceUsd.toFixed(2)}`;
}

export function MenuScreen({ onStart, onDaily, onSettings, onLearn, onPractice, onReplayMistakes, onWrongbook, onReviewHand, onHandbook, onOnline, onAbout, onUpgrade, onReview, onlineUnavailable = false }: Props) {
  const [roster, setRoster] = useState<TableRoster>(() => loadTableRoster());
  const [resetStacksEachHand, setResetStacksEachHand] = useState(loadResetStacksEachHand);
  const [picking, setPicking] = useState(false);
  const [logs, setLogs] = useState<DecisionLog[] | null>(null);
  const [due, setDue] = useState<number | null>(null);
  const [daily] = useState(readDailyProgress);
  const [recent] = useState<HandRecord[]>(() => {
    try {
      return listHandRecords().slice(0, 6);
    } catch {
      return [];
    }
  });
  const license = useLicense();
  const left = spotsLeft(license);
  const demoActions = useDemoMix();
  const frame = useMemo(() => demoFrame(), []);
  const monthly = FALLBACK_PLANS.find((p) => p.code === "pro_monthly");
  const lifetime = FALLBACK_PLANS.find((p) => p.code === "pro_lifetime");

  useEffect(() => {
    void listDecisionLogs().then(setLogs).catch(() => setLogs([]));
    void dueSpots(Date.now(), 99).then((s) => setDue(s.length)).catch(() => setDue(0));
  }, []);

  const changeRoster = (next: TableRoster): void => {
    setRoster(next);
    saveTableRoster(next);
  };

  if (picking) {
    return (
      <OpponentPicker
        roster={roster}
        onChange={changeRoster}
        resetStacksEachHand={resetStacksEachHand}
        onResetStacksEachHandChange={(value) => {
          setResetStacksEachHand(value);
          saveResetStacksEachHand(value);
        }}
        onStart={() => onStart(roster, resetStacksEachHand)}
        onBack={() => setPicking(false)}
      />
    );
  }

  const at = DAILY_STEPS.findIndex((s) => s.id === daily.step);
  const started = at > 0 || daily.hands > 0;
  const hasActivity = (logs?.length ?? 0) > 0 || started || recent.length > 0;
  const total = demoActions.reduce((sum, a) => sum + a.freq, 0) || 1;
  const sessionCta = daily.step === "summary"
    ? tr("See today's recap", "看今天的小结")
    : started
      ? tr("Continue today's study", "继续今日训练")
      : tr("Start daily challenge", "开始每日挑战");
  const practiceCta = left === Number.POSITIVE_INFINITY
    ? tr("Unlimited spot drills", "不限题快练")
    : left > 0
      ? tr(`Free spot drills · ${left} left today`, `免费快练 · 今日剩 ${left} 题`)
      : tr("Spot drills used up today", "今日免费快练已用完");

  return (
    <div className="scr" data-testid="menu-screen">
      <header className="bar hm-bar">
        <div className="hm-brand">
          <BrandMark className="hm-mark" size={30} />
          <span className="hm-word">Pixel Poker</span>
          <span className="hm-tag">{tr("GTO Study Trainer", "GTO 数学训练器")}</span>
        </div>
        <span className="bar-sp" />
        <button type="button" className={`bar-chip hm-pro-btn${license.pro ? " is-pro" : ""}`} data-testid="open-upgrade" onClick={onUpgrade}>
          {license.pro ? "PRO" : tr("Go Pro", "升级 Pro")}
        </button>
        <button type="button" className="bar-chip hm-set-btn" data-testid="open-settings" onClick={onSettings}>
          <IconSettings size={16} />
          <span>{tr("Settings", "设置")}</span>
        </button>
        <ThemeToggle />
      </header>
      <main className="hm">
        <section className="hm-hero" aria-labelledby="hm-title">
          <div className="hm-copy">
            <h1 id="hm-title" className="hm-h1">
              {tr("Turn every tough spot into ", "把每个牌桌决策，")}
              <span className="hm-h1-em">{tr("GTO instinct.", "练成 GTO 直觉。")}</span>
            </h1>
            <p className="hm-lead">
              {tr(
                "A WebAssembly solver runs in your browser for instant GTO frequencies and EV loss. Free daily challenge plus 5 spot drills a day — open the page and study, no account needed.",
                "浏览器本地 WASM 零延迟求解，即时给出 GTO 频率与 EV 损失。免费每日挑战，加每天 5 题局面快练，打开就能练，无需注册。",
              )}
            </p>
            <div className="hm-cta-row">
              <button type="button" className="hm-cta is-primary" data-testid="open-daily" onClick={onDaily}>
                <span>{sessionCta}</span>
                <IconArrowRight size={18} />
              </button>
              <button type="button" className="hm-cta is-secondary" data-testid="open-practice" onClick={() => onPractice()}>
                <IconTarget size={17} />
                <span>{practiceCta}</span>
              </button>
            </div>
            <dl className="hm-proof">
              <div>
                <dt>WASM</dt>
                <dd>{tr("Local zero-latency solver", "本地零延迟求解")}</dd>
              </div>
              <div>
                <dt>1,200</dt>
                <dd>{tr("Solved flops in library", "已求解翻牌解库")}</dd>
              </div>
              <div>
                <dt>5<small>{tr("/day", "/日")}</small></dt>
                <dd>{tr("Free spot drills + daily challenge", "免费快练 + 每日挑战")}</dd>
              </div>
            </dl>
          </div>

          <aside className="hm-stage">
            {hasActivity ? (
              <Today step={daily.step} hands={daily.hands} due={due} onDaily={onDaily} streak={streakDays(logs ?? [])} />
            ) : (
              <>
                <div className="hm-demo-head">
                  <span>{tr("Sample spot · real L1 chart data", "示例局面 · 真实 L1 翻前表")}</span>
                  <span>6-max · 100bb</span>
                </div>
                <div className="hm-demo-table pt-stage">
                  <PokerTable frame={frame} shape="wide" testId="home-demo-table" />
                </div>
                <div className="hm-solver">
                  <div className="hm-solver-row">
                    <span className="hm-source">L1 · {tr("Preflop chart", "翻前范围表")}</span>
                    <span className="hm-spot">BB vs BTN open · {DEMO_HAND}</span>
                  </div>
                  <div
                    className="hm-mixbar"
                    role="img"
                    aria-label={demoActions.map((a) => `${tr(MIX_LABEL[a.kind].en, MIX_LABEL[a.kind].zh)} ${Math.round((a.freq / total) * 100)}%`).join(", ")}
                  >
                    {demoActions.map((a) => (
                      <i key={a.kind} className={`mix-${a.kind}`} style={{ flexGrow: a.freq / total }} />
                    ))}
                  </div>
                  <div className="hm-mixlegend">
                    {demoActions.map((a) => (
                      <span key={a.kind}><i className={`mix-${a.kind}`} />{tr(MIX_LABEL[a.kind].en, MIX_LABEL[a.kind].zh)} <b>{Math.round((a.freq / total) * 100)}%</b></span>
                    ))}
                    <span className="hm-mixnote">{tr("Mixed strategy from the shipped chart", "取自应用自带范围表的混合策略")}</span>
                  </div>
                </div>
              </>
            )}
          </aside>

          <aside className="hm-pro" aria-label={tr("Pro Study Pass", "Pro 学习通行证")}>
            <div className="hm-pro-head">
              <span className="hm-pro-pill">PRO</span>
              <span className="hm-pro-copy">{tr(
                "Unlimited spot drills, full leak report, mistake notebook and range & EV breakdown.",
                "不限题快练、完整漏洞报告、错题本间隔复习、范围与 EV 拆解。",
              )}</span>
            </div>
            <div className="hm-pro-row">
              <div className="hm-pro-price">
                {monthly ? <span className="hm-price"><b>{usd(monthly)}</b><small>{tr("/mo", "/月")}</small></span> : null}
                {lifetime ? <span className="hm-price"><b>{usd(lifetime)}</b><small>{tr("once", "买断")}</small></span> : null}
              </div>
              <button type="button" className="hm-pro-cta" data-testid="home-pro-cta" onClick={onUpgrade}>
                {tr("See Pro", "查看 Pro")}
                <IconArrowRight size={15} />
              </button>
            </div>
          </aside>
        </section>

        <section className="hm-tools" aria-labelledby="hm-tools-title">
          <div className="hm-sec-head">
            <h2 id="hm-tools-title">{tr("Training floor", "训练台")}</h2>
            <span>{tr("Everything runs in your browser. No sign-up.", "全部在浏览器本地运行，无需注册。")}</span>
          </div>
          <nav className="hm-nav" aria-label={tr("Study tools", "训练工具")}>
            <button type="button" className="hm-tool" data-testid="start-game" onClick={() => setPicking(true)}>
              <span className="hm-tool-ico"><IconTable size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Practice Table", "练习桌")}</b>
                <span>{tr("Play 5 AI styles at 100bb, graded every hand", "和 5 种风格 AI 打 100bb，每手评级")}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </button>
            <button type="button" className="hm-tool" data-testid="tool-practice" onClick={() => onPractice()}>
              <span className="hm-tool-ico"><IconTarget size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Spot Trainer", "局面快练")}</b>
                <span>{left === Number.POSITIVE_INFINITY ? tr("Unlimited drills, ordered by your leaks", "不限题数，按你的漏洞出题") : tr(`5 free spots a day · ${left} left`, `每天 5 题免费 · 今日还剩 ${left} 题`)}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </button>
            <button type="button" className="hm-tool" data-testid="open-review" onClick={onReview}>
              <span className="hm-tool-ico"><IconReplay size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Hand Review", "复盘")}</b>
                <span>{tr("Replay any hand back on the table", "整手放回牌桌上重放")}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </button>
            <button type="button" className="hm-tool" data-testid="open-wrongbook" onClick={onWrongbook}>
              <span className="hm-tool-ico"><IconNotebook size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Mistake Notebook", "错题本")}{license.pro ? null : <i className="hm-pro-tag">PRO</i>}</b>
                <span>{due ? tr(`${due} due for spaced review`, `${due} 题待间隔复习`) : tr("Spaced review of the spots you missed", "做错的局面按间隔复习")}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </button>
            <button type="button" className="hm-tool" data-testid="open-handbook" onClick={onHandbook}>
              <span className="hm-tool-ico"><IconBook size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Handbook", "手册")}</b>
                <span>{tr("Odds, ranges, board texture", "赔率、范围、牌面结构")}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </button>
            <a className="hm-tool" data-testid="open-calc" href="/calc.html">
              <span className="hm-tool-ico"><IconPercent size={19} /></span>
              <span className="hm-tool-text">
                <b>{tr("Equity Calculator", "算牌器")}</b>
                <span>{tr("Equity, mental math, cheat sheet", "胜率、心算、速查表")}</span>
              </span>
              <IconArrowRight className="hm-tool-go" size={16} />
            </a>
          </nav>
        </section>

        <LeakRadar onReplay={onReplayMistakes} />
        {hasActivity ? (
          <div className="hm-dash">
            {logs && logs.length > 0 ? <Trend logs={logs} /> : null}
            {logs && logs.length > 0 ? <LeakReport logs={logs} onPractice={onPractice} /> : null}
            <RecentHands records={recent} onOpen={onReviewHand ?? (() => onReview())} onAll={onReview} />
          </div>
        ) : null}

        <footer className="hm-foot">
          <button type="button" data-testid="open-learn" onClick={onLearn}>{tr("Study Camp · My Skills", "训练营 · 我的能力")}</button>
          <button type="button" data-testid="open-online" onClick={onOnline}>{tr("Multiplayer", "联机对战")}</button>
          <button type="button" data-testid="open-about" onClick={onAbout}>{tr("About · Credits", "关于 · 致谢")}</button>
          <span className="bar-sp" />
          <LangSwitch />
        </footer>
        {onlineUnavailable ? (
          <div className="hm-notice" data-testid="online-static-notice">{tr("Multiplayer needs a server; this site is single-player only.", "联机需要服务器，这个站点只能单机练。")}</div>
        ) : null}
      </main>
    </div>
  );
}

/** 连续打卡天数：从今天（或昨天，今天还没练时）往回数，每天至少一个决策记录。 */
function streakDays(logs: readonly DecisionLog[]): number {
  if (logs.length === 0) return 0;
  const day = (t: number): number => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = new Set(logs.map((l) => day(l.at)));
  const dayMs = 86_400_000;
  let cur = day(Date.now());
  if (!days.has(cur)) cur -= dayMs;
  let n = 0;
  while (days.has(cur)) {
    n++;
    cur -= dayMs;
  }
  return n;
}

/** 今日训练：四步进度 + 一个明确的主按钮（有记录的用户在首屏右栏看到它）。 */
function Today({ step, hands, due, onDaily, streak }: { step: DailyStep; hands: number; due: number | null; onDaily: () => void; streak: number }): ReactNode {
  const at = DAILY_STEPS.findIndex((s) => s.id === step);
  const started = at > 0 || hands > 0;
  const vis = [
    <span className="hm-vis hm-vis-cards" key="w" aria-hidden="true"><Card card={null} /><Card card={null} /></span>,
    <span className="hm-vis" key="l">{Array.from({ length: 8 }, (_, i) => <i key={i} className={`hm-vis-dot${i < 3 ? " on" : ""}`} />)}</span>,
    <span className="hm-vis" key="h"><i className="hm-vis-felt" /></span>,
    <span className="hm-vis" key="s">{[10, 18, 14, 24].map((h, i) => <i key={i} className="hm-vis-bar" style={{ height: h }} />)}</span>,
  ];
  return (
    <section className="hm-today" data-testid="daily-card">
      <div className="hm-today-h">
        <span className="hm-today-label">{tr("Daily GTO Challenge · always free", "每日 GTO 挑战 · 永久免费")}</span>
        {streak > 0 ? <span className="hm-streak" data-testid="streak">{tr(`${streak}-day streak`, `连续 ${streak} 天`)}</span> : null}
      </div>
      <h2>{tr("15 minutes of study today", "今天练 15 分钟")}</h2>
      <ol className="hm-steps">
        {DAILY_STEPS.map((s, i) => (
          <li key={s.id} className={i === at ? "is-on" : i < at ? "is-done" : ""}>
            {vis[i]}
            <span>{s.id === "wrongbook" && due !== null ? tr(`Review ${Math.min(10, due)}`, `错题 ${Math.min(10, due)}`) : s.id === "hands" && hands > 0 ? tr(`${hands}/30 hands`, `实战 ${hands}/30`) : s.label}</span>
          </li>
        ))}
      </ol>
      <div className="hm-cta-row is-today">
        <button type="button" className="hm-cta is-primary" data-testid="today-continue" onClick={onDaily}>
          <span>{step === "summary" ? tr("See today's recap", "看今天的小结") : started ? tr("Continue", "继续") : tr("Start challenge", "开始")}</span>
          <IconArrowRight size={18} />
        </button>
        <span className="hm-dim">{streak > 0 ? tr("Come back tomorrow to keep the streak.", "明天再来，保持连续。") : tr("Review, 20 spots, 30 hands, recap.", "错题、20 道快练、30 手实战、小结。")}</span>
      </div>
    </section>
  );
}

function Trend({ logs }: { logs: DecisionLog[] | null }): ReactNode {
  const { days, avg, prevAvg } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayMs = 86_400_000;
    const rows = (logs ?? []).filter((l) => TRUSTED.has(l.source) && l.grade !== "ungraded");
    const days = Array.from({ length: 7 }, (_, k) => {
      const from = today.getTime() - (6 - k) * dayMs;
      const inDay = rows.filter((l) => l.at >= from && l.at < from + dayMs);
      return inDay.length ? inDay.reduce((s, l) => s + lossOf(l), 0) / inDay.length : null;
    });
    const week = rows.filter((l) => l.at >= today.getTime() - 6 * dayMs);
    const prev = rows.filter((l) => l.at < today.getTime() - 6 * dayMs && l.at >= today.getTime() - 13 * dayMs);
    const mean = (xs: DecisionLog[]): number | null => (xs.length ? xs.reduce((s, l) => s + lossOf(l), 0) / xs.length : null);
    return { days, avg: mean(week), prevAvg: mean(prev) };
  }, [logs]);

  const known = days.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  const W = 260;
  const H = 70;
  const max = Math.max(0.05, ...known.map((p) => p[1])) * 1.15;
  const pt = (i: number, v: number): [number, number] => [10 + (i * (W - 20)) / 6, H - 8 - (v / max) * (H - 16)];
  const path = known.map(([i, v]) => pt(i, v).join(",")).join("L");
  const last = known[known.length - 1];
  const change = avg !== null && prevAvg !== null && prevAvg > 0 ? (avg - prevAvg) / prevAvg : null;

  return (
    <section className="hm-panel hm-trend" data-testid="loss-curve-placeholder">
      <div className="hm-sec-h"><h3>{tr("Avg EV lost per decision", "平均每个决策少赚")}</h3><span>{tr("Last 7 days", "近 7 天")}</span></div>
      {avg === null ? (
        <p className="hm-dim">{tr("Play a few hands or a drill set to see this.", "打几手或做一组快练后显示。")}</p>
      ) : (
        <>
          <div className="hm-big">{avg.toFixed(2)}<small>bb</small></div>
          {known.length < 2 ? <p className="hm-dim" data-testid="loss-curve-data">{tr("One more day of study to see the trend.", "再练一天就能看到走势。")}</p> : (
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" data-testid="loss-curve-data" aria-label={tr("Average EV lost per decision, last 7 days", "近 7 天每个决策平均少赚")}>
              <path d={`M${path}L${pt(last![0], 0)[0]},${H}L${pt(known[0]![0], 0)[0]},${H}Z`} className="hm-area" />
              <path d={`M${path}`} className="hm-line" />
              {last ? <circle cx={pt(last[0], last[1])[0]} cy={pt(last[0], last[1])[1]} r="4" className="hm-dot" /> : null}
            </svg>
          )}
          {change !== null ? (
            <span className={`hm-dim ${change <= 0 ? "is-good" : "is-bad"}`}>{change <= 0 ? tr("Down", "比上周少亏") : tr("Up", "比上周多亏")} {Math.abs(Math.round(change * 100))}%{tr(" vs last week", "")}</span>
          ) : null}
        </>
      )}
    </section>
  );
}

/** 最近几手：底牌 + 输赢，点开直接复盘。 */
function RecentHands({ records, onOpen, onAll }: { records: readonly HandRecord[]; onOpen: (index: number) => void; onAll: () => void }): ReactNode {
  if (records.length === 0) return null;
  return (
    <section className="hm-recent" data-testid="recent-hands">
      <div className="hm-sec-h"><h3>{tr("Recent hands", "最近几手")}</h3><button type="button" className="hm-recent-all" onClick={onAll}>{tr("Review all →", "全部复盘 →")}</button></div>
      <div className="hm-recent-row">
        {records.map((r, i) => {
          const net = heroNet(r) / Math.max(1, r.history.config.bigBlind);
          const cards = r.history.holeCards[r.heroSeat];
          return (
            <button type="button" key={`${r.savedAt}-${r.history.id}`} className="hm-recent-hand" data-testid={`recent-hand-${i}`} onClick={() => onOpen(i)}>
              <span className="pt-cardrow">{cards ? cards.map((c) => <Card key={c} card={c} />) : null}</span>
              <span className={`hm-recent-net ${net > 0 ? "is-up" : net < 0 ? "is-down" : ""}`}>{signedBb(net)}<small>bb</small></span>
              <span className="hm-recent-go">{tr("Review", "复盘")}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
