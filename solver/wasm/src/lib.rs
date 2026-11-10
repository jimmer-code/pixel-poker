//! WASM 入口：一次性 `solve` + 渐进求解会话 `SolverSession`（step/snapshot/dispose）。
//! 单线程构建（无 rayon/SharedArrayBuffer），耗时由 JS 侧测量填入 ms。
//!
//! 会话实现说明：solver/core 的 build_game / extract_node 是私有函数（该 crate 被冻结、
//! 与 InstaBox 解库跑同一份代码），这里复制同口径实现；与 core 的逻辑改动需保持同步。
//! 与 core 的差异只有一个：快照在局面未 finalize 时也能取——此时只填策略频率、evs 留空
//! （expected_values* 要求 State::Solved），收敛 finalize 后快照带完整 EV。

use pp_solver_core::{
    expected_storage, ActionOut, BoardInput, HandOut, NodeOut, SolveOutput, SolveSpec,
};
use postflop_solver::*;
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn solve(input_json: &str) -> Result<String, JsValue> {
    let spec: pp_solver_core::SolveSpec =
        serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let out = pp_solver_core::solve(&spec).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&out).map_err(|e| JsValue::from_str(&e.to_string()))
}

// ── 与 solver/core 私有实现同口径的建树辅助（该 crate 冻结，这里复制）──

/// 解析 board：返回 (flop, turn, river, initial_state)。同 core::parse_board。
fn parse_board(board: &BoardInput) -> Result<([Card; 3], Card, Card, BoardState), String> {
    // BoardInput::cards() 是私有的，这里按两个公开 variant 重写同一份逻辑。
    let cards = match board {
        BoardInput::Text(s) => {
            let s: String = s.chars().filter(|c| !c.is_whitespace() && *c != ',').collect();
            if s.len() % 2 != 0 {
                Vec::new()
            } else {
                (0..s.len())
                    .step_by(2)
                    .map(|i| s[i..i + 2].to_string())
                    .collect()
            }
        }
        BoardInput::List(v) => v.clone(),
    };
    for c in &cards {
        card_from_str(c)?;
    }
    match cards.len() {
        3 => Ok((flop_from_str(&cards.concat())?, NOT_DEALT, NOT_DEALT, BoardState::Flop)),
        4 => Ok((
            flop_from_str(&cards[..3].concat())?,
            card_from_str(&cards[3])?,
            NOT_DEALT,
            BoardState::Turn,
        )),
        5 => Ok((
            flop_from_str(&cards[..3].concat())?,
            card_from_str(&cards[3])?,
            card_from_str(&cards[4])?,
            BoardState::River,
        )),
        n => Err(format!("board must have 3, 4 or 5 cards, got {n}")),
    }
}

/// 同 core::tree_config。
fn tree_config(spec: &SolveSpec, state: BoardState) -> Result<TreeConfig, String> {
    let bt = &spec.bet_tree;
    let flop = BetSizeOptions::try_from((bt.flop.bet.as_str(), bt.flop.raise.as_str()))?;
    let turn = BetSizeOptions::try_from((bt.turn.bet.as_str(), bt.turn.raise.as_str()))?;
    let river = BetSizeOptions::try_from((bt.river.bet.as_str(), bt.river.raise.as_str()))?;
    let turn_donk = bt
        .turn_donk
        .as_deref()
        .map(DonkSizeOptions::try_from)
        .transpose()?;
    let river_donk = bt
        .river_donk
        .as_deref()
        .map(DonkSizeOptions::try_from)
        .transpose()?;
    Ok(TreeConfig {
        initial_state: state,
        starting_pot: spec.pot,
        effective_stack: spec.effective_stack,
        rake_rate: 0.0,
        rake_cap: 0.0,
        flop_bet_sizes: [flop.clone(), flop],
        turn_bet_sizes: [turn.clone(), turn],
        river_bet_sizes: [river.clone(), river],
        turn_donk_sizes: turn_donk,
        river_donk_sizes: river_donk,
        add_allin_threshold: bt.add_allin_threshold,
        force_allin_threshold: bt.force_allin_threshold,
        merging_threshold: bt.merging_threshold,
    })
}

