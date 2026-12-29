import { describe, expect, it } from "vitest";
import { buildChoices } from "../src/table/choices";
import { choiceForKey, shortcutKey } from "../src/table/shortcuts";

const choices = buildChoices({
  legal: { seat: 0, canFold: true, canCheck: false, callAmount: 100, betRange: { kind: "raise", min: 200, max: 5000 } },
  pot: 500, bigBlind: 100, committed: 0,
}, "turn");

describe("训练键盘", () => {
  it("1–5 与合法动作的显示顺序一致，忽略越界数字", () => {
    expect(choices.map((choice) => choice.kind)).toEqual(["fold", "call", "raise", "raise", "allin"]);
    for (const [i, choice] of choices.entries()) {
      expect(choiceForKey(choices, String(i + 1), true)).toBe(choice);
    }
    for (const key of ["0", "6", "12", " "]) expect(choiceForKey(choices, key, true)).toBeUndefined();
  });

  it("训练保留 R 给矩阵，实战 R 仍加注", () => {
    expect(choiceForKey(choices, "r", true)).toBeUndefined();
    expect(choiceForKey(choices, "r", false)).toBe(choices[2]);
    expect(choiceForKey(choices, "c", true)).toBe(choices[1]);
    expect(choiceForKey(choices, "f", true)).toBe(choices[0]);
    expect(choiceForKey(choices, "a", true)).toBe(choices[4]);
  });

  it("识别大小写，忽略长按、输入法、组合键和已消费事件", () => {
    const key = (props: Partial<KeyboardEvent>) => shortcutKey({ key: "R", target: null, ...props } as KeyboardEvent);
    expect(key({})).toBe("r");
    expect(key({ key: "Enter" })).toBe("enter");
    expect(key({ key: " " })).toBe(" ");
    for (const flag of ["repeat", "isComposing", "metaKey", "altKey", "ctrlKey", "defaultPrevented"]) {
      expect(key({ [flag]: true })).toBeNull();
    }
  });
});
