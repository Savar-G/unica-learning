import { collectTerms } from "./collect-terms";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { practiceSets: string[][] }

export const collectTermsV2: Shape<Limits, Question> = {
  id: collectTerms.id,
  version: 2,
  answerKind: collectTerms.answerKind,
  answer: collectTerms.answer,
  face: collectTerms.face,
  solveAgain: collectTerms.solveAgain,
  steps: collectTerms.steps,
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      practiceSets({ practiceSets }) {
        if (!Array.isArray(practiceSets) || practiceSets.length < 2 || !Array.isArray(practiceSets[0]) ||
            practiceSets[0].length < 2 || !practiceSets.every(set => Array.isArray(set) && set.length === practiceSets[0].length)) {
          return { problem: "practiceSets must contain at least two equally sized runs of at least two expressions" };
        }
        const expressions = practiceSets.flat().sort();
        const read = collectTerms.readLimits({ expressions });
        if (!read.ok) return { problem: `practiceSets: ${read.problem}` };
        return { value: practiceSets.map(set => [...set]) };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.practiceSets.flat().length);
  },
  ...smallSpace({
    list: ({ practiceSets }: Limits) => practiceSets.flat().sort().map(expression => ({ expression })),
    item: question => ({ question, answer: collectTerms.answer(question) }),
    difficulty: collectTerms.difficulty,
    width: ({ expression }) => Math.max(expression.length, collectTerms.answer({ expression }).parts[0].value.length),
  }),
  orderedRuns({ practiceSets }, count) {
    return count === practiceSets[0].length ? practiceSets.map(run => run.map(expression => ({ expression }))) : null;
  },
};
