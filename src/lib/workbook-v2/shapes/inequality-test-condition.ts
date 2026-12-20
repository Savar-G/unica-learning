import { answerLine, type Answer, type FieldsFace } from "../contract";
import { level9Range } from "../level-9-linear";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const conditions = ["at least", "at most", "greater than", "less than"] as const;
type Condition = typeof conditions[number];
type Question = { condition: Condition; endpoint: number; offset: number };
type Limits = { endpoint: Range; offset: Range };
const bounds = { endpoint: { min: 2, max: 12 }, offset: { min: -1, max: 1 } };
const labels = ["Inequality", "Does the value work?"];
const symbol: Record<Condition, string> = { "at least": ">=", "at most": "<=", "greater than": ">", "less than": "<" };

function face({ condition, endpoint, offset }: Question): FieldsFace {
  return { kind: "fields", prompt: `x is ${condition} ${endpoint}. Test ${endpoint + offset}.`,
    graphing: false, rows: labels.map((label, i) => ({ label, blank: `blank-${i + 1}` })) };
}

function result(value: number, relation: string, bound: number) {
  return relation.startsWith("<") ? value < bound || (relation.length === 2 && value === bound) :
    value > bound || (relation.length === 2 && value === bound);
}

const answers = (range: string, works: boolean): Answer => ({
  parts: [{ kind: "exact-range", name: "blank-1", value: range }, { kind: "yes-no", name: "blank-2", value: works ? "yes" : "no" }],
});
const answer = ({ condition, endpoint, offset }: Question) => {
  const how = symbol[condition];
  return answers(`x${how}${endpoint}`, result(endpoint + offset, how, endpoint));
};

function list({ endpoint, offset }: Limits): Question[] {
  const all: Question[] = [];
  for (const condition of conditions) for (let n = endpoint.min; n <= endpoint.max; n++) {
    for (let i = offset.min; i <= offset.max; i++) all.push({ condition, endpoint: n, offset: i });
  }
  return all;
}

export const testInequalityCondition: Shape<Limits, Question> = {
  id: "inequality.test-condition", version: 2, answerKind: "inequality-check",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: q => ({ question: q, answer: answer(q) }),
    form: q => `${q.condition}/${answer(q).parts[0].value.length}`, difficulty: q => q.endpoint + (q.offset === 0 ? 1 : 0),
    width: q => 100 * answer(q).parts[0].value.length + face(q).prompt.length,
  }),
  face,
  answer,
  steps(q) {
    const { endpoint, offset, condition } = q;
    const chosen = endpoint + offset;
    const works = answer(q).parts[1].value === "yes";
    return [
      `The inequality is x${symbol[condition]}${endpoint}. Test ${chosen}. The condition is ${works ? "true" : "false"}.`,
      answerLine(answer(q)),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain([prompt, ...rows]) {
    const found = /^x is (at least|at most|greater than|less than) (\d{1,2})\. Test (\d{1,2})\.$/.exec(prompt ?? "");
    if (!found || rows.length !== 2 || rows.some((row, i) => row !== labels[i] + "□")) return null;
    const condition = found[1] as Condition, endpoint = Number(found[2]), candidate = Number(found[3]), offset = candidate - endpoint;
    if (endpoint < bounds.endpoint.min || endpoint > bounds.endpoint.max || Math.abs(offset) > 1) return null;
    const how = symbol[condition];
    const range = level9Range(`${endpoint}${{ ">=": "<=", ">": "<", "<": ">", "<=": ">=" }[how]}x`);
    const order = Math.sign(candidate - endpoint);
    const works = order === 0 ? condition.startsWith("at") : (condition === "at least" || condition === "greater than") === (order > 0);
    return range ? { question: { condition, endpoint, offset }, answer: answers(range, works) } : null;
  },
};
