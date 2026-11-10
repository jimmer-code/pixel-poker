// 翻牌规范化 / 代表翻牌 / 花色置换 的行为测试。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Card } from "@pp/evaluator";
import {
  canonicalFlop,
  flopShape,
  flopDistance,
  registerFlopIndex,
  representativeOf,
  suitPermutation,
  applySuitPermutation,
  remapHands,
  type FlopIndex,
} from "../src/index";

const c = (s: string): Card[] => [s.slice(0, 2), s.slice(2, 4), s.slice(4, 6)] as Card[];

describe("canonicalFlop", () => {
  it("同构翻牌得到同一 key", () => {
    // 彩虹
    expect(canonicalFlop(c("AsKdQh"))).toBe(canonicalFlop(c("AhQsKd")));
    expect(canonicalFlop(c("AsKdQh"))).toBe("AaKbQc");
    // 同花
    expect(canonicalFlop(c("AsKsQs"))).toBe(canonicalFlop(c("AhKhQh")));
    expect(canonicalFlop(c("AsKsQs"))).toBe("AaKaQa");
    // 对子两色面：K 与哪张对子牌同花色属同一同构类
    expect(canonicalFlop(c("AsAhKs"))).toBe(canonicalFlop(c("AsAhKh")));
    expect(canonicalFlop(c("AcAdKc"))).toBe(canonicalFlop(c("AsAhKs")));
    // 三条
    expect(canonicalFlop(c("AsAhAd"))).toBe(canonicalFlop(c("AcAhAs")));
    expect(canonicalFlop(c("AsAhAd"))).toBe("AaAbAc");
    // 对子低位的两色面
    expect(canonicalFlop(c("Kd5d5h"))).toBe(canonicalFlop(c("Kh5h5d")));
  });

  it("非法输入抛错", () => {
    expect(() => canonicalFlop(c("AsKd"))).toThrow();
    expect(() => canonicalFlop(c("AsAsKd"))).toThrow();
    expect(() => canonicalFlop(["Xs", "Kd", "Qh"] as unknown as Card[])).toThrow();
  });
});

describe("flopShape / flopDistance", () => {
  it("纹理分类正确（规范序下与花色无关）", () => {
    expect(flopShape(c("AsKsQs"))).toMatchObject({ pairing: "unpaired", suitShape: "mono" });
    expect(flopShape(c("AsKdQh")).suitShape).toBe("rainbow");
    // 对子两色面：同构成员必须得到同一 shape（tt 位按规范序定）
    expect(flopShape(c("AsAhKs"))).toEqual(flopShape(c("AsAhKh")));
    expect(flopShape(c("AsAhKs")).suitShape).toBe("tt1");
    expect(flopShape(c("Kd5d5h"))).toMatchObject({ pairing: "paired", suitShape: "tt1" });
    expect(flopShape(c("Kd5h5c")).suitShape).toBe("rainbow");
    expect(flopShape(c("AsAhAd")).pairing).toBe("trips");
    // 普通两色面的 odd 位
    expect(flopShape(c("AsKdQd")).suitShape).toBe("tt0"); // A 是单花色
    expect(flopShape(c("AdKdQs")).suitShape).toBe("tt2"); // Q 是单花色
  });

  it("距离：纹理差 > 花色差 > 点数差", () => {
    const a = flopShape(c("AsKdQh")); // unpaired rainbow
    expect(flopDistance(a, a)).toBe(0);
    const rainbowNear = flopShape(c("AsKdJh")); // 点数差 1
    const ttSame = flopShape(c("AsKdQd")); // 花色结构差
    const paired = flopShape(c("AsAhKd")); // 对子结构差
    expect(flopDistance(a, rainbowNear)).toBeLessThan(flopDistance(a, ttSame));
    expect(flopDistance(a, ttSame)).toBeLessThan(flopDistance(a, paired));
  });
});

