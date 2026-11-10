// 对 packages/* 和 apps/* 里每个带 tsconfig.json 的目录跑 tsc --noEmit。新增的包/应用自动纳入，不用改根 package.json。
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
let failed = 0;
for (const root of ["packages", "apps"]) {
  if (!existsSync(root)) continue;
  for (const d of readdirSync(root)) {
    const dir = join(root, d);
    if (!existsSync(join(dir, "tsconfig.json"))) continue;
    try { execFileSync("npx", ["tsc", "--noEmit", "-p", dir], { stdio: "inherit" }); }
    catch { failed++; console.error(`typecheck failed: ${dir}`); }
  }
}
process.exit(failed ? 1 : 0);
