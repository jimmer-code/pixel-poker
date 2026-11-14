import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// packages/advisor/src/env/browser.ts 建求解 Worker 的写法有两个打包问题：
// 1) `new URL("../../solver/src/worker.ts", import.meta.url)` 少了一级 ../
//    （实际指向 packages/advisor/solver/，dev 和 build 下都是 404）；
// 2) 构造走的是动态 globalThis 查到的 `new W(...)`，Vite 只探测字面
//    `new Worker(new URL(...))`，否则会把 worker.ts 当静态资源内联成
//    data: URL（原始 TS，Worker 起不来）。W 已判空且就是 globalThis.Worker，
//    改成字面 `new Worker(` 语义不变。
// packages/** 不在 T-24 白名单，打包层在 transform 里修这两处；上游修好后
// 本替换自然不再命中，可以删。
const fixSolverWorkerUrl: Plugin = {
  name: "fix-solver-worker-url",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("/packages/advisor/src/env/browser.ts")) return null;
    const fixed = code
      .replace('"../../solver/src/worker.ts"', '"../../../solver/src/worker.ts"')
      .replace("new W(new URL(", "new Worker(new URL(");
    return fixed === code ? null : { code: fixed, map: null };
  },
};

// 浏览器求解器（PLAN 7.2）需要 SharedArrayBuffer，页面必须跨域隔离。
// 开发服务器和 preview 都要带这两个响应头；上线时由 Caddy 负责。
const crossOriginIsolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react(), fixSolverWorkerUrl],
  // 求解 Worker 用 { type: "module" } 创建，worker 产物必须是 ES 模块
  // （默认 iife 遇到代码分割会报 Invalid value "iife"）。
  worker: { format: "es" },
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
