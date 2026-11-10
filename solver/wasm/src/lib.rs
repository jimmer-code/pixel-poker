//! WASM 入口：输入 SolveSpec 的 JSON 字符串，输出 SolveOutput 的 JSON 字符串。
//! 单线程构建（无 rayon/SharedArrayBuffer），耗时由 JS 侧测量填入 ms。

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn solve(input_json: &str) -> Result<String, JsValue> {
    let spec: pp_solver_core::SolveSpec =
        serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let out = pp_solver_core::solve(&spec).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&out).map_err(|e| JsValue::from_str(&e.to_string()))
}