/// 同 core::build_game：建树 + 初始化，不分配求解存储。
fn build_game(spec: &SolveSpec) -> Result<PostFlopGame, String> {
    let (flop, turn, river, state) = parse_board(&spec.board)?;
    let card_config = CardConfig {
        range: [
            spec.oop_range.parse().map_err(|e: String| e)?,
            spec.ip_range.parse().map_err(|e: String| e)?,
        ],
        flop,
        turn,
        river,
    };
    let action_tree = ActionTree::new(tree_config(spec, state)?)?;
    PostFlopGame::with_config(card_config, action_tree)
}

/// 同 core::action_out。
fn action_out(a: Action) -> ActionOut {
    match a {
        Action::Fold => ActionOut { kind: "fold", amount: None, card: None },
        Action::Check => ActionOut { kind: "check", amount: None, card: None },
        Action::Call => ActionOut { kind: "call", amount: None, card: None },
        Action::Bet(n) => ActionOut { kind: "bet", amount: Some(n), card: None },
        Action::Raise(n) => ActionOut { kind: "raise", amount: Some(n), card: None },
        Action::AllIn(n) => ActionOut { kind: "allin", amount: Some(n), card: None },
        Action::Chance(c) => ActionOut {
            kind: "chance",
            amount: None,
            card: card_to_string(c).ok(),
        },
        Action::None => ActionOut { kind: "none", amount: None, card: None },
    }
}

/// 同 core::extract_node，但 with_evs=false 时只填频率（evs 空、ev 0）。
/// expected_values_detail / expected_values 要求 State::Solved（finalize 之后）。
fn snapshot_node(
    game: &mut PostFlopGame,
    depth: usize,
    with_evs: bool,
) -> Result<NodeOut, String> {
    if game.is_terminal_node() {
        return Ok(NodeOut {
            kind: "terminal",
            player: None,
            actions: Vec::new(),
            hands: Vec::new(),
            possible_cards: None,
            children: Vec::new(),
        });
    }
    if game.is_chance_node() {
        return Ok(NodeOut {
            kind: "chance",
            player: None,
            actions: Vec::new(),
            hands: Vec::new(),
            possible_cards: Some(game.possible_cards().count_ones()),
            children: Vec::new(),
        });
    }

    let player = game.current_player();
    let actions = game.available_actions();
    let num_actions = actions.len();
    let strategy = game.strategy();

    game.cache_normalized_weights();
    let ev_detail = with_evs.then(|| game.expected_values_detail(player));
    let ev_total = with_evs.then(|| game.expected_values(player));
    let hands = holes_to_strings(game.private_cards(player))?;
    let num_hands = hands.len();

    let hand_outs = (0..num_hands)
        .map(|h| HandOut {
            hand: hands[h].clone(),
            freqs: (0..num_actions).map(|a| strategy[a * num_hands + h]).collect(),
            evs: ev_detail
                .as_ref()
                .map(|d| (0..num_actions).map(|a| d[a * num_hands + h]).collect())
                .unwrap_or_default(),
            ev: ev_total.as_ref().map(|t| t[h]).unwrap_or(0.0),
        })
        .collect();

    let mut children = Vec::new();
    if depth > 0 {
        let history = game.history().to_vec();
        for action in 0..num_actions {
            game.play(action);
            children.push(snapshot_node(game, depth - 1, with_evs)?);
            game.back_to_root();
            game.apply_history(&history);
        }
    }

    Ok(NodeOut {
        kind: "decision",
        player: Some(if player == 0 { "oop" } else { "ip" }),
        actions: actions.iter().map(|a| action_out(*a)).collect(),
        hands: hand_outs,
        possible_cards: None,
        children,
    })
}

// ── 渐进求解会话 ──

/// step() 返回的会话状态。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStatus {
    iterations: u32,
    /// 当前可剥削度（筹码）。
    exploitability: f32,
    /// 当前可剥削度（底池百分比）。
    exploitability_pct: f32,
    /// 已达到目标可剥削度或迭代上限（不再继续 step）。
    converged: bool,
}

