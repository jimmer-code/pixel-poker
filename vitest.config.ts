import { defineConfig } from "vitest/config";
// 属性测试和穷举胜率测试单个就要几秒，默认 5 秒超时在机器忙时会偶发失败。
export default defineConfig({ test: { testTimeout: 30_000, include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/src/**/*.test.ts"] } });
