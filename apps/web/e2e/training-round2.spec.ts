import { expect, test } from "@playwright/test";

type TrainingSeed = {
  logs: unknown[];
  spots: Record<string, unknown>;
};

async function putTrainingData(page: import("@playwright/test").Page, value: TrainingSeed): Promise<void> {
  await page.evaluate(async (data) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-training", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(data, "training-data");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, value);
}

async function clearTrainingData(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-training", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put({ logs: [], spots: {} }, "training-data");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase("pixel-poker-learn");
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });
    localStorage.clear();
  });
}

test("首页漏洞练习进入快练并写入 drill 日志", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto("/?seed=37");
  await clearTrainingData(page);
  const now = Date.now();
  await putTrainingData(page, {
    logs: [{
      at: now,
      kind: "table",
      spotId: "seed-spot",
      street: "preflop",
      conceptIds: ["preflop.rfi", "preflop.rfi.BTN"],
      source: "L1",
      grade: "mistake",
      evLossPotPct: null,
      evLossBb: null,
    }],
    spots: {},
  });
  await page.reload();
  const report = page.getByTestId("leak-report");
  await expect(report).toContainText("BTN 开池");
  await report.getByRole("button", { name: "练这个" }).click();
  await expect(page.getByTestId("practice-screen")).toBeVisible();
  await expect(page.getByTestId("spot-trainer")).toHaveAttribute("data-concepts", /preflop\.rfi\.BTN/);
  const action = page.locator("[data-testid=spot-actions] .ap-row button").first();
  await expect(action).toBeEnabled({ timeout: 30_000 });
  await action.click();
  await expect(page.getByTestId("spot-reveal")).toHaveCount(1);
  await page.getByTestId("spot-next").click();
  await page.evaluate(async () => {
    const flush = (window as Window & { __PP_TRAINING_FLUSH__?: Promise<void> }).__PP_TRAINING_FLUSH__;
    await flush;
  });
  const stored = await page.evaluate(() => new Promise<TrainingSeed | undefined>((resolve) => {
    const request = indexedDB.open("pixel-poker-training", 1);
    request.onerror = () => resolve(undefined);
    request.onsuccess = () => {
      const get = request.result.transaction("kv", "readonly").objectStore("kv").get("training-data");
      get.onsuccess = () => resolve(get.result as TrainingSeed | undefined);
      get.onerror = () => resolve(undefined);
    };
  }));
  expect(stored?.logs.length).toBe(2);
  expect(stored?.logs.some((row) => (row as { kind?: string }).kind === "drill")).toBe(true);
});

test("每日训练 debug 手数可跑完四步并与日志相符", async ({ page }) => {
  await page.goto("/?dailyHands=2&seed=37&speed=max");
  await clearTrainingData(page);
  await page.reload();
  await page.getByTestId("open-daily").click();
  await page.getByTestId("daily-skip").click();
  await expect(page.getByTestId("daily-leaks")).toBeVisible();
  await expect(page.getByTestId("daily-leaks")).toContainText("摸底题");
  await page.getByTestId("daily-skip").click();
  await page.getByTestId("daily-start-hands").click();
  await expect(page.getByTestId("daily-summary")).toBeVisible({ timeout: 60_000 });
  const decisions = Number(await page.getByTestId("daily-decisions").textContent());
  expect(Number.isFinite(decisions)).toBe(true);
  expect(await page.getByTestId("daily-loss").textContent()).toMatch(/bb$|EV (n\/a|未知) · \d+ (mistake|mistakes|次失误)|^—$/);
  await expect(page.getByTestId("daily-session-profit")).toHaveText(/[+-]?\d+\.\d{2}bb/);
  await page.evaluate(async () => {
    const flush = (window as Window & { __PP_TRAINING_FLUSH__?: Promise<void> }).__PP_TRAINING_FLUSH__;
    await flush;
  });
  const logs = await page.evaluate(() => new Promise<unknown[]>((resolve) => {
    const request = indexedDB.open("pixel-poker-training", 1);
    request.onerror = () => resolve([]);
    request.onsuccess = () => {
      const get = request.result.transaction("kv", "readonly").objectStore("kv").get("training-data");
      get.onsuccess = () => resolve(((get.result as TrainingSeed | undefined)?.logs ?? []) as unknown[]);
      get.onerror = () => resolve([]);
    };
  }));
  const trusted = logs.filter((row) => ["L1", "L2", "L3"].includes((row as { source?: string }).source ?? ""));
  expect(decisions).toBe(trusted.length);
});

test("错题本的实战题可重练进入 SpotTrainer", async ({ page }) => {
  // 错题本是 Pro 功能：用例模拟一张有效的 Pro 授权（只写本地存储，不联网）。
  await page.addInitScript(() => {
    localStorage.setItem("pixel-poker.license", JSON.stringify({ key: "e2e", active: true, tier: "pro", planCode: "lifetime", expiresAt: null, emailMasked: null, checkedAt: Date.now() }));
  });
  const spotId = "hand:seed:1#1";
  const obs = {
    handId: 1,
    seat: 0,
    holeCards: ["As", "Kd"],
    board: [],
    street: "preflop",
    button: 0,
    smallBlind: 1,
    bigBlind: 2,
    seats: [
      { seat: 0, playerId: "hero", name: "Hero", stack: 100, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
      { seat: 1, playerId: "villain", name: "Villain", stack: 100, committedThisStreet: 2, folded: false, allIn: false, inHand: true },
    ],
    pot: 3,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 2, betRange: { kind: "raise", min: 4, max: 100 } },
    events: [],
  };
  await page.goto("/?seed=37");
  await clearTrainingData(page);
  await putTrainingData(page, {
    logs: [{ at: Date.now(), kind: "table", spotId, street: "preflop", conceptIds: ["preflop.rfi"], source: "L1", grade: "mistake", evLossPotPct: null, evLossBb: null }],
    spots: { [spotId]: { id: spotId, obs, heroSeat: 0, origin: "hand", conceptIds: ["preflop.rfi"], label: "实战错题 · 翻前" } },
  });
  await page.evaluate(async ({ dueAt, spotId: seedSpotId }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-learn", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onsuccess = () => {
        const state = {
          schema: 1,
          mastery: { events: [], nextSeq: 1 },
          assist: { auto: {}, manual: {} },
          wrongbook: { items: [{ id: "w1", key: `hand:${seedSpotId}#`, kind: "hand", ref: seedSpotId, conceptIds: ["preflop.rfi"], addedAt: dueAt, reps: 0, ef: 2.5, intervalDays: 0, dueAt, lastReviewAt: null, lastQuality: null }], nextSeq: 2 },
          chapters: {},
          graduation: { hands: 0, decisions: 0, evLossSumPotPct: 0, blunders: 0 },
        };
        const tx = request.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(state, "progress");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  }, { dueAt: Date.now(), spotId });
  await page.reload();
  await page.getByTestId("open-learn").click();
  await page.getByTestId("tab-wrongbook").click();
  await expect(page.getByTestId("table-wrongbook")).toBeVisible();
  await page.getByRole("button", { name: "重练" }).click();
  await expect(page.getByTestId("practice-screen")).toBeVisible();
  await expect(page.getByTestId("spot-trainer")).toHaveAttribute("data-origin", "hand");
});
