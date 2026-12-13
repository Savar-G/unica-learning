import { answerLine, type Answer, type FieldsFace } from "../contract";
import { add, divide, fraction, multiply, simplestText, subtract, type Fraction } from "./fraction";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";
import { twoVariableSystem } from "./two-variable-system";

const VARIABLES = ["x", "y", "z", "w"];
const WHOLE = /^-?(?:0|[1-9]\d{0,3})$/;
const ELIMINATE_Z_START = "(2 - 1): (";

type Guide = "subtract-y" | "subtract-y-check" | "eliminate-z";
interface Question { equations: string[]; guide?: Guide }
interface Limits { systems: string[][]; guide?: Guide }

const signed = (value: Fraction) => (value.top < 0 ? "-" : "") +
  simplestText({ ...value, top: Math.abs(value.top) });
const key = (values: readonly Fraction[]): Answer => ({
  parts: values.map((value, i) => ({ name: VARIABLES[i], kind: "fraction", value: signed(value) })),
});

/** Read the grouped terms on the left and the constant on the right. Missing variables have coefficient zero. */
function equationsOf(equations: readonly string[]): number[][] | null {
  if (equations.length < 2 || equations.length > VARIABLES.length) return null;
  const active = VARIABLES.slice(0, equations.length);
  const matrix: number[][] = [];
  for (const equation of equations) {
    const parts = equation.split("=");
    if (parts.length !== 2 || !WHOLE.test(parts[1])) return null;
    const written = parts[0].match(/[+-]?(?:[1-9]\d?)?[xyzw]/g);
    if (!written || written.join("") !== parts[0] || written[0].startsWith("+") ||
        written.slice(1).some(term => !/^[+-]/.test(term))) return null;
    const coefficients = new Map<string, number>();
    for (const term of written) {
      const variable = term.slice(-1);
      if (!active.includes(variable) || coefficients.has(variable)) return null;
      const digits = term.slice(0, -1);
      coefficients.set(variable, digits === "-" ? -1 : digits === "+" || digits === "" ? 1 : Number(digits));
    }
    matrix.push([...active.map(name => coefficients.get(name) ?? 0), Number(parts[1])]);
  }
  return matrix;
}

function guideLines(equations: readonly string[], guide: Guide): string[][] | null {
  const [first] = equations;
  const rows = equationsOf(equations);
  if (guide === "eliminate-z") {
    if (!rows || rows.length !== 3 || !rows[0][2] ||
        !rows.slice(1).every(row => row[2] === rows[0][2] && row[0] !== rows[0][0] && row[1] !== rows[0][1])) return null;
    return [
      [ELIMINATE_Z_START, ")x + (", ")y = ", ""],
      ["(3 - 1): (", ")x + (", ")y = ", ""],
    ];
  }
  const match = /^(-?(?:[1-9]\d?)?)x([+-](?:[1-9]\d?)?y=-?\d+)$/.exec(first);
  if (!rows || rows.length !== 2 || !match || rows[1][0] === 0 || rows[0][1] !== rows[1][1]) return null;
  const subtraction = ["Subtract: ", "x = ", ""];
  if (guide === "subtract-y") return [subtraction];
  return [subtraction, [`Substitute: ${match[1]}(`, `)${match[2]}`], ["Check: ", " = ", " and ", " = ", ""]];
}

function rowText(row: readonly Fraction[]): string {
  const terms = row.slice(0, -1).flatMap((value, i) => {
    if (!value.top) return [];
    const magnitude = Math.abs(value.top) === value.bottom ? "" :
      value.bottom === 1 ? String(Math.abs(value.top)) : `(${Math.abs(value.top)}/${value.bottom})`;
    return [(value.top < 0 ? "-" : "+") + magnitude + VARIABLES[i]];
  });
  return `${terms.join("").replace(/^\+/, "")}=${signed(row[row.length - 1])}`;
}

