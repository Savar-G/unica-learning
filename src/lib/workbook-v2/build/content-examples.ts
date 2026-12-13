import type { SnapshotSheet } from "../bank/snapshot";
import { seedFrom } from "../hash";
import type { PlannedSheet } from "../layout/build-pages";
import { solutionMethodFor, solutionProblem, solutionResultProblem, statesSolutionMethod } from "../checks/solution-rules";
import { faceOperands, pageOperands } from "../checks/solution-operands";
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

/** Present the normal templates with a source-eligible, unused worked question. The frozen rows stay unchanged. */
export function uniqueWorkedExamples(planned: readonly PlannedSheet[], keys: Set<string>): PlannedSheet[] {
  return planned.map(entry => {
    const { sheet } = entry;
    const side = (key: "front" | "back") => {
      const own = sheet[key];
      const [row, ...rest] = own.rows;
      if (!row || own.authoredExample) return own;
      const original = row.shape;
      const practice = pageOperands(entry, key);
      const chosen = new Map<string, ReturnType<typeof original.generate>>();
      const shape = {
        ...original,
        steps(question: unknown) {
          const steps = original.steps(question);
          const method = steps.find(step => statesSolutionMethod(step.text))?.text ?? solutionMethodFor(original.face(question), original.id);
          return method && !statesSolutionMethod(steps[0]?.text ?? "") ? [{ text: method, marks: [] }, ...steps] : steps;
        },
        generate(limits: unknown, seed: string) {
          const prior = chosen.get(seed);
          if (prior) return prior;
          for (let i = 0; i < 120; i++) {
            const item = original.generate(limits, i === 0 ? seed : seedFrom(seed, i));
            const face = original.face(item.question);
            const prompts = printedExerciseKeys(face, original.id, item.question);
            const final = item.answer.parts.at(-1)?.value ?? "";
            const operands = faceOperands(face);
            if ((operands !== undefined && practice.has(operands)) || prompts.some(prompt => keys.has(prompt)) || exerciseProblem(sheet, own, original.id, face, item.question)
              || solutionResultProblem(final, original.id)) continue;
            for (const prompt of prompts) keys.add(prompt);
            chosen.set(seed, item);
            return item;
          }
          throw new Error(`Sheet "${sheet.id}" has no unused Solution example.`);
        },
      };
      return { ...own, rows: [{ ...row, shape }, ...rest] };
    };
    return { ...entry, sheet: { ...sheet, front: side("front"), back: side("back") } };
  });
}
