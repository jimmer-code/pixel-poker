//! 原生批量求解 CLI：
//!   pp-solve-batch <input.json|input.yaml> [-o output.json]   单个规格求解（原样输出 JSON）
//!   pp-solve-batch batch <jobs.yaml> [--max-mem-gb N]         批量生成解库文件
//!
//! 单个模式输入（JSON 或 YAML，camelCase 字段，同 core::SolveSpec，另支持）：
//!   oopRange / ipRange：范围字符串
//!   board："Td9d6hQc" 或 ["Td","9d","6h","Qc"]（3/4/5 张）
//!   pot / effectiveStack：整数筹码
//!   betTreeFile：下注树 YAML 路径（相对输入文件所在目录解析）
//!   betTree：或直接内联下注树对象（与 betTreeFile 二选一）
//!   targetExploitabilityPct：可剥削度目标（底池 %），达到即停；缺省跑满 maxIterations
//!   maxIterations / expandDepth / compression
//! 输出：JSON 打到 stdout 或 -o 指定的文件。
//!
//! 批量模式（T-10 解库流水线）：
//!   jobs.yaml 顶层字段：outDir（相对 jobs 文件解析）、defaults（下注树与求解参数）、jobs[]。
//!   每个 job = SolveSpec 字段 + id / scenario / flop（代表翻牌，作为文件名）。
//!   断点续跑：manifest.jsonl 已有记录（合格或被拒）的 id 跳过；合格解要求文件存在且
//!   能通过头部校验，否则重跑。exploitabilityPct > thresholdPct（默认 0.5%）的解
//!   不入库（不写文件，manifest 记 accepted:false）。
//!   求解前先按 PostFlopGame::memory_usage() 预估存储（串行建树，同一时刻只有一个
//!   局面在评估），超过 --max-mem-gb（默认 3 GiB）的任务不分配、记
//!   manifest 行 skipped:"memory" + estMemBytes；调大阈值重跑时这些任务会重新入队。

use pp_solver_core::libfile::{decode_header, encode_solution, LibMeta};
use pp_solver_core::{
    estimate_memory, expected_storage, solve_with_progress, BetTreeSpec, BoardInput, SolveSpec,
};
use rayon::prelude::*;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Mutex;
use std::time::Instant;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("batch") {
        return run_batch(&args[1..]);
    }
    run_single(&args)
}

// ──────────────────────── 单个模式（原有行为） ────────────────────────

fn run_single(args: &[String]) -> ExitCode {
    let mut it = args.iter();
    let input_path = match it.next() {
        Some(p) => PathBuf::from(p),
        None => {
            eprintln!("usage: pp-solve-batch <input.json|input.yaml> [-o output.json]");
            eprintln!("       pp-solve-batch batch <jobs.yaml>");
            return ExitCode::FAILURE;
        }
    };
    let mut output_path: Option<PathBuf> = None;
    while let Some(a) = it.next() {
        match a.as_str() {
            "-o" | "--output" => output_path = it.next().map(PathBuf::from),
            other => {
                eprintln!("unknown argument: {other}");
                return ExitCode::FAILURE;
            }
        }
    }

    let text = match std::fs::read_to_string(&input_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("cannot read {}: {e}", input_path.display());
            return ExitCode::FAILURE;
        }
    };

    let mut value: serde_yaml::Value = match serde_yaml::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("cannot parse {}: {e}", input_path.display());
            return ExitCode::FAILURE;
        }
    };

    // betTreeFile：读出下注树 YAML，塞进 betTree 字段。
    let bet_tree_file = value
        .get("betTreeFile")
        .and_then(|v| v.as_str())
        .map(String::from);
    if let serde_yaml::Value::Mapping(m) = &mut value {
        m.remove(serde_yaml::Value::String("betTreeFile".into()));
    }
    if let Some(f) = bet_tree_file {
        let tree_path = resolve_path(&input_path, &f);
        let tree = match load_bet_tree(&tree_path) {
            Ok(t) => t,
            Err(code) => return code,
        };
        let tree_value = serde_yaml::to_value(&tree).expect("serialize bet tree");
        if let serde_yaml::Value::Mapping(m) = &mut value {
            m.insert(serde_yaml::Value::String("betTree".into()), tree_value);
        }
    }

    let spec: SolveSpec = match serde_yaml::from_value(value) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("invalid spec in {}: {e}", input_path.display());
            return ExitCode::FAILURE;
        }
    };

    let t0 = Instant::now();
    let mut out = match solve_with_progress(&spec, &mut |iters, expl| {
        eprintln!("iteration: {iters} (exploitability = {expl:.4e})");
    }) {
        Ok(o) => o,
        Err(e) => {
            eprintln!("solve failed: {e}");
            return ExitCode::FAILURE;
        }
    };
    out.ms = t0.elapsed().as_secs_f64() * 1000.0;

    let json = serde_json::to_string(&out).expect("serialize output");
    match output_path {
        Some(p) => {
            if let Err(e) = std::fs::write(&p, &json) {
                eprintln!("cannot write {}: {e}", p.display());
                return ExitCode::FAILURE;
            }
            eprintln!(
                "wrote {} ({} bytes, exploitability {:.3}% pot, {} iters, {:.0} ms)",
                p.display(),
                json.len(),
                out.exploitability_pct,
                out.iterations,
                out.ms
            );
        }
        None => println!("{json}"),
    }
    ExitCode::SUCCESS
}

