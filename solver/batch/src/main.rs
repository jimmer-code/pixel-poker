//! 原生批量求解 CLI：
//!   pp-solve-batch <input.json|input.yaml> [-o output.json]
//!
//! 输入（JSON 或 YAML，camelCase 字段，同 core::SolveSpec，另支持）：
//!   oopRange / ipRange：范围字符串
//!   board："Td9d6hQc" 或 ["Td","9d","6h","Qc"]（3/4/5 张）
//!   pot / effectiveStack：整数筹码
//!   betTreeFile：下注树 YAML 路径（相对输入文件所在目录解析）
//!   betTree：或直接内联下注树对象（与 betTreeFile 二选一）
//!   targetExploitabilityPct：可剥削度目标（底池 %），达到即停；缺省跑满 maxIterations
//!   maxIterations / expandDepth / compression
//! 输出：JSON 打到 stdout 或 -o 指定的文件。

use pp_solver_core::{solve_with_progress, BetTreeSpec, SolveSpec};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let input_path = match args.next() {
        Some(p) => PathBuf::from(p),
        None => {
            eprintln!("usage: pp-solve-batch <input.json|input.yaml> [-o output.json]");
            return ExitCode::FAILURE;
        }
    };
    let mut output_path: Option<PathBuf> = None;
    while let Some(a) = args.next() {
        match a.as_str() {
            "-o" | "--output" => output_path = args.next().map(PathBuf::from),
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
        let tree_text = match std::fs::read_to_string(&tree_path) {
            Ok(t) => t,
            Err(e) => {
                eprintln!("cannot read bet tree {}: {e}", tree_path.display());
                return ExitCode::FAILURE;
            }
        };
        let tree: BetTreeSpec = match serde_yaml::from_str(&tree_text) {
            Ok(t) => t,
            Err(e) => {
                eprintln!("invalid bet tree {}: {e}", tree_path.display());
                return ExitCode::FAILURE;
            }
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
