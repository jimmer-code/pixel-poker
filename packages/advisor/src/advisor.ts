// createAdvisor：策略调度层入口（PLAN 7.1）。
// 每次 advise = 回放公开历史收窄范围（tracker）→ 按层取当前点的 SpotStrategy：
//   L1 翻前表 → L2 翻牌解库 → L3 转/河实时求解 → L4 启发式（兜底）。
// 解库、求解器、场景清单、点评数据全部经 AdvisorDeps 注入（测试用假实现）。
import { cryptoRng, type Rng, type WeightedCombo } from "@pp/evaluator";
import type { Observation, SeatIndex } from "@pp/engine";
import { tr } from "@pp/i18n";
import {
  classifyPreflopSpot,
  getPreflopTable,
  isSyntheticPreflopTable,
  type PreflopSpot,
} from "@pp/strategy";
import {
  loadBetTree,
  loadFlopSolution,
  solve,
  solveSpec,
  startSessionSpec,
  type SolveResult,
} from "@pp/solver";
import {
  heuristicInputFromObservation,
  heuristicSpot,
  loadCoachData,
  spotFromActions,
  spotFromNode,
  spotFromPreflop,
  suggestActionL4,
  type CoachData,
  type SpotContext,
  type SpotStrategy,
} from "@pp/coach";
import {
  createSessionManager,
  trackHand,
  type TrackEnv,
  type TrackLimits,
  type TrackResult,
} from "./tracker";
import { loadScenarios } from "./scenarios";
import {
  rangeStrategyFromNode,
  rangeStrategyFromPreflop,
  repToActualPerm,
} from "./rangeStrategy";
import type {
  Advice,
  Advisor,
  AdvisorDeps,
  FlopSolutionHit,
  RangeStrategy,
  ScenarioSpec,
  SolverLike,
} from "./types";
import type { PreflopTable } from "@pp/strategy";

const DEFAULT_LIMITS = {
  maxMemoryBytes: 1 << 30, // 1 GiB
  maxCombosTotal: 3000,
  scenarioPotTolerance: 0.15,
  scenarioStackTolerance: 0.15,
  equityIterations: 4000,
  solve: {
    targetExploitabilityPct: 0.5,
    maxIterations: 600,
    expandDepth: 2,
    turnMsBudget: 5000,
    riverMsBudget: 800,
    stepBatchIters: 4,
  },
} satisfies { solve: TrackLimits["solve"] } & Omit<TrackLimits, "solve"> & {
  equityIterations: number;
};

interface Resolved {
  solveLib: NonNullable<AdvisorDeps["solveLib"]>;
  solver: SolverLike | null;
  limits: TrackLimits & { equityIterations: number };
  rng: Rng;
  scenarios: ScenarioSpec[] | null;
  coachData: CoachData | null;
}

function dedupe(xs: readonly string[]): string[] {
  return [...new Set(xs)];
}

/** 解库的筹码单位固定为 1bb=100；把当前节点的动作/EV换回实战筹码。 */
function scaleNodeToLive(
  node: NonNullable<TrackResult["node"]>,
  scale: number,
): NonNullable<TrackResult["node"]> {
  return {
    ...node,
    actions: node.actions?.map((action) =>
      action.amount === undefined
        ? action
        : { ...action, amount: Math.max(1, Math.round(action.amount * scale)) },
    ),
    hands: node.hands?.map((hand) => ({
      ...hand,
      evs: hand.evs?.map((ev) => ev * scale),
      ev: hand.ev * scale,
    })),
  };
}

/**
 * 翻前未覆盖局面 → 最近主线表近似：
 * - hero 面对加注但 classify 识别不了（溜入后加注、冷 4bet 等）：当作面对最后加注者的 vs-rfi。
 * - 表仍不存在时逐级放松：vs-5bet→vs-4bet→vs-3bet→vs-rfi→rfi（英雄位置不变、对手取最终加注者）。
 */
