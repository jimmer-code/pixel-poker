import { defineConfig } from "@playwright/test";

function envPort(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value > 0 && value < 65_536 ? value : fallback;
}

const portBase = envPort("PP_E2E_PORT_BASE", 5173);
const devPort = portBase;
const previewPort = envPort("PP_E2E_PREVIEW_PORT", portBase === 5173 ? 4173 : portBase + 1);
const serverPort = envPort("PP_E2E_SERVER_PORT", portBase === 5173 ? 8791 : portBase + 2);

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${devPort}`,
    headless: true,
    // 早期用例按中文文案断言；浏览器语言固定为中文，英文用 ?lang=en 显式切（i18n-en.spec.ts）。
    locale: "zh-CN",
    channel: "chromium",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: [
    {
      command: `PP_E2E_SERVER_PORT=${serverPort} VITE_E2E=1 pnpm dev --port ${devPort} --strictPort`,
      url: `http://localhost:${devPort}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // 联机 e2e 用真实 server（vite 的 /api、/ws 代理到可配置端口，默认 8791）。
      // 缩短 AI 思考与开下一手的间隔，让 3 手牌 + 断线重连在测试超时内跑完。
      command:
        `PP_PORT=${serverPort} PP_BOT_THINK_SCALE=0.05 PP_NEXT_HAND_DELAY_MS=400 pnpm --filter server start`,
      url: `http://127.0.0.1:${serverPort}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // 生产构建：不带 VITE_E2E，验证调试参数被忽略
      command: `VITE_E2E= pnpm build && VITE_E2E= pnpm preview --port ${previewPort} --strictPort`,
      url: `http://localhost:${previewPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