/// 渐进求解会话：分步迭代、随时取当前策略快照、可提前释放内存。
/// JS 侧用法：`new SolverSession(specJson)` → 反复 `step(n)` → `snapshot()` → `dispose()`。
#[wasm_bindgen]
pub struct SolverSession {
    game: Option<PostFlopGame>,
    pot: i32,
    max_iterations: u32,
    expand_depth: usize,
    /// 目标可剥削度（筹码）；None = 只受 max_iterations 限制。
    target: Option<f32>,
    mem_bytes: u64,
    iterations: u32,
    exploitability: f32,
    converged: bool,
    finalized: bool,
}

#[wasm_bindgen]
impl SolverSession {
    /// 建局 + 分配求解存储（同 solve 前半段）。
    #[wasm_bindgen(constructor)]
    pub fn new(input_json: &str) -> Result<SolverSession, JsValue> {
        let spec: SolveSpec =
            serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut game = build_game(&spec).map_err(|e| JsValue::from_str(&e))?;
        let mem_bytes = expected_storage(&spec, game.memory_usage());
        game.allocate_memory(spec.compression);
        let target = spec
            .target_exploitability_pct
            .map(|pct| spec.pot as f32 * (pct / 100.0) as f32);
        let exploitability = compute_exploitability(&game);
        let converged = target.is_some_and(|t| exploitability <= t) || spec.max_iterations == 0;
        Ok(SolverSession {
            game: Some(game),
            pot: spec.pot,
            max_iterations: spec.max_iterations,
            expand_depth: spec.expand_depth,
            target,
            mem_bytes,
            iterations: 0,
            exploitability,
            converged,
            finalized: false,
        })
    }

    fn status(&self) -> SessionStatus {
        SessionStatus {
            iterations: self.iterations,
            exploitability: self.exploitability,
            exploitability_pct: self.exploitability / self.pot as f32 * 100.0,
            converged: self.converged,
        }
    }

    /// 跑至多 iters 次迭代（达到目标/上限会提前停），返回当前状态 JSON。
    /// 收敛时顺带 finalize（之后快照带完整 EV；finalize 后 solve_step 不能再跑）。
    pub fn step(&mut self, iters: u32) -> Result<String, JsValue> {
        let game = self
            .game
            .as_mut()
            .ok_or_else(|| JsValue::from_str("session 已 dispose"))?;
        if !self.finalized {
            for _ in 0..iters {
                if self.converged || self.iterations >= self.max_iterations {
                    break;
                }
                solve_step(game, self.iterations);
                self.iterations += 1;
            }
            self.exploitability = compute_exploitability(game);
            if self.target.is_some_and(|t| self.exploitability <= t)
                || self.iterations >= self.max_iterations
            {
                self.converged = true;
            }
            if self.converged {
                finalize(game);
                self.finalized = true;
            }
        }
        serde_json::to_string(&self.status()).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// 当前策略快照（SolveOutput JSON）。
    /// 未收敛（未 finalize）时 hands 的 evs 为空、ev 为 0——此时只能取到频率。
    pub fn snapshot(&mut self) -> Result<String, JsValue> {
        let game = self
            .game
            .as_mut()
            .ok_or_else(|| JsValue::from_str("session 已 dispose"))?;
        let oop_hands = holes_to_strings(game.private_cards(0))
            .map_err(|e| JsValue::from_str(&e))?;
        let ip_hands = holes_to_strings(game.private_cards(1))
            .map_err(|e| JsValue::from_str(&e))?;
        let root = snapshot_node(game, self.expand_depth, self.finalized)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&SolveOutput {
            exploitability: self.exploitability,
            exploitability_pct: self.exploitability / self.pot as f32 * 100.0,
            iterations: self.iterations,
            memory_bytes: self.mem_bytes,
            ms: 0.0,
            oop_hands,
            ip_hands,
            root,
        })
        .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// 立即释放求解存储；之后 step/snapshot 报错。
    pub fn dispose(&mut self) {
        self.game = None;
    }
}
