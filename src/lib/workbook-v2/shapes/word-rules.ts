import { answerLine, mathToken, wordToken, type Answer, type Face } from "../contract";
import { canonicalJson } from "../hash";
import { affineExpression } from "./affine-expression";
import { collectExpression } from "./collect-expression";
import { collectedFromPrint } from "./collect-expression-read";
import { exactLinearEquation } from "./exact-linear-equation";
import { isRecord, type Shape } from "./shape";
import { hasRuleStoryCopy, readRuleStoryPrompt, ruleStoryPrompt } from "./rule-story-copy";
import { smallSpace } from "./small-space";

type Relation = "sum" | "difference" | "equal" | "exceeds";
interface RuleStory { setup: string; first: string; second: string; relation: Relation; gap?: number }
interface Limits { stories: RuleStory[] }

const expressionFor = ({ first, second, relation }: RuleStory) => `(${first}) ${relation === "sum" ? "+" : "-"} (${second})`;
const compact = (expression: string) => expression.replaceAll(" ", "");
const equationFor = ({ first, second, relation, gap }: RuleStory) => relation === "equal"
  ? `${compact(first)} = ${compact(second)}` : `(${compact(first)})-(${compact(second)}) = ${gap}`;
const label = "Model equation";
const solutionLabel = "Value of x";

