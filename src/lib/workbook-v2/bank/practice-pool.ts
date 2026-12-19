import { canonicalJson, pick } from "../hash";
import { practiceProblems, type PracticeRule } from "../checks/practice-quality";
import type { Shape } from "../shapes/shape";

const MAX_POOL = 20_000;

export function practicePool(shape: Shape, limits: unknown, rules: readonly PracticeRule[]): Shape | null {
  const list = shape.list?.(limits);
  const space = list ? null : shape.space?.(limits);
  if ((!list && !space) || (list?.length ?? space!.count) > MAX_POOL) return null;
  const source = list ?? Array.from({ length: space!.count }, (_, i) => space!.at(i, "practice-pool").question);
  const candidates = source.filter(question => practiceProblems(shape.face(question), shape.answer(question), rules).length === 0);
  if (candidates.length === 0) return null;
  const key = canonicalJson(limits);
  const fits = (other: unknown) => other === limits || canonicalJson(other) === key;
  const known = new Set(candidates.map(canonicalJson));
  const item = (question: unknown) => ({ question, answer: shape.answer(question) });
  const outputWidth = (question: unknown) => Math.max(...shape.answer(question).parts.map(part => part.value.length));
  const promptWidth = (question: unknown) => canonicalJson(shape.face(question)).length;
  const widest = (width: (question: unknown) => number) => item(candidates.reduce((a, b) => width(a) >= width(b) ? a : b));
  return {
    ...shape,
    list: other => fits(other) ? candidates : shape.list?.(other) ?? [],
    contains: (question, other) => fits(other) ? known.has(canonicalJson(question)) : shape.contains?.(question, other) ?? false,
    count: other => fits(other) ? candidates.length : shape.count(other),
    generate: (other, seed) => fits(other) ? item(candidates[pick(seed, candidates.length)]) : shape.generate(other, seed),
    difficultyRange(other) {
      if (!fits(other)) return shape.difficultyRange(other);
      const scores = candidates.map(question => shape.difficulty(question));
      return { easiest: Math.min(...scores), hardest: Math.max(...scores) };
    },
    worstCase: other => fits(other) ? widest(promptWidth) : shape.worstCase(other),
    forms: other => fits(other) ? [widest(promptWidth), widest(outputWidth)] : shape.forms?.(other) ?? [shape.worstCase(other)],
    orderedRuns: shape.orderedRuns && ((other, count) => {
      const runs = shape.orderedRuns?.(other, count) ?? null;
      return fits(other) ? runs?.filter(run => run.every(question => known.has(canonicalJson(question)))) ?? null : runs;
    }),
    space: undefined,
    swapped: undefined,
  };
}