/** Eliminate using exact row operations. Keep the nonzero pivot rows for the worked answer. */
function eliminate(matrix: readonly number[][]) {
  const size = matrix.length;
  const rows = matrix.map(row => row.map(value => fraction(value, 1)));
  const steps: string[] = [];
  for (let column = 0; column < size; column++) {
    const pivot = rows.findIndex((row, i) => i >= column && row[column].top !== 0);
    if (pivot < 0) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let i = column + 1; i < size; i++) {
      if (!rows[i][column].top) continue;
      const multiple = divide(rows[i][column], rows[column][column]);
      rows[i] = rows[i].map((value, j) => subtract(value, multiply(multiple, rows[column][j])));
      steps.push(`Eliminate ${VARIABLES[column]}: ${rowText(rows[i])}`);
    }
  }
  const values: Fraction[] = Array.from({ length: size }, () => fraction(0, 1));
  for (let i = size - 1; i >= 0; i--) {
    const row = rows[i];
    const used = row.slice(i + 1, size).reduce((sum, coefficient, j) => add(sum, multiply(coefficient, values[i + j + 1])), fraction(0, 1));
    values[i] = divide(subtract(row[size], used), row[i]);
    steps.push(`Substitute: ${VARIABLES[i]} = ${signed(values[i])}`);
  }
  return { answer: key(values), steps };
}

function withinArithmetic(rows: number[][]): boolean {
  try {
    return eliminate(rows) !== null;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return false;
    throw error;
  }
}

function determinant(rows: readonly number[][]): number {
  if (rows.length === 1) return rows[0][0];
  return rows[0].reduce((sum, value, column) => {
    const minor = rows.slice(1).map(row => row.filter((_, i) => i !== column));
    return sum + (column % 2 === 0 ? value : -value) * determinant(minor);
  }, 0);
}

function labelledPair(answer: Answer): Answer {
  const match = /^\(([^,]+), ([^)]+)\)$/.exec(answer.parts[0]?.value ?? "");
  if (!match) throw new Error("A two-variable system must solve for two values");
  return { parts: ["x", "y"].map((name, i) => ({ name, kind: "fraction", value: match[i + 1] })) };
}

function joinedPair(equations: readonly string[]): string | null {
  return equations.length === 2 && equations.every(line => line === line.trim()) ? equations.join(";") : null;
}

function twoVariableQuestion(equations: readonly string[]) {
  const system = joinedPair(equations);
  return system && twoVariableSystem.readLimits({ systems: [system] }).ok ? { system } : null;
}

/** Recover the coefficients from the printed lines and compute the keys by column replacement. */
function readPrinted(rows: readonly string[]) {
  const lines = rows.filter(row => !row.includes("□"));
  const guideAt = lines.findIndex(line => line.startsWith("Subtract: ") || line.startsWith(ELIMINATE_Z_START));
  const equations = (guideAt === -1 ? lines : lines.slice(0, guideAt)).map(row => row.replace(/[−–]/g, "-"));
  const guide: Guide | undefined = guideAt === -1 ? undefined :
    lines[guideAt].startsWith(ELIMINATE_Z_START) ? "eliminate-z" :
      lines.length === guideAt + 3 ? "subtract-y-check" : "subtract-y";
  if (guide) {
    const expected = guideLines(equations, guide);
    if (!expected || expected.map(line => line.join("")).join("\n") !== lines.slice(guideAt).join("\n").replace(/[−–]/g, "-")) return null;
  }
  const expectedLabels = VARIABLES.slice(0, equations.length).map(name => `${name}=□`).join("");
  if (rows.slice(lines.length).join("") !== expectedLabels) return null;
  const matrix = equationsOf(equations);
  if (!matrix) {
    const system = !guide && joinedPair(equations);
    const pair = system ? twoVariableSystem.solveAgain([`${system}:□`]) : null;
    return pair ? { question: { equations }, answer: labelledPair(pair.answer) } : null;
  }
  const divisor = determinant(matrix.map(row => row.slice(0, -1)));
  if (!divisor) return null;
  const values = matrix.map((_, column) => fraction(determinant(matrix.map(row =>
    row.slice(0, -1).map((value, i) => i === column ? row[row.length - 1] : value))), divisor));
  return { question: { equations, ...(guide && { guide }) }, answer: key(values) };
}

