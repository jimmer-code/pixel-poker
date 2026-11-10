//! 解库文件格式 v1（说明见 `data/solves/FORMAT.md`）：
//!
//! ```text
//! gzip( "PPFL" + u16le version + u32le headerLen + headerJson + blob )
//! ```
//!
//! headerJson 携带场景/翻牌/求解元信息 + 决策节点元数据树（无逐手牌数组）；
//! blob 按文档序（先序遍历）为每个 decision 节点依次存：
//! `freqs[H×A]`、`evs[H×A]`、`ev[H]`，全部是 f16 little-endian。
//! freq 原生 ∈[0,1]；EV 一律按「占有效筹码比例」量化，保证 f16 绝对误差
//! ≤ 2⁻¹⁰ ≈ 0.001（浏览器端可无损解码回筹码单位）。
use crate::{NodeOut, SolveOutput};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde_json::{json, Value};
use std::io::{Read, Write};

pub const LIB_FORMAT_VERSION: u16 = 1;
const MAGIC: &[u8; 4] = b"PPFL";

/// 写库文件所需的场景与牌面元信息（求解规格之外、结果之内的部分）。
pub struct LibMeta<'a> {
    pub scenario: &'a str,
    /// 代表翻牌的具体花色，如 "AsKdQh"（同时是文件名）。
    pub flop: &'a str,
    /// 花色同构规范 key，如 "AaKbQc"。
    pub canonical: &'a str,
    pub bet_tree: &'a str,
    pub pot: i32,
    pub effective_stack: i32,
}

/// NodeOut → 元数据树：保留结构（kind/player/actions/possibleCards/children），
/// 去掉逐手牌数组（hands 进 f16 blob）。
fn meta_node(n: &NodeOut) -> Value {
    let mut m = json!({ "kind": n.kind });
    if let Some(p) = n.player {
        m["player"] = json!(p);
    }
    if !n.actions.is_empty() {
        m["actions"] = json!(n.actions);
    }
    if let Some(c) = n.possible_cards {
        m["possibleCards"] = json!(c);
    }
    if !n.children.is_empty() {
        m["children"] = Value::Array(n.children.iter().map(meta_node).collect());
    }
    m
}

/// 先序收集 decision 节点（与 header 里 children 的文档序一致）。
fn collect_decisions<'a>(n: &'a NodeOut, acc: &mut Vec<&'a NodeOut>) {
    if n.kind == "decision" {
        acc.push(n);
    }
    for c in &n.children {
        collect_decisions(c, acc);
    }
}

fn push_f16(out: &mut Vec<u8>, v: f32) {
    out.extend_from_slice(&half::f16::from_f32(v).to_bits().to_le_bytes());
}

/// SolveOutput → 库文件字节（gzip 容器）。EV 除以 effectiveStack 后量化。
pub fn encode_solution(out: &SolveOutput, meta: &LibMeta<'_>) -> Result<Vec<u8>, String> {
    let header = json!({
        "format": "ppflop",
        "version": LIB_FORMAT_VERSION,
        "solver": "postflop-solver@9d1509f",
        "scenario": meta.scenario,
        "flop": meta.flop,
        "canonicalFlop": meta.canonical,
        "pot": meta.pot,
        "effectiveStack": meta.effective_stack,
        "betTree": meta.bet_tree,
        "exploitabilityPct": out.exploitability_pct,
        "exploitability": out.exploitability,
        "iterations": out.iterations,
        "ms": out.ms,
        "memoryBytes": out.memory_bytes,
        "oopHands": out.oop_hands,
        "ipHands": out.ip_hands,
        "root": meta_node(&out.root),
    });
    let hdr = serde_json::to_vec(&header).map_err(|e| e.to_string())?;

    let mut nodes = Vec::new();
    collect_decisions(&out.root, &mut nodes);
    let inv_stack = 1.0 / meta.effective_stack as f32;
    let mut blob = Vec::new();
    for n in &nodes {
        // blob 布局依赖「每个决策节点携带该方全部组合」——解码端按 header 的
        // oopHands/ipHands 数重建，不一致就直接报错不写文件。
        let expected = match n.player {
            Some("oop") => out.oop_hands.len(),
            Some("ip") => out.ip_hands.len(),
            _ => 0,
        };
        if n.hands.len() != expected || n.hands.iter().any(|h| h.freqs.len() != n.actions.len()) {
            return Err(format!(
                "decision node (player {:?}) hands {} != expected {}",
                n.player,
                n.hands.len(),
                expected
            ));
        }
        for h in &n.hands {
            for &f in &h.freqs {
                push_f16(&mut blob, f);
            }
        }
        for h in &n.hands {
            for &e in &h.evs {
                push_f16(&mut blob, e * inv_stack);
            }
        }
        for h in &n.hands {
            push_f16(&mut blob, h.ev * inv_stack);
        }
    }

    let mut raw = Vec::with_capacity(10 + hdr.len() + blob.len());
    raw.extend_from_slice(MAGIC);
    raw.extend_from_slice(&LIB_FORMAT_VERSION.to_le_bytes());
    raw.extend_from_slice(&(hdr.len() as u32).to_le_bytes());
    raw.extend_from_slice(&hdr);
    raw.extend_from_slice(&blob);

    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(&raw).map_err(|e| e.to_string())?;
    enc.finish().map_err(|e| e.to_string())
}

