/** Playwright production preview 地址，与 playwright.config.ts 的端口推导保持一致。 */
export function previewBaseUrl(): string {
  const explicit = Number(process.env.PP_E2E_PREVIEW_PORT ?? "");
  const base = Number(process.env.PP_E2E_PORT_BASE ?? 5173);
  const port = Number.isInteger(explicit) && explicit > 0 ? explicit : base === 5173 ? 4173 : base + 1;
  return `http://localhost:${port}`;
}
