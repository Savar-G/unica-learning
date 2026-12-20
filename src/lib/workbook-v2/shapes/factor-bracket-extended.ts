import { greatestCommonDivisor, type Answer, type Notation } from "../contract";
import { validFactoredProduct } from "../polynomial-answer";
import { factorQuadratic } from "./factor-quadratic";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation, readMonomial, writtenMonomial, type Monomial, type Powers } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { expressions: string[] }
interface Form { left: Monomial; right: Monomial; shift: number }

const pattern = /^([1-9]?[0-9]*(?:x(?:\^[2-4])?)?(?:y(?:\^[2-4])?)?)\(x\+([1-9])\)([+-])([1-9]?[0-9]*(?:x(?:\^[2-4])?)?(?:y(?:\^[2-4])?)?)\(x\+\2\)$/;

function prefactor(text: string): Monomial | null {
  if (!text) return { coefficient: 1, powers: [] };
  if (/^[1-9]\d?$/.test(text)) return { coefficient: Number(text), powers: [] };
  return readMonomial(text);
}

function readForm(text: string): Form | null {
  if (text.length > 48) return null;
  const fit = pattern.exec(text);
  if (!fit) return null;
  const [, a, shift, sign, b] = fit;
  const left = prefactor(a), right = prefactor(b);
  return left && right ? { left, right: { ...right, coefficient: sign === "-" ? -right.coefficient : right.coefficient }, shift: Number(shift) } : null;
}

function commonFactor({ left, right }: Form): Monomial {
  const powers: Powers = left.powers.flatMap(([letter, power]) => {
    const other = right.powers.find(([same]) => same === letter)?.[1] ?? 0;
    return other ? [[letter, Math.min(power, other)] as const] : [];
  });
  return { coefficient: greatestCommonDivisor(left.coefficient, right.coefficient), powers };
}

function residual(term: Monomial, common: Monomial): Monomial {
  const powers = new Map(common.powers);
  return {
    coefficient: term.coefficient / common.coefficient,
    powers: term.powers.flatMap(([letter, exponent]) => {
      const remainder = exponent - (powers.get(letter) ?? 0);
      return remainder ? [[letter, remainder] as const] : [];
    }),
  };
}

function writtenSum(left: Monomial, right: Monomial): string {
  return writtenMonomial(left) + (right.coefficient > 0 ? "+" : "") + writtenMonomial(right);
}

function complete(form: Form) {
  const common = commonFactor(form);
  const [a, b] = [form.left, form.right].map(term => residual(term, common));
  const sum = writtenSum(a, b);
  let factors: string;
  if (a.powers.length === 1 && a.powers[0][0] === "x" && a.powers[0][1] === 2 && b.powers.length === 0 && b.coefficient < 0) {
    if (!factorQuadratic.readLimits({ polynomials: [sum] }).ok) return null;
    factors = factorQuadratic.answer({ polynomial: sum }).parts[0].value;
  } else {
    const degree = (node: Monomial) => node.powers.reduce((total, [, exponent]) => total + exponent, 0);
    if (degree(a) + degree(b) !== 1 || common.powers.length !== 2) return null;
    factors = `(${sum})`;
  }
  const outer = common.coefficient === 1 && !common.powers.length ? "" : writtenMonomial(common);
  const first = `${outer}(x+${form.shift})`;
  const bracket = `(x+${form.shift})`;
  const value = factors === bracket ? `${first}^2` : first + factors;
  return validFactoredProduct(value) ? { value, intermediate: first + `(${sum})` } : null;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const plus: Notation = { kind: "sign", sign: "+" };

function face({ expression }: Question) {
  const { left, right, shift } = readForm(expression)!;
  const bracket: Notation = { kind: "group", body: { kind: "row", items: [{ kind: "var", name: "x" }, plus, number(shift)] } };
  const prefactor = (term: Monomial) => Math.abs(term.coefficient) === 1 && !term.powers.length ? [] :
    [monomialNotation({ ...term, coefficient: Math.abs(term.coefficient) })];
  return expressionFace({ kind: "row", items: [...prefactor(left), bracket, right.coefficient < 0 ? { kind: "sign", sign: "−" } : plus,
    ...prefactor(right), bracket] });
}

const valueAt = (form: string, x: number, y: number) => valueOf(form
  .replace(/([0-9xy)])(?=[xy(])/g, "$1×")
  .replace(/([xy])(?:\^([2-4]))?/g, (_, letter: string, degree?: string) => String((letter === "x" ? x : y) ** Number(degree ?? 1))), true);

function readAnswer(expression: string) {
  const form = readForm(expression);
  const result = form && complete(form);
  if (!form || !result) return null;
  const prefactors = [form.left, form.right].map(term => {
    const inside = writtenMonomial(term).replace(/([0-9xy])(?=\()/g, "$1×");
    return inside + `(x+${form.shift})`;
  });
  const sum = prefactors[0] + (form.right.coefficient > 0 ? "+" : "") + prefactors[1];
  for (const x of [1,2,3,4,5,6]) for (const y of [1,2,3,4,5]) {
    const before = valueAt(sum, x, y), after = valueAt(result.value, x, y);
    if (!before || !after || before.top !== after.top || before.bottom !== after.bottom) return null;
  }
  return key(result.value);
}

const answer = ({ expression }: Question) => key(complete(readForm(expression)!)!.value);

export const factorBracketExtended: Shape<Limits, Question> = {
  id: "poly.factor-bracket-extended",
  version: 2,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "expressions");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.expressions) ||
        raw.expressions.length < 1 || raw.expressions.length > 100) return { ok: false, problem: "expressions must list 1 to 100 common-bracket problems" };
    const expressions = new Set<string>();
    for (const expression of raw.expressions) {
      const form = typeof expression === "string" && readForm(expression);
      if (!form || !complete(form) || expressions.has(expression)) {
        return { ok: false, problem: "expressions: use distinct common-bracket sums with two common powers or a factorable square difference" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ expressions }) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty: ({ expression }) => Number(readForm(expression)!.right.coefficient < 0) * 100 + expression.length,
  }),
  face,
  answer,
  solveAgain(rows) {
    const ink = expressionOf(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replace(/[−–]/g, "-").replace(/\s+/g, "");
    const answer = readAnswer(expression);
    return answer ? { question: { expression }, answer } : null;
  },
  steps({ expression }) {
    const { intermediate, value } = complete(readForm(expression)!)!;
    return [`${expression} = ${intermediate}`, ...(intermediate === value ? [] : [`${intermediate} = ${value}`]), value]
      .map(text => ({ text, marks: [] }));
  },
  workedSteps({ expression }) {
    const { intermediate, value } = complete(readForm(expression)!)!;
    return [`Take out the common factors: ${intermediate}`, ...(intermediate === value ? [] : [`${intermediate} = ${value}`]), value].map(text => ({ text, marks: [] }));
  },
};