function relaxedSpots(spot: PreflopSpot): PreflopSpot[] {
  const hero = spot.hero;
  const rfi: PreflopSpot = { kind: "rfi", hero };
  switch (spot.kind) {
    case "rfi":
      return [spot];
    case "vs-rfi":
      return [spot, rfi];
    case "vs-3bet":
      return [spot, { kind: "vs-rfi", hero, opener: spot.threeBettor }, rfi];
    case "vs-4bet":
      return [
        spot,
        { kind: "vs-3bet", hero, threeBettor: spot.fourBettor },
        { kind: "vs-rfi", hero, opener: spot.fourBettor },
        rfi,
      ];
    case "vs-5bet":
      return [
        spot,
        { kind: "vs-4bet", hero, fourBettor: spot.fiveBettor },
        { kind: "vs-3bet", hero, threeBettor: spot.fiveBettor },
        { kind: "vs-rfi", hero, opener: spot.fiveBettor },
        rfi,
      ];
  }
}

/** classifyPreflopSpot 返回 null 时给兜底局面（limp 底池→rfi；面对加注→对最后加注者 vs-rfi）。 */
function approximatePreflopSpot(
  obs: Observation,
  track: TrackResult,
): PreflopSpot | null {
  if (!track.positions) return null;
  const heroPos = track.positions.get(obs.seat);
  if (!heroPos) return null;
  if (track.lastRaiser === null || track.preflopRaises === 0) {
    return { kind: "rfi", hero: heroPos };
  }
  const opener = track.positions.get(track.lastRaiser);
  return opener ? { kind: "vs-rfi", hero: heroPos, opener } : null;
}

function preflopFallbackRuleOfThumb(): string {
  return tr(
    "This spot isn't in the solver library — rule of thumb: fold most weak hands facing a raise, call playable hands in position, and raise mostly strong value hands.",
    "这个局面不在解库里——经验参考：面对加注时多数弱牌弃牌，有位置时跟注可打的牌，加注以强价值牌为主。",
  );
}

/**
 * 翻前未覆盖局面的兜底（T-31 返工 1）：
 * 1) 先走 coach 的 L4 翻前具体规则（冷面对 3bet、溜入表、多人加注战收紧）；
 * 2) 若只命中 pf-base-fold 固定兜底 → 明确标 fallback: true（不伪装 GTO 频率、不评级）；
 * 3) 具体规则一条都没命中（如配置缺失）→ 旧的「最近主线表近似」；
 * 4) 表也没有 → 固定兜底并标 fallback: true。
 */
async function preflopFallback(
  obs: Observation,
  track: TrackResult,
  ctx: SpotContext,
  notes: string[],
  coach: CoachData,
  rng: Rng,
  iterations: number | undefined,
): Promise<SpotStrategy> {
  const input = heuristicInputFromObservation(obs, track.ranges, rng, { iterations });
  const l4 = suggestActionL4(input, coach.heuristics, coach.reasons);
  const hasSpecificPreflopRule = l4.firedRules.some(
    (id) => id.startsWith("pf-") && !id.startsWith("pf-base-"),
  );
  if (hasSpecificPreflopRule) {
    notes.push(tr("Preflop spot not covered: L4 preflop heuristic", "翻前未覆盖线：L4 翻前启发式"));
    const sp = heuristicSpot(l4, ctx);
    return {
      ...sp,
      approximate: true,
      approximations: [...sp.approximations, tr("Preflop heuristic", "翻前启发式")],
    };
  }
  if (l4.firedRules.includes("pf-base-fold")) {
    notes.push(tr("No preflop chart available: fixed fallback", "翻前无可用范围表：固定兜底频率"));
    return heuristicSpot(l4, ctx);
  }
  const hole = obs.holeCards!;
  const guess = approximatePreflopSpot(obs, track);
  if (guess) {
    for (const s of relaxedSpots(guess)) {
      const sp = spotFromPreflop(s, hole, ctx);
      if (sp) {
        notes.push(tr("Preflop spot not covered: approximated from closest standard chart", "翻前未覆盖线：按最近主线表近似"));
        return {
          ...sp,
          source: "L4",
          approximate: true,
          approximations: [
            tr("Heuristic", "启发式"),
            tr("Preflop not covered: closest standard chart", "翻前未覆盖：按最近主线表近似"),
          ],
        };
      }
    }
  }
  notes.push(tr("No preflop chart available: fixed fallback", "翻前无可用范围表：固定兜底频率"));
  return spotFromActions(
    "L4",
    [
      { action: { kind: "fold" }, freq: 0.8, ev: null },
      { action: { kind: "call" }, freq: 0.15, ev: null },
      { action: { kind: "raise" }, freq: 0.05, ev: null },
    ],
    ctx,
    {
      approximations: [
        tr("Heuristic", "启发式"),
        tr("Preflop not covered: fixed fallback", "翻前未覆盖：固定兜底"),
      ],
      fallback: true,
    },
  );
}

