import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    channel: "chromium",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: [
    {
      command: "VITE_E2E=1 pnpm dev --port 5173 --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // 联机 e2e 用真实 server（vite 的 /api、/ws 代理到 8791）。
      // 缩短 AI 思考与开下一手的间隔，让 3 手牌 + 断线重连在测试超时内跑完。
      command:
        "PP_PORT=8791 PP_BOT_THINK_SCALE=0.05 PP_NEXT_HAND_DELAY_MS=400 pnpm --filter server start",
      url: "http://127.0.0.1:8791/healthz",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // 生产构建：不带 VITE_E2E，验证调试参数被忽略
      command: "VITE_E2E= pnpm build && VITE_E2E= pnpm preview --port 4173 --strictPort",
      url: "http://localhost:4173",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
