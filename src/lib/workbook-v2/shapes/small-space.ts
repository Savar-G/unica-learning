import { pick } from "../hash";
import type { Item, Shape } from "./shape";

interface SmallSpace<L, Q> {
  list(limits: L): Q[];
  item(question: Q): Item<Q>;
  difficulty(question: Q): number;
  width(question: Q): number;
  form?(question: Q): string;
}

export function smallSpace<L, Q>({ list, item, difficulty, width, form }: SmallSpace<L, Q>): Pick<Shape<L, Q>, "list" | "generate" | "count" | "difficulty" | "difficultyRange" | "worstCase" | "forms"> {
  const widest = (questions: readonly Q[]): Item<Q> => item(questions.reduce((most, q) => (width(q) > width(most) ? q : most)));
  return {
    list, difficulty,
    generate(limits, seed) {
      const all = list(limits);
      return item(all[pick(seed, all.length)]);
    },
    count: (limits) => list(limits).length,
    difficultyRange(limits) {
      const scores = list(limits).map(difficulty);
      return { easiest: Math.min(...scores), hardest: Math.max(...scores) };
    },
    worstCase: (limits) => widest(list(limits)),
    ...(form && { forms(limits: L) {
      const all = list(limits);
      return [...new Set(all.map(form))].map((one) => widest(all.filter((q) => form(q) === one)));
    } }),
  };
}
