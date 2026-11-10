import { defineConfig } from "vitest/config";
// 属性测试和穷举胜率测试单个就要几秒，默认 5 秒超时在机器忙时会偶发失败。
// 各 app 如需浏览器/DOM 环境，在自己目录放 vitest 配置并用 projects；这里只收 Node 环境的单测。
export default defineConfig({ test: { testTimeout: 30_000, include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"] } });