/// 校验一个库文件并返回 header（续跑跳过 / 自检用）。任何一步失败返回 Err。
pub fn decode_header(bytes: &[u8]) -> Result<Value, String> {
    let mut dec = GzDecoder::new(bytes);
    let mut raw = Vec::new();
    dec.read_to_end(&mut raw).map_err(|e| format!("gunzip: {e}"))?;
    if raw.len() < 10 || &raw[..4] != MAGIC {
        return Err("bad magic".into());
    }
    let version = u16::from_le_bytes([raw[4], raw[5]]);
    if version != LIB_FORMAT_VERSION {
        return Err(format!("unsupported version {version}"));
    }
    let hlen = u32::from_le_bytes([raw[6], raw[7], raw[8], raw[9]]) as usize;
    if raw.len() < 10 + hlen {
        return Err("truncated header".into());
    }
    serde_json::from_slice(&raw[10..10 + hlen]).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ActionOut, HandOut};

    fn toy_output() -> SolveOutput {
        let leaf = NodeOut {
            kind: "decision",
            player: Some("ip"),
            actions: vec![
                ActionOut { kind: "fold", amount: None, card: None },
                ActionOut { kind: "call", amount: Some(50), card: None },
            ],
            hands: vec![HandOut {
                hand: "QhQs".into(),
                freqs: vec![0.25, 0.75],
                evs: vec![-10.0, 40.5],
                ev: 30.0,
            }],
            possible_cards: None,
            children: vec![],
        };
        SolveOutput {
            exploitability: 0.3,
            exploitability_pct: 0.3,
            iterations: 700,
            memory_bytes: 1 << 20,
            ms: 12.5,
            oop_hands: vec!["AsKs".into()],
            ip_hands: vec!["QhQs".into()],
            root: NodeOut {
                kind: "decision",
                player: Some("oop"),
                actions: vec![
                    ActionOut { kind: "check", amount: None, card: None },
                    ActionOut { kind: "bet", amount: Some(50), card: None },
                ],
                hands: vec![HandOut {
                    hand: "AsKs".into(),
                    freqs: vec![0.5, 0.5],
                    evs: vec![3.0, 5.0],
                    ev: 4.0,
                }],
                possible_cards: None,
                children: vec![
                    NodeOut {
                        kind: "decision",
                        player: Some("ip"),
                        actions: leaf.actions.clone(),
                        hands: vec![HandOut {
                            hand: "QhQs".into(),
                            freqs: vec![1.0, 0.0],
                            evs: vec![-5.0, 0.0],
                            ev: -5.0,
                        }],
                        possible_cards: None,
                        children: vec![],
                    },
                    leaf,
                ],
            },
        }
    }

    #[test]
    fn encode_decode_header_roundtrip() {
        let out = toy_output();
        let bytes = encode_solution(
            &out,
            &LibMeta {
                scenario: "srp-btn-vs-bb",
                flop: "AsKdQh",
                canonical: "AaKbQc",
                bet_tree: "default",
                pot: 100,
                effective_stack: 400,
            },
        )
        .unwrap();
        let h = decode_header(&bytes).unwrap();
        assert_eq!(h["format"], "ppflop");
        assert_eq!(h["version"], 1);
        assert_eq!(h["scenario"], "srp-btn-vs-bb");
        assert_eq!(h["canonicalFlop"], "AaKbQc");
        assert_eq!(h["root"]["children"][1]["player"], "ip");
        // 元数据树不带 hands（数据在 blob）
        assert!(h["root"]["hands"].is_null());
        assert!(decode_header(&bytes[..20]).is_err());
        assert!(decode_header(b"not gzip").is_err());
    }

    #[test]
    fn blob_layout_size() {
        let out = toy_output();
        let bytes = encode_solution(
            &out,
            &LibMeta {
                scenario: "x",
                flop: "AsKdQh",
                canonical: "AaKbQc",
                bet_tree: "default",
                pot: 100,
                effective_stack: 400,
            },
        )
        .unwrap();
        // 解出原始容器检查 blob 长度：三个 decision 节点各 H=1,A=2 → 5 个 f16，共 15×2B。
        let mut dec = GzDecoder::new(bytes.as_slice());
        let mut raw = Vec::new();
        dec.read_to_end(&mut raw).unwrap();
        let hlen = u32::from_le_bytes([raw[6], raw[7], raw[8], raw[9]]) as usize;
        assert_eq!(raw.len() - 10 - hlen, 30);
    }
}
