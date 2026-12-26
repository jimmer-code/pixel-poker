import { fileURLToPath } from "node:url";
import { createReadStream, existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { extname, relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const e2eServerPort = process.env.PP_E2E_SERVER_PORT ?? "8791";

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

// 浏览器端 advisor / explain 的数据仍以仓库 data/ 为唯一来源：开发服务器按
// /data/... 读取，生产构建把同一批文件拷进 dist/data/...，避免把数据复制成两份。
const repoDataDir = resolve(fileURLToPath(new URL("../../data", import.meta.url)));
const copyDataFiles: Plugin = {
  name: "copy-pixel-poker-data",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url?.split("?", 1)[0] ?? "";
      if (!url.startsWith("/data/")) {
        next();
        return;
      }
      const rel = decodeURIComponent(url.slice("/data/".length));
      const file = resolve(repoDataDir, rel);
      if (!file.startsWith(`${repoDataDir}${sep}`) || !existsSync(file) || !statSync(file).isFile()) {
        next();
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", contentType(extname(file)));
      createReadStream(file).pipe(res);
    });
  },
  generateBundle() {
    for (const { file, output } of browserDataFiles()) {
      this.emitFile({
        type: "asset",
        fileName: `data/${output}`,
        source: readFileSync(file),
      });
    }
  },
};

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(file));
    else out.push(file);
  }
  return out;
}

/** 生产页面只需要 advisor/explain 的运行时数据；不要把 sample/preflop 全库重复拷进 dist。 */
function browserDataFiles(): { file: string; output: string }[] {
  const out: { file: string; output: string }[] = [];
  const addDir = (dir: string, prefix: string): void => {
    for (const file of walkFiles(dir)) {
      out.push({ file, output: `${prefix}/${relative(dir, file).split(sep).join("/")}` });
    }
  };
  addDir(resolve(repoDataDir, "solves/lib"), "solves/lib");
  addDir(resolve(repoDataDir, "coach"), "coach");
  addDir(resolve(repoDataDir, "bet-trees"), "bet-trees");
  addDir(resolve(repoDataDir, "preflop"), "preflop");
  addDir(resolve(repoDataDir, "scenarios"), "scenarios");
  const flopIndex = resolve(repoDataDir, "flops/index.json");
  out.push({ file: flopIndex, output: "flops/index.json" });
  return out;
}

function contentType(ext: string): string {
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".jsonl") return "application/json; charset=utf-8";
  if (ext === ".yaml" || ext === ".yml") return "text/yaml; charset=utf-8";
  if (ext === ".wasm") return "application/wasm";
  if (ext === ".ppflop") return "application/octet-stream";
  return "application/octet-stream";
}

export default defineConfig({
  plugins: [react(), fixSolverWorkerUrl, copyDataFiles],
  // 求解 Worker 用 { type: "module" } 创建，worker 产物必须是 ES 模块
  // （默认 iife 遇到代码分割会报 Invalid value "iife"）。
  worker: { format: "es" },
  server: {
    headers: crossOriginIsolation,
    // 联机开发代理：/api 建房、/ws 牌局（apps/server 默认监听 8791）。
    proxy: {
      "/api": { target: `http://127.0.0.1:${e2eServerPort}`, changeOrigin: true },
      "/ws": { target: `ws://127.0.0.1:${e2eServerPort}`, ws: true },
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
        calc: fileURLToPath(new URL("./calc.html", import.meta.url)),
        privacy: fileURLToPath(new URL("./privacy.html", import.meta.url)),
        terms: fileURLToPath(new URL("./terms.html", import.meta.url)),
        refund: fileURLToPath(new URL("./refund.html", import.meta.url)),
      },
    },
  },
});
