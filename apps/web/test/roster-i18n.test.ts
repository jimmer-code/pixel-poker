import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  NICKNAME_POOLS,
  ROSTER_MODES,
  ROSTER_STYLES,
  ROSTER_STYLE_LABELS,
  opponentNames,
  rosterBots,
  type TableRoster,
} from "../src/game/roster";
import { SEAT_STYLE_MARK, SEAT_STYLES } from "../src/table/seatStyle";

const CJK = /[\u3400-\u9fff]/;

describe("roster and seatStyle i18n (en)", () => {
  afterEach(() => {
    setLocale("zh");
  });

  it("returns English labels, nicknames, and <=3-char style badges with no CJK", () => {
    setLocale("en");
    for (const style of ROSTER_STYLES) {
      expect(ROSTER_STYLE_LABELS[style]).not.toMatch(CJK);
      for (const name of NICKNAME_POOLS[style]) {
        expect(name).not.toMatch(CJK);
      }
    }
    for (const mode of ROSTER_MODES) {
      expect(mode.label).not.toMatch(CJK);
      expect(mode.hint).not.toMatch(CJK);
    }
    for (const diff of DIFFICULTIES) {
      expect(DIFFICULTY_LABELS[diff]).not.toMatch(CJK);
    }
    for (const style of SEAT_STYLES) {
      const mark = SEAT_STYLE_MARK[style];
      expect(mark).not.toMatch(CJK);
      expect(mark.length).toBeGreaterThan(0);
      expect(mark.length).toBeLessThanOrEqual(3);
    }
    expect(SEAT_STYLE_MARK).toMatchObject({
      novice: "NEW",
      rock: "ROK",
      maniac: "MAN",
      fish: "FSH",
      reg: "REG",
      gto: "GTO",
    });

    const mixed: TableRoster = {
      mode: "mixed",
      seats: ["novice", "novice", "novice", "novice", "novice"],
      difficulty: "normal",
    };
    const names = opponentNames(mixed);
    for (const name of names) expect(name).not.toMatch(CJK);
    expect(rosterBots(mixed).map((b) => b.name)).toEqual(names);
  });

  it("keeps Chinese labels and marks when locale is zh", () => {
    setLocale("zh");
    expect(ROSTER_STYLE_LABELS.rock).toBe("岩石");
    expect(DIFFICULTY_LABELS.hard).toBe("困难");
    expect(SEAT_STYLE_MARK.rock).toBe("岩");
    expect(SEAT_STYLE_MARK.maniac).toBe("疯");
    expect(SEAT_STYLE_MARK.fish).toBe("鱼");
  });
});
