/** 筹码 → bb 文本（一位小数，整数不带小数点）。 */
export function fmtBb(chips: number, bigBlind: number): string {
  const bb = chips / Math.max(1, bigBlind);
  const r = Math.round(bb * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** 带符号的 bb：+1.5 / −0.42。 */
export function signedBb(bb: number, digits = 1): string {
  const v = Math.abs(bb) < 0.1 && bb !== 0 ? Math.abs(bb).toFixed(2) : Math.abs(bb).toFixed(digits);
  return `${bb >= 0 ? "+" : "−"}${v}`;
}