function required({ equations, guide }: Question) {
  const rows = equationsOf(equations);
  if (!rows && !guide) {
    const pair = twoVariableQuestion(equations);
    if (pair) return {
      answer: labelledPair(twoVariableSystem.answer(pair)),
      steps: twoVariableSystem.steps(pair).slice(0, -1).map(({ text }) => text),
    };
  }
  const work = rows && eliminate(rows);
  if (!rows || !work) throw new Error("The equations need one solution for every variable");
  if (guide === "eliminate-z") {
    const steps = rows.slice(1).map((row, i) => {
      const reduced = row.map((value, column) => fraction(value - rows[0][column], 1));
      return `Eliminate z (${i + 2} - 1): ${rowText(reduced)}`;
    });
    const [x, y, z] = work.answer.parts;
    return { ...work, steps: [...steps, `Solve: x = ${x.value}, y = ${y.value}. Substitute: z = ${z.value}.`] };
  }
  if (guide) {
    const [first, second] = rows;
    const [x, y] = work.answer.parts;
    const difference = first.map((value, i) => fraction(value - second[i], 1));
    const steps = [`Subtract: ${rowText(difference)}, so x = ${x.value}`, `Substitute x = ${x.value} into the first equation to get y = ${y.value}`];
    if (guide === "subtract-y-check") steps.push("Check x and y in both equations.");
    return { ...work, steps };
  }
  return work;
}

const answer = (question: Question) => required(question).answer;

export const linearSystem: Shape<Limits, Question> = {
  id: "system.linear",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "systems must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "systems" && name !== "guide");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    const guide = raw.guide;
    if (guide !== undefined && guide !== "subtract-y" && guide !== "subtract-y-check" && guide !== "eliminate-z") {
      return { ok: false, problem: "guide must be subtract-y, subtract-y-check or eliminate-z" };
    }
    if (!Array.isArray(raw.systems) || raw.systems.length < 1 || raw.systems.length > 100) {
      return { ok: false, problem: "systems must list 1 to 100 groups of equations" };
    }
    const systems: string[][] = [];
    const seen = new Set<string>();
    for (const entry of raw.systems) {
      if (!Array.isArray(entry) || !entry.every((row): row is string => typeof row === "string")) {
        return { ok: false, problem: "each system must list its equations as text" };
      }
      const rows = equationsOf(entry);
      const id = [...entry].sort().join(";");
      if (seen.has(id) || !(rows ? withinArithmetic(rows) : twoVariableQuestion(entry))) {
        return { ok: false, problem: "systems must contain distinct groups of two to four linear equations with exactly one solution" };
      }
      if (guide && !guideLines(entry, guide)) return { ok: false, problem: "the guide needs equations with matching terms in the variable being removed" };
      seen.add(id);
      systems.push([...entry]);
    }
    return { ok: true, limits: { systems, ...(guide && { guide }) } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ systems, guide }) => systems.map(equations => ({ equations, ...(guide && { guide }) })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ equations }) => equations.length * 1000 + equations.join("").length,
    // Every admitted integer-coefficient line fits the full prompt width. Size the answer by its longest key.
    width: question => 1000 * Math.max(...answer(question).parts.map(part => part.value.length)) + question.equations.join(";").length,
    form: ({ equations }) => String(equations.length),
  }),
  identity: ({ equations }) => [...equations].sort().join(";"),
  answer,
  face({ equations, guide }): FieldsFace {
    const systemGuide = guide && guideLines(equations, guide);
    return { kind: "fields", prompt: equations.join(";"), rows: VARIABLES.slice(0, equations.length).map(name => ({ label: `${name}=`, blank: name })), ...(systemGuide && { systemGuide }) };
  },
  solveAgain: readPrinted,
  steps(question) {
    const work = required(question);
    return [...work.steps, answerLine(work.answer)].map(text => ({ text, marks: [] }));
  },
};
