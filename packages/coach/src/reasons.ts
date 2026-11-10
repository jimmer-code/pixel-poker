// 一句话原因模板（PLAN 6.1B）：reasonKey + 参数 → 中文句子。
// 模板维护在 data/coach/reasons.zh.yaml，{name} 占位符用 params 替换。

/** reasons.zh.yaml 的解析结果：key → 模板文本。 */
export type ReasonTable = Record<string, string>;

/**
 * 渲染一条原因。模板里 {name} 用 params[name] 替换；缺参数的占位符原样保留
 * （调用方 bug 时不至于丢整句话）。未知 key 抛错。
 */
export function renderReason(
  key: string,
  params: Record<string, string | number>,
  table: ReasonTable,
): string {
  const tpl = table[key];
  if (tpl === undefined) throw new Error(`renderReason: unknown reason key "${key}"`);
  return tpl.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] !== undefined ? String(params[name]) : m,
  );
}
