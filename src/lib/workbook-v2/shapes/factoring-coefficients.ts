import { answerLine, type Answer, type FieldsFace } from "../contract";
import { commonBracket } from "./common-bracket";
import { factorQuadratic } from "./factor-quadratic";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const TYPES = ["square", "middle", "prime", "common-bracket", "quadratic"] as const;
type Method = (typeof TYPES)[number];
interface Problem { method: Method; expression: string }
interface Limits { problems: Problem[] }

type SquareFacts = { sign: "+" | "-"; given: "constant" | "middle" | "binomial"; value: number };
const binomialSquare = /^\(([a-lo-z])([+-])(n|[1-9]\d?)\)\^2$/;
const middlePattern = /^\(([2357])x\+([1-9])\)\(x\+([1-9])\)=\1x\^2\+mx\+([1-9]\d?)$/;
const primePattern = /^([2357])x\^2\+([1-9]\d?)x\+([1-9]\d?)=\(\1x\+m\)\(x\+n\)$/;
const names = (method: Method) => method === "square" || method === "prime" ? ["m", "n"] : [method === "middle" ? "m" : "Factors"];
const partName = (i: number) => `blank-${i + 1}`;
const key = (values: readonly (number | string)[]): Answer => ({ parts: values.map((value,i) => ({
  name: partName(i), kind: "simplified-expression", value: String(value),
})) });

function factsOf({ method, expression }: Problem): number[] | null {
  if (method === "middle") {
    const fit = middlePattern.exec(expression);
    return fit ? fit.slice(1).map(Number) : null;
  }
  if (method === "prime") {
    const fit = primePattern.exec(expression);
    return fit ? fit.slice(1).map(Number) : null;
  }
  return null;
}

function squareFacts(expression: string): SquareFacts | null {
  const [left, right, ...extra] = expression.split("=");
  const leftSquare = binomialSquare.exec(left);
  const square = leftSquare ?? binomialSquare.exec(right ?? "");
  if (!right || extra.length || !square) return null;
  const [, letter, sign, binomial] = square;
  const givenTrinomial = leftSquare ? right : left;
  if ((givenTrinomial.match(/[a-lo-z]/g) ?? []).some(variable => variable !== letter)) return null;
  const trinomial = givenTrinomial.replaceAll(letter, "x");
  const descending = /^x\^2([+-])(mx|[1-9]\d?x)\+(m|n|[1-9]\d{0,2})$/.exec(trinomial);
  const constantFirst = /^(m|n|[1-9]\d{0,2})([+-])(mx|[1-9]\d?x)\+x\^2$/.exec(trinomial);
  const terms = descending?.slice(1) ?? (constantFirst && [constantFirst[2], constantFirst[3], constantFirst[1]]);
  if (!terms || terms[0] !== sign) return null;
  const [, middle, constant] = terms;
  const orientation = sign === "+" ? "+" : "-";
  if (middle === "mx" && constant !== "m" && constant !== "n" && binomial === "n") {
    return { sign: orientation, given: "constant", value: Number(constant) };
  }
  if (middle !== "mx" && constant === "m" && binomial === "n") {
    return { sign: orientation, given: "middle", value: Number(middle.slice(0, -1)) };
  }
  if (middle === "mx" && constant === "n" && binomial !== "n") {
    return { sign: orientation, given: "binomial", value: Number(binomial) };
  }
  return null;
}

function squareKey(facts: SquareFacts, root: number): Answer {
  return key([facts.given === "middle" ? root * root : 2 * root, facts.given === "binomial" ? root * root : root]);
}

function squareRoot(facts: SquareFacts) {
  return facts.given === "constant" ? Math.sqrt(facts.value) : facts.given === "middle" ? facts.value / 2 : facts.value;
}

function valuesOf(problem: Problem): Answer | null {
  if (problem.method === "quadratic") {
    return factorQuadratic.readLimits({ polynomials: [problem.expression] }).ok
      ? key([factorQuadratic.answer({ polynomial: problem.expression }).parts[0].value]) : null;
  }
  if (problem.method === "common-bracket") {
    return commonBracket.readLimits({ expressions: [problem.expression] }).ok
      ? key([commonBracket.answer({ expression: problem.expression }).parts[0].value]) : null;
  }
  if (problem.method === "square") {
    const facts = squareFacts(problem.expression);
    if (!facts) return null;
    const root = squareRoot(facts);
    return Number.isInteger(root) && root >= 2 && root <= 12 ? squareKey(facts, root) : null;
  }
  const facts = factsOf(problem);
  if (!facts) return null;
  const [a,b,c,d] = facts;
  if (problem.method === "middle") return b*c === d ? key([a*c+b]) : null;
  const polynomial = `${a}x^2+${b}x+${c}`;
  if (!factorQuadratic.readLimits({ polynomials: [polynomial] }).ok) return null;
  const product = factorQuadratic.answer({ polynomial }).parts[0].value;
  const factors = /^\(([2357])x\+([1-9])\)\(x\+([1-9])\)$/.exec(product);
  return factors && Number(factors[1]) === a ? key([factors[2], factors[3]]) : null;
}

const caption: Record<Method, string> = {
  square: "Complete the square.", middle: "Find the middle coefficient.", prime: "Complete the factors.",
  "common-bracket": "Take out the common factor. Factor completely.", quadratic: "Factor completely.",
};

function face({ method, expression }: Problem): FieldsFace {
  return { kind: "fields", prompt: `${caption[method]} ${expression}`,
    rows: names(method).map((label,i) => ({ label, blank: partName(i) })) };
}

