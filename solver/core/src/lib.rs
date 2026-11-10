//! pixel-poker 对 postflop-solver 的薄封装：规格解析、求解循环、结果导出。
//! 批量 CLI（solver/batch）与 WASM 封装（solver/wasm）共用本 crate，保证两边一致。

use postflop_solver::*;
use serde::{Deserialize, Serialize};

pub mod libfile;

/// 一条街的下注/加注尺度描述（语法同 `BetSizeOptions::try_from`）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct StreetSizes {
    pub bet: String,
    #[serde(default)]
    pub raise: String,
}

/// 下注树配置（对应 `data/bet-trees/*.yaml` 的字段）。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BetTreeSpec {
    pub flop: StreetSizes,
    pub turn: StreetSizes,
    pub river: StreetSizes,
    #[serde(default)]
    pub turn_donk: Option<String>,
    #[serde(default)]
    pub river_donk: Option<String>,
    #[serde(default)]
    pub add_allin_threshold: f64,
    #[serde(default)]
    pub force_allin_threshold: f64,
    #[serde(default)]
    pub merging_threshold: f64,
}

/// 公共牌：字符串（"Td9d6hQc"）或数组（["Td","9d","6h","Qc"]），3–5 张。
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum BoardInput {
    Text(String),
    List(Vec<String>),
}

impl BoardInput {
    fn cards(&self) -> Vec<String> {
        match self {
            Self::Text(s) => {
                let s: String = s.chars().filter(|c| !c.is_whitespace() && *c != ',').collect();
                if s.len() % 2 != 0 {
                    return Vec::new();
                }
                (0..s.len())
                    .step_by(2)
                    .map(|i| s[i..i + 2].to_string())
                    .collect()
            }
            Self::List(v) => v.clone(),
        }
    }
}

/// 一次求解的完整输入（JSON/YAML 字段均为 camelCase）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveSpec {
    /// OOP（进攻方/先行动）范围字符串，PioSOLVER 格式，如 "66+,A8s+"。
    pub oop_range: String,
    /// IP（防守方）范围字符串。
    pub ip_range: String,
    /// 公共牌 3/4/5 张：决定初始局面是翻牌/转牌/河牌。
    pub board: BoardInput,
    /// 进入该街时的底池（整数筹码）。
    pub pot: i32,
    /// 有效筹码。
    pub effective_stack: i32,
    /// 下注树（YAML 解析后内联传入）。
    pub bet_tree: BetTreeSpec,
    /// 目标可剥削度，占底池的百分比；缺省表示跑满 maxIterations。
    pub target_exploitability_pct: Option<f64>,
    /// 最大迭代数（默认 1000）。
    #[serde(default = "default_max_iterations")]
    pub max_iterations: u32,
    /// 结果里子节点展开层数（默认 1：根节点 + 第一层回应）。
    #[serde(default = "default_expand_depth")]
    pub expand_depth: usize,
    /// 用 16-bit 整数压缩节点内存（默认 false，32-bit float）。
    #[serde(default)]
    pub compression: bool,
}

fn default_max_iterations() -> u32 {
    1000
}
fn default_expand_depth() -> usize {
    1
}

/// 单个动作（JSON：`{"kind":"bet","amount":66}`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionOut {
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card: Option<String>,
}

/// 某手牌在决策节点上的动作频率与 EV。
#[derive(Debug, Clone, Serialize)]
pub struct HandOut {
    /// 底牌字符串，如 "AsKh"（solver 内部的组合顺序）。
    pub hand: String,
    /// 每个动作的频率（0..1），与 `actions` 对齐。
    pub freqs: Vec<f32>,
    /// 每个动作的 EV（筹码），与 `actions` 对齐。
    pub evs: Vec<f32>,
    /// 混合策略下的总 EV。
    pub ev: f32,
}

