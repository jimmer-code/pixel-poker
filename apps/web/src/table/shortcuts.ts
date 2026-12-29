import type { Choice } from "./choices";

export function shortcutKey(event: KeyboardEvent): string | null {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return null;
  const target = event.target;
  if (target && target instanceof HTMLElement && (target.isContentEditable || target.closest("input, select, textarea"))) return null;
  return event.key.toLowerCase();
}

export function choiceForKey(choices: Choice[], key: string, drill: boolean): Choice | undefined {
  if (/^[1-9]$/.test(key)) return choices[Number(key) - 1];
  if (key === "f") return choices.find((c) => c.kind === "fold");
  if (key === "c") return choices.find((c) => c.kind === "check" || c.kind === "call");
  if (key === "r" && !drill) return choices.find((c) => c.kind === "bet" || c.kind === "raise");
  if (key === "a") return choices.find((c) => c.kind === "allin");
  return undefined;
}
