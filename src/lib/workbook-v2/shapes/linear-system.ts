import { answerLine, SYSTEM_VARIABLE_PAIRS, type Answer, type FieldsFace } from "../contract";
import { add, divide, fraction, gcd, lcm, multiply, simplestText, subtract, type Fraction } from "./fraction";
import { printedThreeEquations } from "./printed-three-equations";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";
import { difference, readLinearForm } from "./two-variable-form";
import { twoVariableSystem } from "./two-variable-system";

const VARIABLES = ["x", "y", "z", "w"];
const WHOLE = /^-?(?:0|[1-9]\d{0,3})$/;
const ELIMINATE_Z_START = "(2 - 1): (";

const GUIDES = ["subtract-y", "subtract-y-check", "eliminate-z", "multiply-y", "clear-fractions", "substitute-y", "substitution", "compare-methods", "four-total", "four-compare", "compare-triples", "adjust-triple", "adjust-triple-both"] as const;
type Guide = (typeof GUIDES)[number];
const GUIDE_PREFIX: Record<Exclude<Guide, "subtract-y-check">, string> = {
  "subtract-y": "Subtract: ",
  "eliminate-z": ELIMINATE_Z_START,
  "multiply-y": "Multiply equation (2) by ",
  "clear-fractions": "First equation: multiply by ",
  "substitute-y": "Replace y: ",
  substitution: "Solve by substitution.",
  "compare-methods": "Solve both ways and compare.",
  "four-total": "Add all four: 3(x+y+z+w) = ",
  "four-compare": "Add the equations and compare with subtraction.",
  "compare-triples": "Compare (1): ",
  "adjust-triple": "Change equation (1): ",
  "adjust-triple-both": "Then change equation (1): ",
};
const printedGuide = (line: string) => GUIDES.find(guide => guide !== "subtract-y-check" && line.startsWith(GUIDE_PREFIX[guide]));
interface Question { equations: string[]; guide?: Guide }
interface Limits { systems: string[][]; guide?: Guide }

const signed = (value: Fraction) => (value.top < 0 ? "-" : "") +
  simplestText({ ...value, top: Math.abs(value.top) });
const key = (values: readonly Fraction[], variables = VARIABLES): Answer => ({
  parts: values.map((value, i) => ({ name: variables[i], kind: "fraction", value: signed(value) })),
});

function variablesOf(equations: readonly string[]): string[] {
  const conventional = VARIABLES.slice(0, equations.length);
  if (equations.length !== 2) return conventional;
  const used = [...new Set(equations.join("").match(/[a-z]/g))].sort();
  return SYSTEM_VARIABLE_PAIRS.includes(used.join("")) ? used : conventional;
}

