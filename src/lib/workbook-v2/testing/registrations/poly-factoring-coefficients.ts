import fc from "fast-check";
import { FACTORING_GUIDE_TEMPLATE } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const fixtures = [
  { problem: { method: "square", expression: "x^2+mx+25=(x+n)^2" }, prompt: "Complete the square.",
    labels: ["m","n"], values: ["10", "5"], work: ["5 × 5 = 25", "5 + 5 = 10"] },
  { problem: { method: "middle", expression: "(3x+4)(x+2)=3x^2+mx+8" }, prompt: "Find the middle coefficient.",
    labels: ["m"], values: ["10"], work: ["3 × 2 + 4 = 10", "4 × 2 = 8"] },
  { problem: { method: "prime", expression: "3x^2+10x+8=(3x+m)(x+n)" }, prompt: "Complete the factors.",
    labels: ["m", "n"], values: ["4", "2"], work: ["3 × 2 + 4 = 10", "4 × 2 = 8"] },
  { problem: { method: "common-bracket", expression: "(x+1)^2+(x+1)" }, prompt: "Take out the common bracket and factor completely.",
    labels: ["Factors"], values: ["(x+1)(x+2)"], work: ["(x+1)^2+(x+1) = (x+1)(x+2)"] },
  { problem: { method: "square", expression: "x^2-mx+36=(x-n)^2" }, prompt: "Complete the square.",
    labels: ["m", "n"], values: ["12", "6"], work: ["6 × 6 = 36", "6 + 6 = 12"] },
  { problem: { method: "quadratic", expression: "3x^2-10x+8" }, prompt: "Factor completely.",
    labels: ["Factors"], values: ["(3x-4)(x-2)"], work: ["3x^2-10x+8 = (3x-4)(x-2)"] },
  { problem: { method: "quadratic", expression: "3x^2+10x+8" }, prompt: "Factor completely.",
    labels: ["Factors"], values: ["(3x+4)(x+2)"], work: ["3x^2+10x+8 = (3x+4)(x+2)"] },
];
const examples = fixtures.map(({ problem, prompt, labels, values, work }) => ({
  name: problem.method,
  rows: [prompt + " " + problem.expression, ...labels.map(label => label + "□")],
  answer: { parts: values.map((value,i) => ({ name: `blank-${i + 1}`, kind: "simplified-expression" as const, value })) },
  steps: [...work, values.join(", ")].map(said),
  features: { problems: problem }, widths: { characters: Math.max(...values.map(value => value.length)) },
}));
const problems = fixtures.map(({ problem }) => problem);
const contains = (value: unknown, list: unknown) => Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const bad = { method: "square", expression: "x^2+mx+24=(x+n)^2" };
export const factoringCoefficientsFacts: ShapeRegistration = {
  id: "poly.factoring-coefficients",
  working: "factoring-scaffold",
  templates: new Map([[FACTORING_GUIDE_TEMPLATE, TEMPLATES.get(FACTORING_GUIDE_TEMPLATE)!]]),
  limits: { problems: {
    values: fc.subarray(problems, { minLength: 1 }), allows: contains,
    widen: (a, b) => problems.filter(problem => contains(problem, a) || contains(problem, b)),
    bad: [undefined, [], [bad], [problems[0], problems[0]]],
  } },
  read: rows => examples.find(example => rows.length === example.rows.length && rows.every((row,i) => row === example.rows[i])) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "guided coefficients and completed factors", limits: { problems } }],
  smallSpaces: [{ name: "numeric coefficients", limits: { problems: problems.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "problems", limits: { problems: problems.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "two factors to finish", easier: examples[0].rows, harder: examples[2].rows }],
  examples,
  refusedLimits: [{ name: "constant is not a square", raw: { problems: [bad] }, problem: "problems: use distinct factoring exercises with known coefficient answers" }],
  refusedRows: [{ name: "missing second answer caption", rows: examples[0].rows.slice(0, -1) }],
};