/// 博弈树节点策略。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeOut {
    /// "decision" | "chance" | "terminal"
    pub kind: &'static str,
    /// 决策节点上的行动方："oop" | "ip"。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub player: Option<&'static str>,
    /// 可用动作列表。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<ActionOut>,
    /// 每个组合的频率与 EV（仅决策节点）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hands: Vec<HandOut>,
    /// 机会节点上还可能出现的发牌数。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub possible_cards: Option<u32>,
    /// 与 `actions` 对齐的子节点（只展开到 expand_depth 层）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<NodeOut>,
}

/// 求解结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveOutput {
    /// 最终可剥削度（筹码）。
    pub exploitability: f32,
    /// 最终可剥削度（底池百分比）。
    pub exploitability_pct: f32,
    /// 实际迭代次数。
    pub iterations: u32,
    /// 内存占用估计（字节，未压缩/压缩按 compression 而定）。
    pub memory_bytes: u64,
    /// 耗时毫秒（由调用方填，本 crate 不依赖时钟）。
    pub ms: f64,
    /// OOP / IP 各有多少组合（顺序即 hands 里的顺序来源）。
    pub oop_hands: Vec<String>,
    pub ip_hands: Vec<String>,
    pub root: NodeOut,
}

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

/// 解析 board：返回 (flop, turn, river, initial_state)。
fn parse_board(board: &BoardInput) -> Result<([Card; 3], Card, Card, BoardState), String> {
    let cards = board.cards();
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

/// 按 spec 构建局面（含整棵动作树），但不分配求解存储。
/// 建树本身随树大小消耗内存与时间；大规格建议先小规模试探。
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

/// 分配求解存储前的内存预估：(未压缩, 压缩) 字节。
/// 与 `solve` 实际分配一致（`allocate_memory(spec.compression)` 取其一）。
pub fn estimate_memory(spec: &SolveSpec) -> Result<(u64, u64), String> {
    let game = build_game(spec)?;
    Ok(game.memory_usage())
}

/// spec 实际将分配的求解存储字节数（按 compression 取对应估计）。
pub fn expected_storage(spec: &SolveSpec, mem: (u64, u64)) -> u64 {
    if spec.compression {
        mem.1
    } else {
        mem.0
    }
}

/// 求解并提取结果。`ms` 由调用方填。
pub fn solve(spec: &SolveSpec) -> Result<SolveOutput, String> {
    solve_with_progress(spec, &mut |_, _| {})
}

/// 同上，但每 10 次迭代回调一次 (iterations, exploitability)，供 CLI 打进度。
pub fn solve_with_progress(
    spec: &SolveSpec,
    progress: &mut dyn FnMut(u32, f32),
) -> Result<SolveOutput, String> {
    let mut game = build_game(spec)?;
    let mem = expected_storage(spec, game.memory_usage());
    game.allocate_memory(spec.compression);

    let target = spec
        .target_exploitability_pct
        .map(|pct| spec.pot as f32 * (pct / 100.0) as f32);

    // compute_exploitability 本身就是一次全树遍历，检查频率随 max_iterations 自适应
    // （约 50 次上限）；没设目标时中途不算，只在收尾算一次用于报告。
    let check_interval = (spec.max_iterations / 50).clamp(10, 100);
    let mut iterations = 0u32;
    let mut exploitability = f32::MAX;
    if target.is_some() {
        exploitability = compute_exploitability(&game);
    }
    while iterations < spec.max_iterations {
        if let Some(t) = target {
            if exploitability <= t {
                break;
            }
        }
        solve_step(&game, iterations);
        iterations += 1;
        if target.is_some() && (iterations % check_interval == 0 || iterations == spec.max_iterations)
        {
            exploitability = compute_exploitability(&game);
            progress(iterations, exploitability);
        }
    }
    exploitability = compute_exploitability(&game);
    finalize(&mut game);

    let oop_hands = holes_to_strings(game.private_cards(0))?;
    let ip_hands = holes_to_strings(game.private_cards(1))?;
    let root = extract_node(&mut game, spec.expand_depth)?;

    Ok(SolveOutput {
        exploitability,
        exploitability_pct: exploitability / spec.pot as f32 * 100.0,
        iterations,
        memory_bytes: mem,
        ms: 0.0,
        oop_hands,
        ip_hands,
        root,
    })
}

/// 提取当前节点（及展开深度内的子节点）的策略与 EV。
fn extract_node(game: &mut PostFlopGame, depth: usize) -> Result<NodeOut, String> {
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
    let ev_detail = game.expected_values_detail(player);
    let ev_total = game.expected_values(player);
    let hands = holes_to_strings(game.private_cards(player))?;
    let num_hands = hands.len();

    let hand_outs = (0..num_hands)
        .map(|h| HandOut {
            hand: hands[h].clone(),
            freqs: (0..num_actions).map(|a| strategy[a * num_hands + h]).collect(),
            evs: (0..num_actions).map(|a| ev_detail[a * num_hands + h]).collect(),
            ev: ev_total[h],
        })
        .collect();

    let mut children = Vec::new();
    if depth > 0 {
        let history = game.history().to_vec();
        for action in 0..num_actions {
            game.play(action);
            children.push(extract_node(game, depth - 1)?);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn toy_spec(bet: &str) -> SolveSpec {
        let street = |bet: &str| StreetSizes { bet: bet.into(), raise: String::new() };
        SolveSpec {
            oop_range: "AA,66,T9o".into(),
            ip_range: "QQ".into(),
            board: BoardInput::Text("2s3d4h5cKd".into()),
            pot: 100,
            effective_stack: 400,
            bet_tree: BetTreeSpec {
                flop: street(bet),
                turn: street(bet),
                river: street(bet),
                turn_donk: None,
                river_donk: None,
                add_allin_threshold: 0.0,
                force_allin_threshold: 0.0,
                merging_threshold: 0.0,
            },
            target_exploitability_pct: Some(0.05),
            max_iterations: 4000,
            expand_depth: 1,
            compression: false,
        }
    }

    #[test]
    fn board_parsing() {
        let (flop, turn, river, state) =
            parse_board(&BoardInput::Text("Td9d6hQc2s".into())).unwrap();
        assert_eq!(flop, flop_from_str("Td9d6h").unwrap());
        assert_eq!(turn, card_from_str("Qc").unwrap());
        assert_eq!(river, card_from_str("2s").unwrap());
        assert_eq!(state, BoardState::River);
        assert!(parse_board(&BoardInput::Text("Td9d".into())).is_err());
        assert!(parse_board(&BoardInput::Text("Td9d6hQc2sAs".into())).is_err());
    }

    /// 河牌极化玩具博弈：诈唬占下注范围 ≈ b/(p+2b)，跟注频率 ≈ p/(p+b)。
    #[test]
    fn polarized_river_game() {
        let out = solve(&toy_spec("50%")).unwrap();
        assert!(out.exploitability_pct <= 0.2, "expl {}", out.exploitability_pct);
        assert_eq!(out.oop_hands.len(), 24);
        assert_eq!(out.ip_hands.len(), 6);

        let bet_idx = out
            .root
            .actions
            .iter()
            .position(|a| a.kind == "bet")
            .expect("bet action");
        let (mut air, mut tot) = (0.0f32, 0.0f32);
        for h in &out.root.hands {
            tot += h.freqs[bet_idx];
            if h.hand.starts_with('T') {
                air += h.freqs[bet_idx];
            }
        }
        let share = air / tot;
        assert!((share - 0.25).abs() <= 0.02, "bluff share {share}");

        let child = &out.root.children[bet_idx];
        let call_idx = child
            .actions
            .iter()
            .position(|a| a.kind == "call")
            .expect("call action");
        let call_freq: f32 =
            child.hands.iter().map(|h| h.freqs[call_idx]).sum::<f32>() / child.hands.len() as f32;
        assert!((call_freq - 2.0 / 3.0).abs() <= 0.02, "call freq {call_freq}");
    }
}
