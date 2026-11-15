import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const RECORDS = JSON.parse(fs.readFileSync(path.resolve("e2e/fixtures/hand-records.json"), "utf8")) as unknown[];

async function seedReview(page: Page): Promise<void> {
  await page.addInitScript((records) => {
    localStorage.setItem("pp.handRecords.v1", JSON.stringify(records));
  }, RECORDS);
}

async function auditContrast(page: Page, label: string): Promise<void> {
  const failures = await page.evaluate(() => {
    type Rgb = [number, number, number];
    const parse = (value: string): { rgb: Rgb; alpha: number } | null => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
      return { rgb: [parts[0]!, parts[1]!, parts[2]!], alpha: parts[3] === undefined ? 1 : parts[3]! };
    };
    const luminance = ([r, g, b]: Rgb): number => {
      const linear = (n: number): number => {
        const v = n / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
    };
    const contrast = (a: Rgb, b: Rgb): number => {
      const hi = Math.max(luminance(a), luminance(b));
      const lo = Math.min(luminance(a), luminance(b));
      return (hi + 0.05) / (lo + 0.05);
    };
    const visible = (el: Element): boolean => {
      const node = el as HTMLElement;
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0.02 && box.width > 0 && box.height > 0;
    };
    const isCard = (el: Element): boolean => {
      const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
      return /(^|\s)(pt-card|mini-card|learn-pcard|learn-deck-cell|card-pick)(\s|$)/.test(cls) || el.closest(".pt-card, .mini-card, .learn-pcard, .learn-deck-cell, .card-pick") !== null;
    };
    const background = (el: Element): Rgb => {
      let node: Element | null = el;
      while (node) {
        const parsed = parse(getComputedStyle(node).backgroundColor);
        if (parsed && parsed.alpha >= 0.98) return parsed.rgb;
        node = node.parentElement;
      }
      return [8, 14, 12];
    };
    const out: { text: string; ratio: number; color: string; background: string }[] = [];
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      if (!visible(el) || isCard(el)) continue;
      const hasDirectText = Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "");
      if (!hasDirectText) continue;
      const style = getComputedStyle(el);
      const fg = parse(style.color);
      if (!fg || fg.alpha < 0.98) continue;
      const bg = background(el);
      const ratio = contrast(fg.rgb, bg);
      if (ratio < 3) {
        out.push({ text: (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80), ratio, color: style.color, background: `rgb(${bg.join(",")})` });
      }
    }
    return out;
  });
  expect(failures, `${label} contrast failures`).toEqual([]);
}

test("review7 可见文字对比度：学习四页签、快练、首页、复盘、算牌器", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.mouse.move(0, 0);

  await page.goto("/?seed=20240607");
  await page.getByTestId("open-learn").click();
  await expect(page.getByTestId("arena-list")).toBeVisible({ timeout: 30_000 });
  for (const tab of ["arena", "wrongbook", "handbook", "ability"] as const) {
    await page.getByTestId(`tab-${tab}`).click();
    await page.mouse.move(0, 0);
    await auditContrast(page, `learn-${tab}`);
  }

  await page.goto("/");
  await page.mouse.move(0, 0);
  await auditContrast(page, "home");

  await page.getByTestId("open-practice").click();
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  await page.mouse.move(0, 0);
  await auditContrast(page, "practice");

  await seedReview(page);
  await page.goto("/");
  await page.getByTestId("open-review").click();
  await expect(page.getByTestId("review-list")).toBeVisible();
  await page.mouse.move(0, 0);
  await auditContrast(page, "review");

  await page.goto("/calc.html");
  await page.mouse.move(0, 0);
  await auditContrast(page, "calc");
});
