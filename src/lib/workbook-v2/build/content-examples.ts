import type { SnapshotSheet } from "../bank/snapshot";
import { solutionProblem } from "../checks/solution-rules";
import { expressionFace } from "../shapes/fraction";
import { exerciseProblem, printedExerciseKeys } from "../checks/content-rules";

/** Reserve authored Solution prompts before allocating practice. */
export function authoredExampleKeys(sheets: readonly SnapshotSheet[]): { keys: Set<string>; problems: string[] } {
  const keys = new Set<string>(), problems: string[] = [];
  for (const sheet of sheets) for (const side of [sheet.front, sheet.back]) {
    if (!side.authoredExample) continue;
    const face = expressionFace(side.authoredExample.equation.split("=")[0].trim());
    const shape = side.rows[0]?.shape.id ?? "example";
    const problem = exerciseProblem(sheet, side, shape, face) ?? solutionProblem(side.authoredExample, shape);
    if (problem) problems.push(`Sheet "${sheet.id}" Solution ${problem}.`);
    for (const key of printedExerciseKeys(face, shape, {})) {
      if (keys.has(key)) problems.push(`Sheet "${sheet.id}" Solution repeats an exercise in this book.`);
      keys.add(key);
    }
  }
  return { keys, problems };
}