function answers(story: RuleStory, model: boolean, readback = false): Answer | null {
  if (!model) {
    const value = (readback ? collectedFromPrint : collectExpression)(expressionFor(story));
    return value === null ? null : { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  }
  const equation = equationFor(story);
  const solved = readback ? exactLinearEquation.solveAgain([`${equation}, x=□`])
    : exactLinearEquation.readLimits({ equations: [equation] }).ok
      ? { answer: exactLinearEquation.answer({ equation }) } : null;
  const solution = solved?.answer.parts[0]?.value;
  return solution === undefined ? null : { parts: [
    { name: "blank-1", kind: "linear-model", value: equation },
    { name: "x", kind: "fraction", value: solution },
  ] };
}

function readStory(raw: unknown, model: boolean): RuleStory | null {
  if (!isRecord(raw)) return null;
  const { setup, first, second, relation, gap } = raw;
  if (typeof setup !== "string" || setup.length > 95 || (!hasRuleStoryCopy(setup) && !/^[A-Z][a-zA-Z .,'-]+\.$/.test(setup)) ||
      typeof first !== "string" || first.length > 30 || !affineExpression(first) ||
      typeof second !== "string" || second.length > 30 || !affineExpression(second) ||
      !first.includes("x") && !second.includes("x")) return null;
  if (model ? relation !== "equal" && relation !== "exceeds" : relation !== "sum" && relation !== "difference") return null;
  if (relation === "exceeds") {
    if (typeof gap !== "number" || !Number.isInteger(gap) || gap < 1 || gap > 99 || Object.keys(raw).length !== 5) return null;
    return { setup, first, second, relation, gap };
  }
  return Object.keys(raw).length === 4 ? { setup, first, second, relation: relation as Relation } : null;
}

const amountForms = [
  [/^x - (\d+)$/, /^(\d+) fewer than x$/, "x - $1", "$1 fewer than x"],
  [/^(\d+)x \+ (\d+)$/, /^(\d+) groups of x plus (\d+) extra$/, "$1x + $2", "$1 groups of x plus $2 extra"],
  [/^x\/(\d+)$/, /^one of (\d+) equal shares of x$/, "x/$1", "one of $1 equal shares of x"],
  [/^\((\d+)x \+ (\d+)\)\/(\d+)$/, /^share (\d+) groups of x plus (\d+) extra among (\d+) equally$/, "($1x + $2)/$3", "share $1 groups of x plus $2 extra among $3 equally"],
  [/^(\d+)\(x \+ (\d+)\)$/, /^(\d+) groups with x plus (\d+) in each$/, "$1(x + $2)", "$1 groups with x plus $2 in each"],
  [/^\(1\/2\)\((\d+)x \+ (\d+)\)$/, /^half of the total from (\d+) groups of x and (\d+) extra$/, "(1/2)($1x + $2)", "half of the total from $1 groups of x and $2 extra"],
  [/^(0\.\d+x) \+ (\d+)$/, /^(0\.\d+x) with a fixed charge of (\d+)$/, "$1 + $2", "$1 with a fixed charge of $2"],
  [/^(0\.\d+)\(x \+ (\d+)\)$/, /^(0\.\d+) per unit for x units plus (\d+) extra units$/, "$1(x + $2)", "$1 per unit for x units plus $2 extra units"],
] as const;

function writtenAmount(rule: string): string {
  const form = amountForms.find(([expression]) => expression.test(rule));
  return form ? rule.replace(form[0], form[3]) : rule;
}

function readAmount(words: string): string {
  const form = amountForms.find(([, phrase]) => phrase.test(words));
  return form ? words.replace(form[1], form[2]) : words;
}

function prompt({ setup, first, second, relation, gap }: RuleStory): string {
  const written = ruleStoryPrompt({ setup, first, second, relation, gap });
  if (written) return written;
  const instruction = relation === "equal" ? "Equal amounts. Write and solve."
    : relation === "exceeds" ? `First exceeds second by ${gap}. Write and solve.`
    : relation === "sum" ? "Simplify the total."
    : "Simplify the first amount minus the second.";
  const modelling = relation === "equal" || relation === "exceeds";
  return `${setup} First: ${modelling ? writtenAmount(first) : first}. Second: ${modelling ? writtenAmount(second) : second}. ${instruction}`;
}

const printed = /^(.*?) First: (.*?)\. Second: (.*?)\. (.+)$/;
const difference = /^First exceeds second by (\d{1,2})\. Write and solve\.$/;
const instructions: Record<string, Relation> = {
  "Equal amounts. Write and solve.": "equal",
  "Simplify the total.": "sum",
  "Simplify the first amount minus the second.": "difference",
};

function readPrinted(rows: readonly string[], model: boolean): RuleStory | null {
  const text = rows[0];
  if (model ? rows.length !== 3 || rows[1] !== label + "□" || rows[2] !== solutionLabel + "□"
    : rows.length !== 1 || !text?.endsWith("□")) return null;
  const line = (model ? text : text.slice(0, -1)).replace(/[−–]/g, "-");
  const written = readRuleStoryPrompt(line);
  if (written) return readStory(written, model);
  const match = printed.exec(line);
  if (!match) return null;
  const [, setup, firstText, secondText, instruction] = match;
  const first = model ? readAmount(firstText) : firstText;
  const second = model ? readAmount(secondText) : secondText;
  const exceeds = difference.exec(instruction);
  return readStory(exceeds
    ? { setup, first, second, relation: "exceeds", gap: Number(exceeds[1]) }
    : { setup, first, second, relation: instructions[instruction] }, model);
}

function storyShape(model: boolean): Shape<Limits, RuleStory> {
  function answer(story: RuleStory): Answer {
    const found = answers(story, model);
    if (!found) throw new Error("The story needs one exact result");
    return found;
  }
  return {
    id: model ? "word.linear-model" : "word.combine-rules",
    version: 1,
    answerKind: model ? "linear-model" : "simplified-expression",
    readLimits(raw) {
      if (isRecord(raw)) {
      const unknown = Object.keys(raw).find(field => field !== "stories");
      if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    }
    if (!isRecord(raw) || !Array.isArray(raw.stories) ||
          raw.stories.length < 1 || raw.stories.length > 100) return { ok: false, problem: "supply 1 to 100 rule stories" };
      const seen = new Set<string>();
      const stories: RuleStory[] = [];
      for (const row of raw.stories) {
        const story = readStory(row, model);
        if (!story || (hasRuleStoryCopy(story.setup) && !ruleStoryPrompt(story)) || !answers(story, model) || seen.has(canonicalJson(story)) || prompt(story).length > 240) {
          return { ok: false, problem: "use distinct, short rule stories with an exact answer" };
        }
        seen.add(canonicalJson(story));
        stories.push(story);
      }
      return { ok: true, limits: { stories } };
    },
    ...smallSpace<Limits, RuleStory>({
      list: ({ stories }) => stories,
      item: question => ({ question: { ...question }, answer: answer(question) }),
      difficulty: story => story.first.length + story.second.length + Number(story.relation === "exceeds"),
      width: story => Math.max(...answer(story).parts.map(part => part.value.length)),
    }),
    answer,
    face(story): Face {
      const text = prompt(story);
      return model ? { kind: "fields", prompt: text, rows: [{ label, blank: "blank-1" }, { label: solutionLabel, blank: "x" }] }
        : { kind: "story", tokens: text.split(" ").map(word => /^\d+$/.test(word) ? mathToken(word) : wordToken(word)), blank: "answer" };
    },
    solveAgain(rows) {
      const question = readPrinted(rows, model);
      const answer = question && answers(question, model, true);
      return question && answer ? { question, answer } : null;
    },
    steps(story) {
      const key = answer(story);
      const text = model ? [key.parts[0].value, `x = ${key.parts[1].value}`, answerLine(key)]
        : [`${expressionFor(story)} = ${key.parts[0].value}`, key.parts[0].value];
      return text.map(text => ({ text, marks: [] }));
    },
  };
}

export const wordLinearModel = storyShape(true);
export const wordCombineRules = storyShape(false);
