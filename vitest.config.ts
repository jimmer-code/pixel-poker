import { defineConfig } from "vitest/config";

// 各 app 如需浏览器/DOM 环境，在自己目录放 vitest 配置并用 projects；这里只收 Node 环境的单测。
const include = ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "apps/*/src/**/*.test.ts"];

// 慢测试归到 slow project（pnpm test:slow）：求解器真实迭代（分钟级）、
// 10 万手基准、drills 全量自洽性。pnpm check 各组分开顺序跑。
const slowInclude = [
  "packages/solver/test/**/*.test.ts",
  "packages/bots/test/perf.test.ts",
  "packages/drills/test/drills.test.ts",
];

// 联机对局测试（apps/server）：进程内起真实 WS 服务 + 客户端 + Bot，断言带墙钟截止
//（audit 45s/15 手、game 60s/50 手、waitNext 10s/条）。单独成组有两个原因：
// 1. 与 CPU 密集测试同池跑会被拖慢，挤占内部截止的余量；
// 2. 历史上的随机停滞已根治：autoplay 客户端只跟注不补码，玩家 bust 光后
//    participants()<2 服务器合法停发（实测约 20%~30%/run）。现在 TestClient 在
//    allowRebuy 房内筹码归零即自动补码（helpers.ts），audit/game 两房都开了补码，
//    牌桌不再合法停摆，retry 置 0——再失败就是真回归。
const netInclude = ["apps/server/test/**/*.test.ts"];

export default defineConfig({
  test: {
    projects: [
      // 注意：projects 下根级 testTimeout 不会传进 project，必须写在各 project 内。
      // 属性测试和穷举胜率测试单个就要几秒，默认 5 秒超时在机器忙时会偶发失败。
      { test: { name: "fast", testTimeout: 30_000, include, exclude: [...slowInclude, ...netInclude, "**/node_modules/**", "**/dist/**"] } },
      { test: { name: "net", testTimeout: 30_000, include: netInclude, retry: 0 } },
      // 慢组放宽到 10 分钟：求解迭代和大样本模拟在负载高的机器上明显变慢。
      { test: { name: "slow", testTimeout: 600_000, include: slowInclude } },
    ],
  },
});
