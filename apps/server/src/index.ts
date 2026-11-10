// 入口：`pnpm --filter server start`。
// 配置全走环境变量（.env.example）；同目录有 .env 就自动加载（Node 原生能力）。
import { existsSync } from "node:fs";
import { configFromEnv } from "./env";
import { createGameServer } from "./server";

if (existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch {
    /* .env 格式错误时按没有它处理 */
  }
}

const config = configFromEnv();
const server = createGameServer(config);
await server.app.listen({ host: config.host, port: config.port });
console.log(`pixel-poker server listening on http://${config.host}:${config.port}`);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
