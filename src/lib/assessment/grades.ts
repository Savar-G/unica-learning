import type { Grade, Level, Stage3Direction } from "./types";

export const LEGACY_TOP_LEVEL = 9;

export const TOP_LEVEL = 12;
export const GRADES: readonly Grade[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, TOP_LEVEL];

export const PUBLIC_GRADES = GRADES.filter(grade => grade >= 3);

export const isGrade = (value: unknown): value is Grade => typeof value === "number" && (GRADES as readonly number[]).includes(value);

export const UP_ROUTE_TOP: Level = 8;

export const startLevel = (grade: Grade): Level => grade;

export const upLevel = (grade: Grade): Level =>
  grade === LEGACY_TOP_LEVEL ? grade : Math.min(grade + 1, grade < LEGACY_TOP_LEVEL ? UP_ROUTE_TOP : TOP_LEVEL) as Level;

export const downLevel = (grade: Grade): Level => Math.max(startLevel(grade) - 1, 0) as Level;

export function stage3Level(grade: Grade, direction: Stage3Direction): Level | null {
  if (direction === "up") {
    const up = upLevel(grade);
    const top = grade <= LEGACY_TOP_LEVEL ? UP_ROUTE_TOP : TOP_LEVEL;
    return up > grade && up < top ? ((up + 1) as Level) : null;
  }
  const down = downLevel(grade);
  return down < grade && down > 0 ? ((down - 1) as Level) : null;
}

export const testedGrade = (grade: Grade, levels: readonly { level: Level }[]): Level =>
  (levels.length ? Math.min(grade, Math.max(...levels.map((l) => l.level))) : startLevel(grade)) as Level;

export const comparedGrade = (level: { grade: Grade; testedTo?: Level }): Level =>
  level.testedTo ?? (level.grade === LEGACY_TOP_LEVEL ? UP_ROUTE_TOP : level.grade);

export const gradeLabel = (grade: Grade | number): string => (grade === 0 ? "Kindergarten" : `Grade ${grade}`);

export const gradeName = (grade: Grade | number): string => (grade === 0 ? "kindergarten" : `grade ${grade}`);

export const gradeShort = (grade: Grade | number): string => (grade === 0 ? "K" : String(grade));