/**
 * 建一个策略调度器。deps 全可注入：
 * - solveLib 缺省 = @pp/solver loadFlopSolution（配 deps.solveLibOptions）；
 * - solver 缺省 = @pp/solver solve/solveSpec；传 null 表示本部署不跑实时求解
 *   （PLAN 9.3：服务端只读解库，不跑 solver）；
 * - scenarios 缺省读 data/scenarios/6max-100bb.yaml；
 * - coachData 缺省 loadCoachData()（L4 规则表 + 理由表）。
 */
export function createAdvisor(deps: AdvisorDeps = {}): Advisor {
  const resolved: Resolved = {
    solveLib: deps.solveLib ?? {
      load: (id, flop) => loadFlopSolution(id, flop, deps.solveLibOptions),
    },
    solver:
      deps.solver === undefined
        ? { solve, solveSpec, startSession: startSessionSpec }
        : deps.solver,
    limits: {
      maxMemoryBytes: deps.limits?.maxMemoryBytes ?? DEFAULT_LIMITS.maxMemoryBytes,
      maxCombosTotal: deps.limits?.maxCombosTotal ?? DEFAULT_LIMITS.maxCombosTotal,
      scenarioPotTolerance:
        deps.limits?.scenarioPotTolerance ?? DEFAULT_LIMITS.scenarioPotTolerance,
      scenarioStackTolerance:
        deps.limits?.scenarioStackTolerance ?? DEFAULT_LIMITS.scenarioStackTolerance,
      solve: { ...DEFAULT_LIMITS.solve, ...deps.limits?.solve },
      equityIterations: deps.limits?.equityIterations ?? DEFAULT_LIMITS.equityIterations,
    },
    rng: deps.rng ?? cryptoRng(),
    scenarios: deps.scenarios ?? null,
    coachData: deps.coachData ?? null,
  };

  const libCache = new Map<string, Promise<FlopSolutionHit>>();
  const solveCache = new Map<string, Promise<SolveResult>>();
  // 渐进求解会话（T-19）：同手同街同输入只开一个，后台泵持续迭代，换手释放。
  const sessions = createSessionManager({
    batchIters: resolved.limits.solve.stepBatchIters,
  });
  let lastHandId: number | null = null;
  let coachP: Promise<CoachData> | null = null;
  let scenariosP: Promise<ScenarioSpec[]> | null = null;

  const ensureScenarios = () => {
    if (resolved.scenarios) return Promise.resolve(resolved.scenarios);
    scenariosP ??= loadScenarios();
    return scenariosP;
  };
  const ensureCoach = () => {
    if (resolved.coachData) return Promise.resolve(resolved.coachData);
    coachP ??= loadCoachData();
    return coachP;
  };
  const envFor = (scenarios: ScenarioSpec[]): TrackEnv => ({
    solveLib: resolved.solveLib,
    solver: resolved.solver,
    scenarios,
    limits: resolved.limits,
    libCache,
    solveCache,
    sessions,
    loadBetTree,
  });
  const bumpHand = (handId: number) => {
    if (handId !== lastHandId) {
      lastHandId = handId;
      solveCache.clear(); // 子博弈求解只在本手内有效
      sessions.disposeAll(); // 上一手的求解会话全部释放
      // 解库实体由 Node 端共享 LRU 持有；advisor 只保留本手的 Promise 引用，
      // 避免每个房间把已经被共享 LRU 淘汰的解继续挂住。
      libCache.clear();
    }
  };

  const l4Postflop = async (
    obs: Observation,
    track: TrackResult,
    ctx: SpotContext,
  ): Promise<SpotStrategy> => {
    const cd = await ensureCoach();
    const input = heuristicInputFromObservation(obs, track.ranges, resolved.rng, {
      iterations: resolved.limits.equityIterations,
    });
    return heuristicSpot(suggestActionL4(input, cd.heuristics, cd.reasons), ctx);
  };

  const advise = async (obs: Observation, heroSeat: SeatIndex = obs.seat): Promise<Advice> => {
    const t0 = performance.now();
    if (heroSeat !== obs.seat) {
      throw new Error(
        tr(
          "advise: obs is not from heroSeat perspective (fairness: only evaluate hero's side)",
          "advise: obs 不是 heroSeat 视角（公平性：只评自己这一侧）",
        ),
      );
    }
    if (obs.toAct !== heroSeat || !obs.legal) {
      throw new Error(tr("advise: not this seat's turn to act", "advise: 当前不是该座位的决策点"));
    }
    if (!obs.holeCards) {
      throw new Error(tr("advise: this seat has no hole cards", "advise: 该座位本手无底牌"));
    }
    bumpHand(obs.handId);

    const track = await trackHand(obs, envFor(await ensureScenarios()));
    const ctx: SpotContext = { pot: obs.pot, bigBlind: obs.bigBlind };
    const notes: string[] = [...track.notes];
    let spot: SpotStrategy | null = null;
    let preflopTable: PreflopTable | null = null;

    if (obs.street === "preflop") {
      const ps = classifyPreflopSpot(obs);
      if (ps) {
        spot = spotFromPreflop(ps, obs.holeCards, ctx);
        // 查询层合成兜底表（上游缺该线，如 BTN vs UTG/CO 的 4bet 全下）：
        // 频率是合成近似值，必须在 Advice 里明确可辨识。
        const table = spot ? getPreflopTable(ps) : null;
        preflopTable = table;
        if (spot && table && isSyntheticPreflopTable(table)) {
          spot = {
            ...spot,
            approximate: true,
            approximations: [
              ...spot.approximations,
              tr(
                "All-in chart missing upstream: frequencies are synthesized approximation",
                "上游缺该线的全下表：频率为查询层合成近似",
              ),
            ],
          };
        }
      }
      if (!spot) {
        spot = await preflopFallback(
          obs,
          track,
          ctx,
          notes,
          await ensureCoach(),
          resolved.rng,
          resolved.limits.equityIterations,
        );
      }
    } else {
      const heroSide =
        track.oopSeat === heroSeat ? "oop" : track.ipSeat === heroSeat ? "ip" : null;
      const nodeReady =
        track.node !== null &&
        track.node.kind === "decision" &&
        track.node.player === heroSide &&
        track.heroHandName !== null;
      if (!track.headsUp) {
        notes.push(tr("Multiway pot: heuristic fallback", "多人底池：启发式兜底"));
      } else if (!track.scenario) {
        notes.push(tr("Spot/stack/scenario not in solver library: heuristic fallback", "解库未覆盖该线/深度/场景：启发式兜底"));
      } else if (obs.street === "flop") {
        if (nodeReady) {
          const approx: string[] = [];
          if (track.libHit && !track.libHit.exact) approx.push(tr("Approximated flop", "近似翻牌"));
          try {
            spot = spotFromNode(
              scaleNodeToLive(track.node!, obs.bigBlind / 100),
              track.heroHandName!,
              ctx,
              {
                source: "L2",
                approximations: approx,
              },
            );
          } catch {
            notes.push(tr("Hand not in solved range: heuristic fallback", "手牌不在解库范围：启发式兜底"));
          }
        } else {
          notes.push(tr("Decision point not covered by solver tree: heuristic fallback", "解库树未覆盖当前决策点：启发式兜底"));
        }
      } else if (nodeReady) {
        try {
          spot = spotFromNode(track.node!, track.heroHandName!, ctx, {
            source: "L3",
            approximations: [],
          });
        } catch {
          notes.push(tr("Hand not in solved range: heuristic fallback", "手牌不在求解范围：启发式兜底"));
        }
      } else {
        notes.push(
          track.solveGated ??
            tr("Decision point not covered by solve tree: heuristic fallback", "求解树未覆盖当前决策点：启发式兜底"),
        );
      }
      if (!spot) spot = await l4Postflop(obs, track, ctx);
    }

    // T-28：行动方整段范围的逐组合策略（HUD 热力图/范围对比/复盘用；L4 省略）。
    let rangeStrategy: RangeStrategy | undefined;
    if (spot.source === "L1" && preflopTable) {
      rangeStrategy = rangeStrategyFromPreflop(preflopTable, spot);
    } else if (
      (spot.source === "L2" || spot.source === "L3") &&
      track.node?.kind === "decision" &&
      (track.node.hands?.length ?? 0) > 0
    ) {
      rangeStrategy = rangeStrategyFromNode(track.node, spot, {
        repSuit: track.nodeSuit === "rep",
        perm:
          track.nodeSuit === "rep" && track.libHit
            ? repToActualPerm(track.libHit.flop, obs.board.slice(0, 3))
            : undefined,
        actingRange: track.ranges.get(heroSeat) ?? [],
        valueScale: spot.source === "L2" ? obs.bigBlind / 100 : 1,
      });
    }

    if (track.offGtoLine) {
      notes.push(
        tr(
          "Line deviated from GTO tree; ranges and frequencies are approximate",
          "行动线偏离 GTO 主线，范围与频率为近似",
        ),
      );
    }
    const approximations = dedupe([...spot.approximations, ...notes]);
    const ranges: Record<SeatIndex, WeightedCombo[]> = {};
    for (const [seat, r] of track.ranges) ranges[seat] = r;
    return {
      spot,
      layer: spot.source,
      approx: spot.approximate || track.offGtoLine || approximations.length > 0,
      approximations,
      ...(spot.fallback ? { fallback: true, ruleOfThumb: preflopFallbackRuleOfThumb() } : {}),
      offGtoLine: track.offGtoLine,
      ranges,
      ...(rangeStrategy ? { rangeStrategy } : {}),
      ...(track.solve
        ? {
            exploitabilityPct: track.solve.exploitabilityPct,
            iterations: track.solve.iterations,
          }
        : {}),
      ...(track.scenario ? { scenarioId: track.scenario.id } : {}),
      headsUp: track.headsUp,
      libHit: track.libHit !== null,
      timing: { totalMs: performance.now() - t0, solveMs: track.solveMs },
    };
  };

  return {
    advise,
    /** 预热：一手牌发下后即调用，把本手会用到的解库/子博弈求解先跑起来。尽力而为。 */
    prewarm(obs: Observation): void {
      bumpHand(obs.handId);
      void ensureScenarios()
        .then((sc) => trackHand(obs, envFor(sc)))
        .catch(() => {});
    },
    dispose(): void {
      sessions.disposeAll();
      solveCache.clear();
      libCache.clear();
    },
  };
}
