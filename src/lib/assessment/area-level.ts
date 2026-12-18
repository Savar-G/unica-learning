import { workingLevelOf, type Certainty } from "./certainty";
import { AREA_MINIMUM_ANSWERS, WORKING_LEVEL_PERCENT, atLeast, bandFor } from "./constants";
import type { Grade, Level, LevelResult, ReportedStrand } from "./types";

export interface AreaAnswer {
  area: ReportedStrand;
  level: Level;
  correct: boolean;
}

export type AreaLabel = "ahead" | "at-grade" | "building-up";
export type AreaBasis = "area" | "estimate" | "overall";

export interface AreaLevel {
  area: ReportedStrand;
  level: Level;
  label: AreaLabel;
  certainty: Certainty;
  basis: AreaBasis;
}

export interface AreaLevelInput {
  answers: readonly AreaAnswer[];
  schoolGrade: Grade;
  workingLevel: Level;
}

function tallyByLevel(answers: readonly AreaAnswer[]): LevelResult[] {
  return [...new Set(answers.map((a) => a.level))]
    .sort((a, b) => a - b)
    .map((level) => {
      const at = answers.filter((a) => a.level === level);
      return { level, correct: at.filter((a) => a.correct).length, total: at.length };
    });
}

function barOf(levels: readonly LevelResult[], overall: Level): { level: Level; basis: AreaBasis } {
  const enough = levels.filter((l) => l.total >= AREA_MINIMUM_ANSWERS);
  if (enough.length === 0) return { level: overall, basis: "overall" };
  return {
    level: workingLevelOf(enough),
    basis: enough.some((l) => atLeast(l.correct, l.total, WORKING_LEVEL_PERCENT)) ? "area" : "estimate",
  };
}

function certaintyOf(levels: readonly LevelResult[], overall: Level, bar: { level: Level; basis: AreaBasis }): Certainty {
  if (bar.basis !== "area") return "early-sign";
  const moves = levels.some((_, i) =>
    [1, 0].some((right) => {
      const next = barOf(levels.map((l, j) => (j === i ? { ...l, correct: l.correct + right, total: l.total + 1 } : l)), overall);
      return next.level !== bar.level || next.basis !== bar.basis;
    }),
  );
  return moves ? "early-sign" : "clear";
}

const labelOf = (level: Level, schoolGrade: Grade): AreaLabel =>
  level > schoolGrade ? "ahead" : level === schoolGrade ? "at-grade" : "building-up";

export function areaLevels({ answers, schoolGrade, workingLevel }: AreaLevelInput): AreaLevel[] {
  return bandFor(schoolGrade).strands.flatMap((area) => {
    const levels = tallyByLevel(answers.filter((a) => a.area === area));
    if (levels.length === 0) return [];
    const bar = barOf(levels, workingLevel);
    return [{ area, level: bar.level, label: labelOf(bar.level, schoolGrade), certainty: certaintyOf(levels, workingLevel, bar), basis: bar.basis }];
  });
}
