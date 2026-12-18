import { atLeast, UNKNOWN_RESPONSE } from "./constants";
import type { Answer } from "./types";

export const TOO_FAST_MS = 3000;

export const LONG_PAUSE_MS = 3 * 60_000;
export const PAUSE_WINDOW = 4;
export const PAUSE_BEFORE_RIGHT_BELOW_PERCENT = 70;

export type HelpAnswer = "yes" | "a-little" | "no";
export const HELP_ANSWERS: readonly HelpAnswer[] = ["yes", "a-little", "no"];
export const isHelpAnswer = (value: unknown): value is HelpAnswer => HELP_ANSWERS.includes(value as HelpAnswer);

export type Flag =
  | { kind: "helped"; answer: Exclude<HelpAnswer, "no"> }
  | { kind: "too-fast"; questionIds: string[]; right: number }
  | { kind: "pause-then-perfect"; questionId: string; pauseMs: number; rightBefore: number };

export function flagsFor(answers: readonly Answer[], help: HelpAnswer | null): Flag[] {
  const flags: Flag[] = [];
  if (help === "yes" || help === "a-little") flags.push({ kind: "helped", answer: help });
  const fast = answers.filter((a) => a.response !== UNKNOWN_RESPONSE && a.timeMs < TOO_FAST_MS);
  if (fast.length > 0) flags.push({ kind: "too-fast", questionIds: fast.map((a) => a.questionId), right: fast.filter((a) => a.correct).length });
  answers.forEach((a, i) => {
    if (a.timeMs < LONG_PAUSE_MS || i < PAUSE_WINDOW || i + PAUSE_WINDOW > answers.length) return;
    const after = answers.slice(i, i + PAUSE_WINDOW);
    const rightBefore = answers.slice(i - PAUSE_WINDOW, i).filter((b) => b.correct).length;
    if (after.every((b) => b.correct) && !atLeast(rightBefore, PAUSE_WINDOW, PAUSE_BEFORE_RIGHT_BELOW_PERCENT)) {
      flags.push({ kind: "pause-then-perfect", questionId: a.questionId, pauseMs: a.timeMs, rightBefore });
    }
  });
  return flags;
}

export const HELP_FAST_RIGHT_MIN = 3;

export function helpLikely(flags: readonly Flag[] | undefined): boolean {
  return (flags ?? []).some((f) => f.kind !== "too-fast" || f.right >= HELP_FAST_RIGHT_MIN);
}