function wholeEquations(equations: readonly string[], active: readonly string[]): number[][] | null {
  if (equations.length < 2 || equations.length > VARIABLES.length) return null;
  const matrix: number[][] = [];
  for (const equation of equations) {
    const parts = equation.split("=");
    if (parts.length !== 2 || !WHOLE.test(parts[1])) return null;
    const written = parts[0].match(/[+-]?(?:[1-9]\d?)?[a-z]/g);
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

function expandedEquation(equation: string, variables: readonly string[]): number[] | null {
  if (!/^[xyz0-9()+\-=]+$/.test(equation)) return null;
  const [left, right, extra] = equation.split("=");
  if (!left || !right || extra !== undefined) return null;
  const coefficients: Fraction[] = [];
  let constant: Fraction | null = null;
  for (const selected of variables) {
    const collapse = (text: string) => text.replace(/[xyz]/g, name => name === selected ? "x" : "y");
    const lhs = readLinearForm(collapse(left)), rhs = readLinearForm(collapse(right));
    if (!lhs || !rhs) return null;
    coefficients.push(difference(lhs.x, rhs.x));
    constant ??= difference(rhs.constant, lhs.constant);
  }
  const terms = [...coefficients, constant!];
  return terms.every(term => term.bottom === 1 && Math.abs(term.top) <= 9999)
    ? terms.map(term => term.top) : null;
}

function expandedEquations(equations: readonly string[], variables: readonly string[]): number[][] | null {
  if (equations.length !== 3) return null;
  try {
    const rows = equations.map(equation => expandedEquation(equation, variables));
    return rows.every(row => row !== null) ? rows : null;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}

function equationsOf(equations: readonly string[]): number[][] | null {
  const variables = variablesOf(equations);
  return wholeEquations(equations, variables) ?? expandedEquations(equations, variables);
}

const isAdjustment = (guide?: Guide): guide is "adjust-triple" | "adjust-triple-both" =>
  guide === "adjust-triple" || guide === "adjust-triple-both";

const comparisonLabels = (variables: readonly string[]) => [
  ...variables.map(name => ({ label: "A " + name + "=", blank: "before-" + name })),
  ...variables.map(name => ({ label: "B " + name + "=", blank: "after-" + name })),
];

const comparisonAnswer = (before: Answer, after: Answer): Answer => ({ parts: [
  ...before.parts.map(part => ({ ...part, name: "before-" + part.name })),
  ...after.parts.map(part => ({ ...part, name: "after-" + part.name })),
] });

function changedRows(rows: number[][], guide?: Guide): number[][] {
  if (!isAdjustment(guide)) return rows;
  const [first, ...rest] = rows;
  return [[first[0] + 1, ...first.slice(1)], ...rest];
}

const scaledTriple = (rows: number[][]) => rows.map((row, i) => row.map(value => fraction(value * (i + 2), 1)));

function guideLines(equations: readonly string[], guide: Guide): string[][] | null {
  const [first] = equations;
  const variables = variablesOf(equations);
  if (variables.join("") !== VARIABLES.slice(0, equations.length).join("")) return null;
  const rows = wholeEquations(equations, variables);
  if (guide === "multiply-y") {
    if (rows?.length !== 2 || !rows[1][1]) return null;
    const factor = rows[0][1] / rows[1][1];
    return Number.isInteger(factor) && factor >= 2 && factor <= 4 ? [[GUIDE_PREFIX[guide], " to match y."]] : null;
  }
  if (guide === "clear-fractions") {
    const written = [...first.matchAll(/\/([1-9][0-9]?)/g)].map(([, bottom]) => Number(bottom));
    if (equations.length !== 2 || written.length < 2 || !twoVariableQuestion(equations)) return null;
    const [left, right] = first.split("=").map(readLinearForm);
    if (!left || !right) return null;
    const multiplier = [...written, left.x.bottom, left.y.bottom, left.constant.bottom,
      right.x.bottom, right.y.bottom, right.constant.bottom].reduce(lcm);
    return Number.isSafeInteger(multiplier) ? [[GUIDE_PREFIX[guide] + multiplier + "."]] : null;
  }
  if (guide === "substitute-y") {
    if (equations.length !== 2 || !/^y=[2-5]x[+-][1-8]$/.test(first) || !twoVariableQuestion(equations)) return null;
    const second = /^(-?(?:[1-9][0-9]?)?x)([+-](?:[1-9][0-9]?)?)y=(-?\d+)$/.exec(equations[1]);
    return second ? [[`${GUIDE_PREFIX[guide]}${second[1]}${second[2]}(`, `) = ${second[3]}`]] : null;
  }
  if (guide === "substitution" || guide === "compare-methods") {
    const pair = rows?.length === 2 || twoVariableQuestion(equations);
    return pair ? [[GUIDE_PREFIX[guide]]] : null;
  }
  if (guide === "four-total" || guide === "four-compare") {
    if (rows?.length !== 4) return null;
    const coefficients = rows.map(row => row.slice(0, 4));
    if (!coefficients.every(row => row.filter(value => value === 1).length === 3 && row.includes(0)) ||
        new Set(coefficients.map(row => row.indexOf(0))).size !== 4 || rows.reduce((sum, row) => sum + row[4], 0) % 3 !== 0) return null;
    return guide === "four-total" ? [[GUIDE_PREFIX[guide], ""]] : [[GUIDE_PREFIX[guide]]];
  }
  if (guide === "compare-triples") {
    return rows?.length === 3 ? scaledTriple(rows).map((row, i) => [`Compare (${i + 1}): ${rowText(row)}`]) : null;
  }
  if (isAdjustment(guide)) {
    if (rows?.length !== 3 || !rows[0][0]) return null;
    const [first] = changedRows(rows, guide);
    return [[GUIDE_PREFIX[guide] + rowText(first.map(value => fraction(value, 1)))]];
  }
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

function rowText(row: readonly Fraction[], variables = VARIABLES): string {
  const terms = row.slice(0, -1).flatMap((value, i) => {
    if (!value.top) return [];
    const magnitude = Math.abs(value.top) === value.bottom ? "" :
      value.bottom === 1 ? String(Math.abs(value.top)) : `(${Math.abs(value.top)}/${value.bottom})`;
    return [(value.top < 0 ? "-" : "+") + magnitude + variables[i]];
  });
  return `${terms.join("").replace(/^\+/, "")}=${signed(row[row.length - 1])}`;
}

function eliminate(matrix: readonly number[][], variables = VARIABLES) {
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
      steps.push(`Eliminate ${variables[column]}: ${rowText(rows[i], variables)}`);
    }
  }
  const values: Fraction[] = Array.from({ length: size }, () => fraction(0, 1));
  for (let i = size - 1; i >= 0; i--) {
    const row = rows[i];
    const used = row.slice(i + 1, size).reduce((sum, coefficient, j) => add(sum, multiply(coefficient, values[i + j + 1])), fraction(0, 1));
    values[i] = divide(subtract(row[size], used), row[i]);
    steps.push(`Substitute: ${variables[i]} = ${signed(values[i])}`);
  }
  return { answer: key(values, variables), steps };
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

function readPrinted(rows: readonly string[]) {
  const lines = rows.filter(row => !row.includes("□"));
  const guideAt = lines.findIndex(line => printedGuide(line) !== undefined);
  const equations = (guideAt === -1 ? lines : lines.slice(0, guideAt)).map(row => row.replace(/[−–]/g, "-"));
  const kind = guideAt === -1 ? undefined : printedGuide(lines[guideAt]);
  const guide = kind === "subtract-y" && lines.length === guideAt + 3 ? "subtract-y-check" : kind;
  if (guide) {
    const expected = guideLines(equations, guide);
    if (!expected || expected.map(line => line.join("")).join("\n") !== lines.slice(guideAt).join("\n").replace(/[−–]/g, "-")) return null;
  }
  const variables = variablesOf(equations);
  const labels = guide === "adjust-triple-both" ? comparisonLabels(variables).map(row => row.label)
    : variables.map(name => name + "=");
  const expectedLabels = labels.map(label => label + "□").join("");
  if (rows.slice(lines.length).join("") !== expectedLabels) return null;
  const matrix = wholeEquations(equations, variables) ?? printedThreeEquations(equations);
  if (!matrix) {
    const system = joinedPair(equations);
    const pair = system ? twoVariableSystem.solveAgain([`${system}:□`]) : null;
    return pair ? { question: { equations, ...(guide && { guide }) }, answer: labelledPair(pair.answer) } : null;
  }
  const read = (system: number[][]): Answer | null => {
    const divisor = determinant(system.map(row => row.slice(0, -1)));
    if (!divisor) return null;
    const values = system.map((_, column) => fraction(determinant(system.map(row =>
      row.slice(0, -1).map((value, i) => i === column ? row[row.length - 1] : value))), divisor));
    return key(values, variables);
  };
  const after = read(changedRows(matrix, guide));
  const before = isAdjustment(guide) ? read(matrix) : null;
  if (!after || (isAdjustment(guide) && !before)) return null;
  const answer = guide === "adjust-triple-both" && before ? comparisonAnswer(before, after) : after;
  return { question: { equations, ...(guide && { guide }) }, answer };
}

function twoRowSteps(rows: number[][], variables: string[], solution: Answer): string[] {
  const [first, second] = rows;
  const multipliers = variables.map((_, i) => {
    const common = gcd(first[i], second[i]);
    return [Math.abs(second[i]) / common, Math.abs(first[i]) / common];
  });
  const cost = (pair: number[]) => pair[0] + pair[1];
  const column = cost(multipliers[0]) < cost(multipliers[1]) ? 0 : 1;
  const [a, b] = multipliers[column];
  const sign = Math.sign(first[column]) === Math.sign(second[column]) ? -1 : 1;
  const scaledText = (row: number[], multiple: number) =>
    rowText(row.map(value => fraction(multiple * value, 1)), variables);
  const instructions = [
    ...(a > 1 ? [`Multiply (1) by ${a}: ${scaledText(first, a)}`] : []),
    ...(b > 1 ? [`Multiply (2) by ${b}: ${scaledText(second, b)}`] : []),
  ];
  const reduced = first.map((value, i) => fraction(a * value + sign * b * second[i], 1));
  const other = solution.parts[1 - column];
  const removed = solution.parts[column];
  const equation = rowText(reduced, variables);
  const solved = `${other.name} = ${other.value}`;
  const reduction = equation === solved.replaceAll(" ", "") ? solved : `${equation}, so ${solved}`;
  return [
    ...instructions,
    `${sign === 1 ? "Add" : "Subtract"}: ${reduction}`,
    `Substitute ${other.name} = ${other.value} into (1) to get ${removed.name} = ${removed.value}.`,
  ];
}

function normalizedPair(equations: string[]) {
  const rows: number[][] = [];
  const steps: string[] = [];
  for (const [index, equation] of equations.entries()) {
    const [left, right] = equation.split("=").map(readLinearForm);
    if (!left || !right) return null;
    const values = [difference(left.x, right.x), difference(left.y, right.y), difference(right.constant, left.constant)];
    const written = [
      ...[...equation.matchAll(/\/(\d+)/g)].map(([, denominator]) => Number(denominator)),
      ...[...equation.matchAll(/\.(\d+)/g)].map(([, decimals]) => 10 ** decimals.length),
    ];
    const multiple = [...written, ...values.map(value => value.bottom)].reduce(lcm, 1);
    const row = values.map(value => multiply(value, fraction(multiple, 1)));
    if (row.some(value => value.bottom !== 1)) return null;
    rows.push(row.map(value => value.top));
    const label = multiple > 1 ? `Multiply (${index + 1}) by ${multiple} and collect`
      : equation.includes("(") ? `Expand and collect (${index + 1})` : `Collect (${index + 1})`;
    const normal = rowText(row, ["x", "y"]);
    if (normal !== equation) steps.push(`${label}: ${normal}`);
  }
  return { rows, steps };
}

function substitutionSteps(equations: string[], rows: number[][], solution: Answer) {
  const isolated = equations.findIndex(equation => /^[xy]=/.test(equation));
  const row = isolated === -1 ? rows.findIndex(coefficients => coefficients.slice(0, 2).some(value => Math.abs(value) === 1)) : isolated;
  const first = row < 0 ? 0 : row;
  const [a, b, total] = rows[first];
  const column = isolated !== -1 ? Number(equations[isolated][0] === "y") :
    a !== 0 && (b === 0 || Math.abs(a) <= Math.abs(b)) ? 0 : 1;
  const coefficient = column === 0 ? a : b;
  const other = column === 0 ? b : a;
  const variable = solution.parts[column].name;
  const unknown = solution.parts[1 - column].name;
  const express = fraction(-other, coefficient), constant = fraction(total, coefficient);
  const term = express.top ? rowText([express, fraction(0, 1)], [unknown]).split("=")[0] : "";
  const scalar = constant.top || !term ? (term && constant.top > 0 ? "+" : "") + signed(constant) : "";
  const rewrite = isolated !== -1 ? equations[isolated].slice(2) : term + scalar;
  const target = equations[1 - first];
  const [left, right] = target.split("=").map(text => text.replaceAll(variable, `(${rewrite})`));
  const showProducts = (text: string) => text.replace(/(\d)\(/g, "$1×(");
  return [
    `Isolate ${variable} in (${first + 1}): ${variable}=${rewrite}`,
    `Substitute in (${2 - first}): ${showProducts(left)}=${showProducts(right)}, so ${unknown} = ${solution.parts[1 - column].value}`,
  ];
}

function workedPairSteps(equations: string[], guide: Guide | undefined, answer: Answer): string[] | null {
  try {
    const ordinary = wholeEquations(equations, ["x", "y"]);
    const normalized = ordinary ? { rows: ordinary, steps: [] } : normalizedPair(equations);
    if (!normalized) return null;
    const { rows, steps } = normalized;
    const elimination = rows.every(row => row[0] && row[1]) ? twoRowSteps(rows, ["x", "y"], answer) : eliminate(rows)?.steps;
    if (!elimination) return null;
    if (guide === "substitute-y" || guide === "substitution") return substitutionSteps(equations, rows, answer);
    if (guide === "compare-methods") {
      const operations = elimination.slice(0, -1).join(". ");
      return [...substitutionSteps(equations, rows, answer), ...steps, operations, "Both methods give the same values."];
    }
    return [...steps, ...elimination];
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}

function required({ equations, guide }: Question) {
  const variables = variablesOf(equations);
  const whole = wholeEquations(equations, variables);
  const rows = whole ?? expandedEquations(equations, variables);
  if (!rows) {
    const pair = twoVariableQuestion(equations);
    if (pair) {
      const initial = guide === "clear-fractions" ? guideLines(equations, guide)?.[0] :
        guide === "substitute-y" ? [`Replace y with ${equations[0].slice(2)} in equation (2).`] : undefined;
      return {
        answer: labelledPair(twoVariableSystem.answer(pair)),
        steps: [...(initial ?? []), ...twoVariableSystem.steps(pair).slice(0, -1).map(({ text }) => text)],
      };
    }
  }
  const work = rows && eliminate(changedRows(rows, guide), variables);
  if (!rows || !work) throw new Error("The equations need one solution for every variable");
  if (guide === "compare-triples") {
    const comparison = scaledTriple(rows).map((row, i) => `Multiply (${i + 1}) by ${i + 2}: ${rowText(row)}`);
    return { ...work, steps: [...comparison, "Both groups give the same values.", ...work.steps] };
  }
  if (isAdjustment(guide)) {
    const before = eliminate(rows, variables)!;
    const earlier = before.answer.parts.map(part => `${part.name} = ${part.value}`).join(", ");
    return { ...work, ...(guide === "adjust-triple-both" && { answer: comparisonAnswer(before.answer, work.answer) }),
      steps: [`First solve the original equations: ${earlier}`, guideLines(equations, guide)![0][0], ...work.steps] };
  }
  if (guide === "multiply-y") {
    const [first, second] = rows;
    const factor = first[1] / second[1];
    const scaled = second.map(value => fraction(factor * value, 1));
    const reduced = first.map((value, i) => fraction(value - factor * second[i], 1));
    const [x, y] = work.answer.parts;
    return { ...work, steps: [`Multiply (2) by ${factor}: ${rowText(scaled)}`,
      `Subtract: ${rowText(reduced)}, so x = ${x.value}`,
      `Substitute x = ${x.value} into (1) to get y = ${y.value}.`] };
  }
  if (guide === "four-total" || guide === "four-compare") {
    const total = rows.reduce((sum, row) => sum + row[4], 0) / 3;
    const steps = [`Add all four: 3(x+y+z+w) = ${3*total}`, `The total is ${total}.`];
    rows.forEach(row => steps.push(`${VARIABLES[row.indexOf(0)]} = ${total} - ${row[4]}`));
    return { ...work, steps };
  }
  if (guide === "eliminate-z") {
    const steps = rows.slice(1).map((row, i) => {
      const reduced = row.map((value, column) => fraction(value - rows[0][column], 1));
      return `Eliminate z (${i + 2} - 1): ${rowText(reduced)}`;
    });
    const [x, y, z] = work.answer.parts;
    return { ...work, steps: [...steps, `Solve: x = ${x.value}, y = ${y.value}. Substitute: z = ${z.value}.`] };
  }
  if (guide === "substitution" || guide === "compare-methods") return work;
  if (guide) {
    const [first, second] = rows;
    const [x, y] = work.answer.parts;
    const difference = first.map((value, i) => fraction(value - second[i], 1));
    const steps = [`Subtract: ${rowText(difference)}, so x = ${x.value}`, `Substitute x = ${x.value} into the first equation to get y = ${y.value}`];
    if (guide === "subtract-y-check") steps.push("Check x and y in both equations.");
    return { ...work, steps };
  }
  return whole ? work : {
    ...work,
    steps: [...rows.map(row => `Collect: ${rowText(row.map(value => fraction(value, 1)), variables)}`), ...work.steps],
  };
}

const answer = (question: Question) => required(question).answer;

function workedTripleSteps(equations: string[], answer: Answer): string[] | null {
  const rows = equationsOf(equations);
  if (!rows || rows.length !== 3) return null;
  const stated = equations.findIndex(equation => /^[xyz]=/.test(equation));
  if (stated !== -1) {
    const [name, expression] = equations[stated].split("=");
    if (!expression.includes(name)) {
      const otherEquations = equations.flatMap((equation, index) => {
        if (index === stated) return [];
        const prefix = equation.includes(name) ? `Substitute in (${index + 1})` : `Keep (${index + 1})`;
        const changed = equation.replaceAll(name, `(${expression})`);
        const expanded = changed === equation ? null : expandedEquation(changed, VARIABLES.slice(0, 3));
        const simplified = expanded ? `, giving ${rowText(expanded.map(value => fraction(value, 1)))}` : "";
        return [`${prefix}: ${changed.replace(/(\d)\(/g, "$1×(")}${simplified}`];
      });
      const otherValues = answer.parts.filter(part => part.name !== name);
      const values = otherValues.map(part => `${part.name} = ${part.value}`).join(", ");
      const found = answer.parts.find(part => part.name === name)!;
      return [...otherEquations, `Solve: ${values}. Substitute: ${name} = ${found.value}.`];
    }
  }
  const options = VARIABLES.slice(0, 3).map((variable, column) => {
    const magnitudes = rows.map(row => Math.abs(row[column]));
    const present = magnitudes.filter(Boolean);
    const multiple = present.reduce(lcm, 1);
    return { variable, column, factors: magnitudes.map(value => value ? multiple / value : 1),
      cost: present.length };
  }).filter(option => option.cost >= 2);
  const edits = (option: typeof options[number]) => option.factors.filter(factor => factor > 1).length;
  options.sort((a, b) => a.cost - b.cost || edits(a) - edits(b) ||
    Math.max(...a.factors) - Math.max(...b.factors));
  const nominated = options[0];
  if (!nominated) return null;
  const { variable, column, factors } = nominated;
  const asText = (row: number[]) => rowText(row.map(value => fraction(value, 1)), VARIABLES.slice(0, 3));
  const scaled = rows.map((row, i) => row.map(value => value * factors[i]));
  if (scaled.some(row => row.some(value => !Number.isSafeInteger(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER / 2))) return null;
  const collected = equations.flatMap((equation, i) =>
    equation !== asText(rows[i]) ? [`Collect (${i + 1}): ${asText(rows[i])}`] : []);
  const multiplied = scaled.flatMap((row, i) =>
    factors[i] > 1 ? [`Multiply (${i + 1}) by ${factors[i]}: ${asText(row)}`] : []);
  const pivot = scaled.findIndex(row => row[column] !== 0);
  const reduced = scaled.flatMap((row, i) => {
    if (i === pivot) return [];
    if (row[column] === 0) return [`Keep (${i + 1}): ${asText(row)}`];
    const sign = row[column] === scaled[pivot][column] ? -1 : 1;
    const result = row.map((value, j) => value + sign * scaled[pivot][j]);
    const operation = sign > 0 ? `Add (${i + 1}) and (${pivot + 1})` : `Subtract (${pivot + 1}) from (${i + 1})`;
    return [`${operation}: ${asText(result)}`];
  });
  const remaining = answer.parts.filter(part => part.name !== variable);
  const found = answer.parts[column];
  const values = remaining.map(part => `${part.name} = ${part.value}`).join(", ");
  const matchedAcrossAllThree = options.filter(option => option.cost === 3 && edits(option) === 0);
  const choice = matchedAcrossAllThree.length === 1 && matchedAcrossAllThree[0] === nominated
    ? [`Choose ${variable} because its coefficients have equal magnitude.`] : [];
  const preparation = [...(collected.length ? [collected.join(". ")] : []), ...choice, ...multiplied];
  return [...preparation, ...reduced, `Solve: ${values}. Substitute: ${found.name} = ${found.value}.`];
}

function fourWayComparison(equations: string[], answer: Answer): string[] | null {
  const rows = wholeEquations(equations, VARIABLES);
  if (!rows || rows.length !== 4) return null;
  const base = rows.find(row => row[0] === 0)!;
  const baseNumber = rows.indexOf(base) + 1;
  const ordered = VARIABLES.slice(1).map(name => rows.find(row => row[VARIABLES.indexOf(name)] === 0)!);
  const total = rows.reduce((sum, row) => sum + row[4], 0) / 3;
  const offsets = ordered.map(row => base[4] - row[4]);
  const shifts = offsets.map((offset, index) => `${VARIABLES[index + 1]} = x ${offset < 0 ? "-" : "+"} ${Math.abs(offset)}`);
  const sum = offsets.reduce((value, offset) => value + offset, 0);
  return [
    `Add all four: 3(x+y+z+w) = ${total * 3}, so the total is ${total}.`,
    `Subtract equation (${baseNumber}) from the total: x = ${total} - (${base[4]}) = ${answer.parts[0].value}.`,
    `Subtract each of the other equations from (${baseNumber}): ${shifts.join(", ")}.`,
    `Substitute in (${baseNumber}): 3x ${sum < 0 ? "-" : "+"} ${Math.abs(sum)} = ${base[4]}, so x = ${answer.parts[0].value}.`,
    "Both methods give the same values.",
  ];
}

export function workedLinearSystemSteps(question: Question) {
  const work = required(question);
  const { equations, guide } = question;
  const variables = variablesOf(equations);
  const explicitPairMethod = guide === "clear-fractions" || guide === "substitute-y" ||
    guide === "substitution" || guide === "compare-methods";
  let revised: string[] | null = null;
  if (equations.length === 2 && (!guide || explicitPairMethod)) {
    const whole = wholeEquations(equations, variables);
    if (!guide && whole?.every(row => row[0] && row[1])) {
      revised = twoRowSteps(whole, variables, work.answer);
    } else if (variables.join("") === "xy" && (!whole || explicitPairMethod)) {
      revised = workedPairSteps(equations, guide, work.answer);
    }
  }
  if (!guide && equations.length === 3) revised = workedTripleSteps(equations, work.answer);
  if (guide === "four-compare") revised = fourWayComparison(equations, work.answer);
  return [...(revised ?? work.steps), answerLine(work.answer)].map(text => ({ text, marks: [] }));
}


export const linearSystem: Shape<Limits, Question> = {
  id: "system.linear",
  version: 2,
  answerKind: "fraction",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "systems must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "systems" && name !== "guide");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    const guide = GUIDES.find(kind => kind === raw.guide);
    if (raw.guide !== undefined && !guide) {
      return { ok: false, problem: `guide must be one of ${GUIDES.join(", ")}` };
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
      const uniqueSolution = rows ? withinArithmetic(rows) : twoVariableQuestion(entry);
      if (seen.has(id) || !uniqueSolution || (rows && isAdjustment(guide) && !withinArithmetic(changedRows(rows, guide)))) {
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
    width: question => 1000 * Math.max(...answer(question).parts.map(part => part.value.length)) + question.equations.join(";").length,
    form: ({ equations }) => String(equations.length),
  }),
  identity: ({ equations }) => [...equations].sort().join(";"),
  answer,
  face({ equations, guide }): FieldsFace {
    const systemGuide = guide && guideLines(equations, guide);
    const variables = variablesOf(equations);
    const comparison = guide === "adjust-triple-both";
    const rows = comparison ? comparisonLabels(variables) : variables.map(name => ({ label: name + "=", blank: name }));
    return { kind: "fields", prompt: equations.join(";"), rows, ...(systemGuide && { systemGuide }),
      ...(comparison && { systemComparison: true }) };
  },
  solveAgain: readPrinted,
  workedSteps: workedLinearSystemSteps,
  steps(question) {
    const work = required(question);
    return [...work.steps, answerLine(work.answer)].map(text => ({ text, marks: [] }));
  },
};