function readValues(problem: Problem): Answer | null {
  const { method, expression } = problem;
  if (method === "quadratic" || method === "common-bracket") {
    const read = method === "quadratic" ? factorQuadratic.solveAgain([`${expression}=□`]) : commonBracket.solveAgain([`${expression}=□`]);
    return read ? key([read.answer.parts[0].value]) : null;
  }
  if (method === "square") {
    const facts = squareFacts(expression);
    if (!facts) return null;
    for (let n = 2; n <= 12; n++) {
      const shown = facts.given === "constant" ? n * n : facts.given === "middle" ? n + n : n;
      if (shown === facts.value) return squareKey(facts, n);
    }
    return null;
  }
  const facts = factsOf(problem);
  if (!facts) return null;
  if (method === "middle") {
    const [a,b,c,d] = facts;
    return b*c === d ? key([(a+b)*(1+c)-a-d]) : null;
  }
  const [a,b,c] = facts;
  const pairs: [number, number][] = [];
  for (let n=1;n<=9;n++) {
    const m = b - a*n;
    if (Number.isInteger(m) && m >= 1 && m<=9 && m*n === c) pairs.push([m,n]);
  }
  return pairs.length === 1 ? key(pairs[0]) : null;
}

function solveAgain([prompt = "", ...rows]: readonly string[]) {
  const legacy = "Take out the common bracket and factor completely.";
  const printed = prompt.startsWith(legacy + " ") ? caption["common-bracket"] + prompt.slice(legacy.length) : prompt;
  const method = TYPES.find(kind => printed.startsWith(caption[kind] + " "));
  if (!method) return null;
  const labels = names(method);
  if (rows.length !== labels.length || labels.some((name,i) => rows[i] !== name + "□")) return null;
  const expression = printed.slice(caption[method].length + 1).replaceAll("−", "-");
  const question = { method, expression };
  const answer = readValues(question);
  return answer ? { question, answer } : null;
}

const answer = (problem: Problem) => valuesOf(problem)!;
const item = (question: Problem) => ({ question: { ...question }, answer: answer(question) });

function boundaries({ problems }: Limits) {
  const candidates = problems.map(question => {
    const made = item(question);
    const { prompt, rows } = face(question);
    return { made, parts: rows.length, prompt: prompt.length, label: Math.max(...rows.map(row => row.label.length)),
      answer: Math.max(...made.answer.parts.map(part => part.value.length)) };
  });
  const selected = new Set<ReturnType<typeof item>>();
  for (const parts of new Set(candidates.map(candidate => candidate.parts))) {
    const form = candidates.filter(candidate => candidate.parts === parts);
    for (const axis of ["prompt", "label", "answer"] as const) {
      selected.add(form.reduce((max, one) => one[axis] > max[axis] ? one : max).made);
    }
  }
  return [...selected];
}

export const factoringCoefficients: Shape<Limits, Problem> = {
  id: "poly.factoring-coefficients",
  version: 2,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "problems");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.problems) ||
        raw.problems.length < 1 || raw.problems.length > 100) return { ok: false, problem: "problems must list 1 to 100 guided factoring exercises" };
    const problems: Problem[] = [];
    const seen = new Set<string>();
    for (const entry of raw.problems) {
      if (!isRecord(entry) || Object.keys(entry).length !== 2 || typeof entry.expression !== "string") {
        return { ok: false, problem: "every problem must give a factoring method and an expression" };
      }
      const method = TYPES.find(kind => kind === entry.method);
      const problem = method && { method, expression: entry.expression };
      const square = problem?.method === "square" ? squareFacts(problem.expression) : null;
      const id = problem && (square ? JSON.stringify(square) : `${problem.method}/${problem.expression}`);
      if (!problem || !id || !valuesOf(problem) || seen.has(id)) return { ok: false, problem: "problems: use distinct factoring exercises with known coefficient answers" };
      seen.add(id);
      problems.push(problem);
    }
    return { ok: true, limits: { problems } };
  },
  ...smallSpace<Limits, Problem>({
    list: ({ problems }) => problems,
    item,
    difficulty: question => TYPES.indexOf(question.method),
    width: question => Math.max(...answer(question).parts.map(part => part.value.length)),
  }),
  forms: boundaries,
  face,
  solveAgain,
  answer,
  steps(question) {
    const result = answer(question);
    if (question.method === "common-bracket") return commonBracket.steps({ expression: question.expression });
    if (question.method === "quadratic") return factorQuadratic.steps({ polynomial: question.expression });
    if (question.method === "square") {
      const facts = squareFacts(question.expression)!;
      const root = squareRoot(facts);
      const product = `${root} × ${root} = ${root * root}`;
      const sum = `${root} + ${root} = ${2 * root}`;
      return [...(facts.given === "middle" ? [sum, product] : [product, sum]), answerLine(result)].map(text => ({ text, marks: [] }));
    }
    const [m, n] = result.parts.map(part => Number(part.value));
    const [a, b, c, d] = factsOf(question)!;
    const work = question.method === "middle" ? [`${a} × ${c} + ${b} = ${m}`, `${b} × ${c} = ${d}`]
      : [`${a} × ${n} + ${m} = ${b}`, `${m} × ${n} = ${c}`];
    return [...work, answerLine(result)].map(text => ({ text, marks: [] }));
  },
  workedSteps(question, _limits, mathStyle) {
    if (question.method !== "prime" || mathStyle !== "stix") return factoringCoefficients.steps(question);
    const result = answer(question);
    const [m, n] = result.parts.map(part => Number(part.value));
    const [a, b, c] = factsOf(question)!;
    return [`m × n = ${c}: try ${m} × ${n}.`, `${a}n + m = ${b}: ${a} × ${n} + ${m} = ${b}.`,
      answerLine(result)].map(text => ({ text, marks: [] }));
  },
};
