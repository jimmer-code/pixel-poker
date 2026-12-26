// 翻前题的位置图：6 人桌六个座位围成一圈，标出「你」和对手的行动。
// 数据只来自题目 meta.spot（例如 "vs-rfi|BB|BTN"），不猜题面。
import type { ReactNode } from "react";
import type { Drill } from "@pp/drills";
import { tr } from "../../i18n";

const SEATS = [
  { pos: "UTG", x: 50, y: 2 },
  { pos: "HJ", x: 84, y: 17 },
  { pos: "CO", x: 94, y: 53 },
  { pos: "BTN", x: 68, y: 85 },
  { pos: "SB", x: 28, y: 87 },
  { pos: "BB", x: 5, y: 53 },
] as const;

const POS_CN: Record<string, string> = {
  UTG: "枪口",
  HJ: "劫持",
  CO: "关位",
  BTN: "按钮",
  SB: "小盲",
  BB: "大盲",
};

const POS_EN: Record<string, string> = {
  UTG: "Under the gun",
  HJ: "Hijack",
  CO: "Cutoff",
  BTN: "Button",
  SB: "Small blind",
  BB: "Big blind",
};

function posShortLabel(pos: string): string {
  return tr(POS_EN[pos] ?? pos, POS_CN[pos] ?? pos);
}

interface SpotInfo {
  kind: string;
  hero: string | null;
  actor: string | null;
  actorLabel: string;
}

function parseSpot(raw: string): SpotInfo {
  const [kind = "", hero = "", other = ""] = raw.split("|");
  if (kind === "vs-rfi") return { kind, hero, actor: other, actorLabel: tr("Open", "开池") };
  if (kind === "vs-3bet") return { kind, hero, actor: other, actorLabel: tr("3-bet", "3bet") };
  if (kind === "vs-4bet") return { kind, hero, actor: other, actorLabel: tr("4-bet", "4bet") };
  return { kind: "rfi", hero, actor: null, actorLabel: "" };
}

export function PreflopDiagram({ drill }: { drill: Drill }): ReactNode {
  const spot = parseSpot(typeof drill.meta["spot"] === "string" ? drill.meta["spot"] : "");
  const hand = typeof drill.meta["hand"] === "string" ? drill.meta["hand"] : "";
  const suffix = hand.length === 2 ? tr("Pocket pair", "对子") : hand.endsWith("s") ? tr("Suited", "同花") : tr("Offsuit", "不同花");
  return (
    <div className="learn-preflop">
      <div className="learn-pos-wrap" aria-label={tr("6-max position chart", "6 人桌位置图")}>
        <div className="learn-pos-felt">
          <span className="learn-pos-felt-label">6-MAX · 100bb</span>
        </div>
        {SEATS.map((s) => {
          const isHero = s.pos === spot.hero;
          const isActor = s.pos === spot.actor;
          return (
            <div
              key={s.pos}
              className={`learn-pos-seat${isHero ? " hero" : ""}${isActor ? " actor" : ""}`}
              style={{ left: `${s.x}%`, top: `${s.y}%` }}
            >
              <span className="learn-pos-name">
                {s.pos}
                <small>{posShortLabel(s.pos)}</small>
              </span>
              {isHero ? <span className="learn-pos-tag hero">{tr("You", "你")}</span> : null}
              {isActor ? <span className="learn-pos-tag actor">{spot.actorLabel}</span> : null}
            </div>
          );
        })}
      </div>
      <div className="learn-hand-box">
        <span className="learn-hand-kicker">{tr("Your hand", "你的手牌")}</span>
        <b className="learn-hand-label">{hand || "??"}</b>
        <span className="learn-hand-note">{suffix}</span>
      </div>
    </div>
  );
}