/// 相对路径按输入文件所在目录解析，绝对路径原样用。
fn resolve_path(input: &Path, p: &str) -> PathBuf {
    let path = Path::new(p);
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        input.parent().unwrap_or(Path::new(".")).join(path)
    }
}

fn load_bet_tree(path: &Path) -> Result<BetTreeSpec, ExitCode> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("cannot read bet tree {}: {e}", path.display());
            return Err(ExitCode::FAILURE);
        }
    };
    match serde_yaml::from_str(&text) {
        Ok(t) => Ok(t),
        Err(e) => {
            eprintln!("invalid bet tree {}: {e}", path.display());
            Err(ExitCode::FAILURE)
        }
    }
}

// ──────────────────────── 批量模式 ────────────────────────

/// 可被 defaults 提供 / job 覆盖的字段。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct JobParams {
    bet_tree_file: Option<String>,
    bet_tree: Option<BetTreeSpec>,
    target_exploitability_pct: Option<f64>,
    max_iterations: Option<u32>,
    expand_depth: Option<usize>,
    compression: Option<bool>,
    /// 入库阈值（可剥削度 %pot；默认 0.5）。
    threshold_pct: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JobEntry {
    id: String,
    scenario: String,
    /// 代表翻牌具体花色（6 字符），同时是文件名。
    flop: String,
    #[serde(default)]
    canonical_flop: Option<String>,
    #[serde(default)]
    board: Option<BoardInput>,
    oop_range: String,
    ip_range: String,
    pot: i32,
    effective_stack: i32,
    #[serde(flatten)]
    params: JobParams,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchFile {
    /// 输出目录（相对 jobs 文件解析）。
    out_dir: String,
    #[serde(default)]
    defaults: JobParams,
    jobs: Vec<JobEntry>,
}

struct Manifest {
    /// id → (accepted, file_path)：已求过解的记录（合格或被拒）。
    done: HashMap<String, (bool, PathBuf)>,
    /// id → 预估存储字节：因内存预算跳过的记录（上限调大后可重新入队）。
    skipped_mem: HashMap<String, u64>,
    file: fs::File,
    path: PathBuf,
}

impl Manifest {
    fn append(&mut self, line: &serde_json::Value) {
        let mut s = serde_json::to_string(line).expect("manifest json");
        s.push('\n');
        self.file.write_all(s.as_bytes()).expect("manifest write");
        self.file.flush().expect("manifest flush");
    }
}

/// 预估存储是否超出预算（GiB）。
fn over_budget(est_bytes: u64, max_mem_gb: f64) -> bool {
    est_bytes as f64 > max_mem_gb * (1u64 << 30) as f64
}

fn run_batch(args: &[String]) -> ExitCode {
    let mut it = args.iter();
    let jobs_path = match it.next() {
        Some(p) => PathBuf::from(p),
        None => {
            eprintln!("usage: pp-solve-batch batch <jobs.yaml> [--max-mem-gb N]");
            return ExitCode::FAILURE;
        }
    };
    // 单任务求解存储上限（GiB）：预估超限的任务不分配、不排队。
    let mut max_mem_gb = 3.0f64;
    while let Some(a) = it.next() {
        match a.as_str() {
            "--max-mem-gb" => match it.next().and_then(|v| v.parse().ok()) {
                Some(v) if v >= 0.0 => max_mem_gb = v,
                _ => {
                    eprintln!("--max-mem-gb 需要非负数值");
                    return ExitCode::FAILURE;
                }
            },
            other => {
                eprintln!("unknown argument: {other}");
                return ExitCode::FAILURE;
            }
        }
    }
    let text = match std::fs::read_to_string(&jobs_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("cannot read {}: {e}", jobs_path.display());
            return ExitCode::FAILURE;
        }
    };
    let batch: BatchFile = match serde_yaml::from_str(&text) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("invalid batch file {}: {e}", jobs_path.display());
            return ExitCode::FAILURE;
        }
    };

    let out_dir = resolve_path(&jobs_path, &batch.out_dir);
    if let Err(e) = fs::create_dir_all(&out_dir) {
        eprintln!("cannot create {}: {e}", out_dir.display());
        return ExitCode::FAILURE;
    }

    // betTreeFile 逐个预加载（defaults 与 job 级共用，路径相对 jobs 文件解析），
    // 进 rayon 之前全部就绪，并行闭包里只做只读查表。
    let mut tree_cache: HashMap<PathBuf, BetTreeSpec> = HashMap::new();
    let mut tree_names: HashMap<PathBuf, String> = HashMap::new();
    let load_tree = |jf: &JobParams,
                     df: &JobParams,
                     cache: &mut HashMap<PathBuf, BetTreeSpec>,
                     names: &mut HashMap<PathBuf, String>|
     -> Result<Option<(BetTreeSpec, String)>, String> {
        if let Some(t) = jf.bet_tree.clone().or_else(|| df.bet_tree.clone()) {
            return Ok(Some((t, "inline".to_string())));
        }
        let Some(f) = jf
            .bet_tree_file
            .clone()
            .or_else(|| df.bet_tree_file.clone())
        else {
            return Ok(None);
        };
        let p = resolve_path(&jobs_path, &f);
        if let Some(t) = cache.get(&p) {
            return Ok(Some((t.clone(), names[&p].clone())));
        }
        let text = std::fs::read_to_string(&p).map_err(|e| format!("read {}: {e}", p.display()))?;
        let t: BetTreeSpec =
            serde_yaml::from_str(&text).map_err(|e| format!("parse {}: {e}", p.display()))?;
        let name = Path::new(&f)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&f)
            .to_string();
        cache.insert(p.clone(), t.clone());
        names.insert(p, name.clone());
        Ok(Some((t, name)))
    };
    let mut job_trees: Vec<Option<(BetTreeSpec, String)>> = Vec::with_capacity(batch.jobs.len());
    for job in &batch.jobs {
        match load_tree(&job.params, &batch.defaults, &mut tree_cache, &mut tree_names) {
            Ok(t) => job_trees.push(t),
            Err(e) => {
                eprintln!("[{}] bet tree: {e}", job.id);
                return ExitCode::FAILURE;
            }
        }
        // defaults 给了 betTreeFile 时 job 一定拿得到；job 与 defaults 都没有就报错
        if job_trees.last().unwrap().is_none() {
            eprintln!("[{}] no betTree/betTreeFile", job.id);
            return ExitCode::FAILURE;
        }
    }

    // manifest：已完成的（合格或被拒）id 都跳过；合格条目要求文件还能通过头部校验。
    // skipped:"memory" 条目单独存（id → 预估字节）：仍超当前上限则继续跳过，
    // 上限调大后重新入队（重新预估）。
    let manifest_path = out_dir.join("manifest.jsonl");
    let mut manifest = Manifest {
        done: HashMap::new(),
        skipped_mem: HashMap::new(),
        file: fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&manifest_path)
            .expect("open manifest"),
        path: manifest_path.clone(),
    };
    if let Ok(text) = fs::read_to_string(&manifest_path) {
        for line in text.lines() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            let Some(id) = v.get("id").and_then(|x| x.as_str()) else {
                continue;
            };
            if v.get("skipped").and_then(|x| x.as_str()) == Some("memory") {
                let est = v.get("estMemBytes").and_then(|x| x.as_u64()).unwrap_or(0);
                if est == 0 || over_budget(est, max_mem_gb) {
                    manifest.skipped_mem.insert(id.to_string(), est);
                }
                continue;
            }
            let accepted = v.get("accepted").and_then(|x| x.as_bool()) == Some(true);
            let file = v
                .get("file")
                .and_then(|x| x.as_str())
                .map(|f| out_dir.join(f));
            if accepted {
                // 合格记录：文件必须存在且头部可解
                let ok = file
                    .as_ref()
                    .and_then(|p| fs::read(p).ok())
                    .and_then(|b| decode_header(&b).ok())
                    .is_some();
                if ok {
                    manifest.done.insert(id.to_string(), (true, file.unwrap()));
                } else {
                    eprintln!("manifest: {id} 记录合格但文件缺失/损坏，重跑");
                }
            } else {
                manifest
                    .done
                    .insert(id.to_string(), (false, file.unwrap_or_default()));
            }
        }
    }

    let defaults = &batch.defaults;
    let spec_of = |job_idx: usize| -> SolveSpec {
        let job = &batch.jobs[job_idx];
        let (bet_tree, _) = job_trees[job_idx].clone().unwrap();
        SolveSpec {
            oop_range: job.oop_range.clone(),
            ip_range: job.ip_range.clone(),
            board: job
                .board
                .clone()
                .unwrap_or_else(|| BoardInput::Text(job.flop.clone())),
            pot: job.pot,
            effective_stack: job.effective_stack,
            bet_tree,
            target_exploitability_pct: job
                .params
                .target_exploitability_pct
                .or(defaults.target_exploitability_pct),
            max_iterations: job
                .params
                .max_iterations
                .or(defaults.max_iterations)
                .unwrap_or(1000),
            expand_depth: job.params.expand_depth.or(defaults.expand_depth).unwrap_or(1),
            compression: job.params.compression.or(defaults.compression).unwrap_or(false),
        }
    };

    let mut manifest = manifest;
    // 串行预估：每个 pending job 先建树拿 memory_usage()，同一时刻只有一个
    // 局面占用建树内存；超预算的直接记 skipped:"memory" 不进求解队列。
    let mut to_solve: Vec<(usize, SolveSpec, u64)> = Vec::new();
    for i in 0..batch.jobs.len() {
        let job = &batch.jobs[i];
        if manifest.done.contains_key(&job.id) || manifest.skipped_mem.contains_key(&job.id) {
            continue;
        }
        let spec = spec_of(i);
        let mem = match estimate_memory(&spec) {
            Ok(m) => m,
            Err(e) => {
                eprintln!("[{}] estimate failed: {e}", job.id);
                manifest.append(&serde_json::json!({
                    "id": job.id, "scenario": job.scenario, "flop": job.flop,
                    "accepted": false, "error": format!("estimate: {e}"),
                }));
                continue;
            }
        };
        let est = expected_storage(&spec, mem);
        eprintln!(
            "[{}] est mem: {:.2} GiB (uncompressed {:.2} GiB)",
            job.id,
            est as f64 / (1u64 << 30) as f64,
            mem.0 as f64 / (1u64 << 30) as f64,
        );
        if over_budget(est, max_mem_gb) {
            eprintln!("[{}] skipped: memory (est > --max-mem-gb {max_mem_gb})", job.id);
            manifest.append(&serde_json::json!({
                "id": job.id, "scenario": job.scenario, "flop": job.flop,
                "accepted": false, "skipped": "memory", "estMemBytes": est,
                "memEstimate": {"uncompressed": mem.0, "compressed": mem.1},
            }));
            manifest.skipped_mem.insert(job.id.clone(), est);
            continue;
        }
        to_solve.push((i, spec, est));
    }

    eprintln!(
        "batch: {} jobs, {} done/skipped, {} pending → {}",
        batch.jobs.len(),
        batch.jobs.len() - to_solve.len(),
        to_solve.len(),
        out_dir.display()
    );

    let manifest = Mutex::new(manifest);
    let out_dir_ref = &out_dir;
    let failed = Mutex::new(0usize);

    to_solve.par_iter().for_each(|(job_idx, spec, est)| {
        let job_idx = *job_idx;
        let est = *est;
        let job = &batch.jobs[job_idx];
        let (_, bet_tree_name) = job_trees[job_idx].clone().unwrap();
        let threshold = job
            .params
            .threshold_pct
            .or(defaults.threshold_pct)
            .unwrap_or(0.5);
        let spec = spec;

        let t0 = Instant::now();
        eprintln!("[{}] solving (pot={}, stack={})…", job.id, spec.pot, spec.effective_stack);
        let mut out = match solve_with_progress(spec, &mut |iters, expl| {
            eprintln!("[{}] iteration: {iters} (expl = {expl:.4e})", job.id);
        }) {
            Ok(o) => o,
            Err(e) => {
                eprintln!("[{}] solve failed: {e}", job.id);
                *failed.lock().unwrap() += 1;
                return;
            }
        };
        out.ms = t0.elapsed().as_secs_f64() * 1000.0;

        let accepted = out.exploitability_pct as f64 <= threshold;
        let canonical = job.canonical_flop.clone().unwrap_or_else(|| job.flop.clone());

        let mut line = serde_json::json!({
            "id": job.id,
            "scenario": job.scenario,
            "flop": job.flop,
            "accepted": accepted,
            "exploitabilityPct": out.exploitability_pct,
            "iterations": out.iterations,
            "ms": out.ms,
            "memoryBytes": out.memory_bytes,
            "estMemBytes": est,
        });
        if accepted {
            let meta = LibMeta {
                scenario: &job.scenario,
                flop: &job.flop,
                canonical: &canonical,
                bet_tree: &bet_tree_name,
                pot: job.pot,
                effective_stack: job.effective_stack,
            };
            let bytes = match encode_solution(&out, &meta) {
                Ok(b) => b,
                Err(e) => {
                    eprintln!("[{}] encode failed: {e}", job.id);
                    *failed.lock().unwrap() += 1;
                    return;
                }
            };
            let rel = format!("{}/{}.ppflop", job.scenario, job.flop);
            let path = out_dir_ref.join(&rel);
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Err(e) = fs::write(&path, &bytes) {
                eprintln!("[{}] write failed: {e}", job.id);
                *failed.lock().unwrap() += 1;
                return;
            }
            line["file"] = serde_json::json!(rel);
        } else {
            line["reason"] =
                serde_json::json!(format!("exploitability {:.3}%% > {:.3}%% pot", out.exploitability_pct, threshold));
        }
        manifest.lock().unwrap().append(&line);
        eprintln!(
            "[{}] {} expl={:.3}%pot iters={} ms={:.0} mem={:.1}MB{}",
            job.id,
            if accepted { "OK" } else { "REJECTED" },
            out.exploitability_pct,
            out.iterations,
            out.ms,
            out.memory_bytes as f64 / 1048576.0,
            if accepted {
                format!(" → {}", line["file"].as_str().unwrap())
            } else {
                String::new()
            }
        );
    });

    let n_failed = *failed.lock().unwrap();
    let m = manifest.lock().unwrap();
    eprintln!(
        "batch done: {} failed, manifest = {}",
        n_failed,
        m.path.display()
    );
    if n_failed > 0 {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pp_solver_core::StreetSizes;

    /// 小局面（河牌玩具博弈）：预算充足时不跳过、预算极小则跳过。
    fn toy_spec() -> SolveSpec {
        let street = |bet: &str| StreetSizes { bet: bet.into(), raise: String::new() };
        SolveSpec {
            oop_range: "AA,66,T9o".into(),
            ip_range: "QQ".into(),
            board: BoardInput::Text("2s3d4h5cKd".into()),
            pot: 100,
            effective_stack: 400,
            bet_tree: BetTreeSpec {
                flop: street("50%"),
                turn: street("50%"),
                river: street("50%"),
                turn_donk: None,
                river_donk: None,
                add_allin_threshold: 0.0,
                force_allin_threshold: 0.0,
                merging_threshold: 0.0,
            },
            target_exploitability_pct: None,
            max_iterations: 100,
            expand_depth: 1,
            compression: true,
        }
    }

    #[test]
    fn memory_gate_skip_and_pass() {
        // 纯函数：恰好为界不算超（> 才算超）。
        assert!(!over_budget(3u64 << 30, 3.0));
        assert!(over_budget((3u64 << 30) + 1, 3.0));
        assert!(over_budget(1, 0.0));

        // 小局面真实预估远低于 3 GiB → 不跳过；阈值压到 ~0 → 跳过。
        let spec = toy_spec();
        let mem = estimate_memory(&spec).expect("estimate");
        assert!(mem.0 > 0 && mem.1 > 0 && mem.0 >= mem.1);
        let est = expected_storage(&spec, mem);
        assert!(!over_budget(est, 3.0), "toy spec est {est} should pass 3GiB");
        assert!(over_budget(est, 1e-6), "toy spec est {est} should be skipped");
    }
}
