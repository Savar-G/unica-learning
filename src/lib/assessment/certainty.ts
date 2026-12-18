import { STRAND_DEVELOPING_PERCENT, STRAND_SECURE_PERCENT, WORKING_LEVEL_PERCENT, atLeast } from "./constants";
import type { Level, LevelResult, StrandStatus } from "./types";

export type Certainty = "clear" | "early-sign";

export function strandStatus(correct: number, total: number): StrandStatus {
  if (atLeast(correct, total, STRAND_SECURE_PERCENT)) return "secure";
  if (atLeast(correct, total, STRAND_DEVELOPING_PERCENT)) return "developing";
  return "needs-attention";
}

export function strandCertainty(correct: number, total: number): Certainty {
  const status = strandStatus(correct, total);
  return strandStatus(correct + 1, total + 1) === status && strandStatus(correct, total + 1) === status ? "clear" : "early-sign";
}

export function workingLevelOf(levels: readonly LevelResult[]): Level {
  const cleared = levels.filter((l) => atLeast(l.correct, l.total, WORKING_LEVEL_PERCENT));
  return cleared.length > 0 ? cleared[cleared.length - 1].level : (Math.max(0, levels[0].level - 1) as Level);
}

export function levelCertainty(levels: readonly LevelResult[]): Certainty {
  if (!levels.some((l) => atLeast(l.correct, l.total, WORKING_LEVEL_PERCENT))) return "early-sign";
  const working = workingLevelOf(levels);
  const changes = levels.some((_, i) =>
    [1, 0].some((right) => workingLevelOf(levels.map((l, j) => (j === i ? { ...l, correct: l.correct + right, total: l.total + 1 } : l))) !== working),
  );
  return changes ? "early-sign" : "clear";
}

export function storedLevelCertainty(level: { confidence: "normal" | "low"; certainty?: Certainty }): Certainty | undefined {
  return level.certainty && level.confidence === "low" ? "early-sign" : level.certainty;
}