describe("suitPermutation / remapHands", () => {
  it("置换把 rep 牌面映到 actual 牌面（逐位置一致）", () => {
    const rep = c("AsAhKs"); // 对子两色面 canonical AaAbKa
    const actual = c("AcAdKc");
    const perm = suitPermutation(rep, actual);
    expect(perm.s).toBe("c");
    expect(perm.h).toBe("d");
    // 剩余花色补齐为双射
    expect(new Set(Object.values(perm)).size).toBe(4);
    // 牌面映射：rep 每张牌映到 actual 的牌
    expect(applySuitPermutation("AsAhKs", perm)).toBe("AcAdKc");
  });

  it("remapHands：底牌组合按置换改写且不撞上 actual 牌面", () => {
    const rep = c("AsKdQd");
    const actual = c("AhKcQc"); // 与 rep 同构（AaKbQb）：s→h, d→c
    const hands = ["5s6d", "7h8c", "2d3s"];
    const out = remapHands(hands, rep, actual);
    const board = new Set(actual);
    for (const h of out) {
      const cards = [h.slice(0, 2), h.slice(2, 4)];
      for (const cc of cards) expect(board.has(cc as Card)).toBe(false);
    }
    // 置换是双射：映后再映回（反置换）应还原
    const back = suitPermutation(actual, rep);
    expect(out.map((h) => applySuitPermutation(h, back))).toEqual(hands);
  });

  it("非同构翻牌抛错", () => {
    expect(() => suitPermutation(c("AsKdQd"), c("AsKdQh"))).toThrow();
  });
});

describe("data/flops/index.json 与 representativeOf", () => {
  const idx = JSON.parse(
    readFileSync(fileURLToPath(new URL("../../../data/flops/index.json", import.meta.url)), "utf8"),
  ) as FlopIndex;
  registerFlopIndex(idx);

  it("1755 个规范形，权重和 = 22100", () => {
    expect(idx.flops).toHaveLength(1755);
    expect(idx.flops.reduce((s, f) => s + f.weight, 0)).toBe(22100);
    expect(new Set(idx.flops.map((f) => f.key)).size).toBe(1755);
  });

  it("example 的 canonical key 与自身 key 一致；map 覆盖全部规范形", () => {
    for (const f of idx.flops) {
      expect(canonicalFlop(f.example)).toBe(f.key);
      expect(idx.map[f.key]).toBeTypeOf("number");
    }
    for (const r of idx.reps) {
      expect(canonicalFlop(r.flop)).toBe(r.key);
    }
  });

  it("代表翻牌映射到自己且 exact=true", () => {
    const rep = idx.reps[0]!;
    const got = representativeOf(rep.flop);
    expect(got.flop).toEqual(rep.flop);
    expect(got.exact).toBe(true);
  });

  it("同构翻牌映射结果相同", () => {
    // 取一个非代表的规范形，让两个不同花色实例进来
    const entry = idx.flops.find((f) => !idx.reps.some((r) => r.key === f.key))!;
    const repA = representativeOf(entry.example);
    // 构造一个同构变体：交换 s↔h
    const variant = entry.example.map(
      (x) => (x[0]! + (x[1] === "s" ? "h" : x[1] === "h" ? "s" : x[1])) as Card,
    );
    const repB = representativeOf(variant);
    expect(repB.flop).toEqual(repA.flop);
    expect(repA.exact).toBe(false);
  });

  it("映射到的代表是距离最小的那个（抽查）", () => {
    // 对所有规范形逐一验证：map 值确实是 reps 中 flopDistance 最小者（并列取 key 小者）
    for (const f of idx.flops.slice(0, 400)) {
      const s = flopShape(f.example);
      let best = 0;
      let bestD = Infinity;
      idx.reps.forEach((r, i) => {
        const d = flopDistance(s, flopShape(r.flop));
        if (d < bestD || (d === bestD && r.key < idx.reps[best]!.key)) {
          bestD = d;
          best = i;
        }
      });
      expect(idx.map[f.key]).toBe(best);
    }
  });
});
