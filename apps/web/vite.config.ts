import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 浏览器求解器（PLAN 7.2）需要 SharedArrayBuffer，页面必须跨域隔离。
// 开发服务器和 preview 都要带这两个响应头；上线时由 Caddy 负责。
const crossOriginIsolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react()],
  server: {
    headers: crossOriginIsolation,
    // 联机开发代理：/api 建房、/ws 牌局（apps/server 默认监听 8791）。
    proxy: {
      "/api": { target: "http://127.0.0.1:8791", changeOrigin: true },
      "/ws": { target: "ws://127.0.0.1:8791", ws: true },
    },
  },
  preview: { headers: crossOriginIsolation },
  // @pp/* 直接导出 TS 源码，交给 Vite 处理，不要预打包。
  optimizeDeps: { exclude: ["@pp/engine", "@pp/evaluator", "@pp/bots", "@pp/strategy", "@pp/solver"] },
  // 多页面入口：主游戏 + 原型页（T-12）。原型独立，不改现有牌桌。
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        prototypes: fileURLToPath(new URL("./prototypes.html", import.meta.url)),
      },
    },
  },
});
