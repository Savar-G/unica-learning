import type { Answer } from "../contract";
import { add, divide, fraction, multiply, simplestText, subtract, type Fraction } from "./fraction";

export const SYSTEM_VARIABLES = ["x", "y", "z", "w"];

export const signed = (value: Fraction) => (value.top < 0 ? "-" : "") +
  simplestText({ ...value, top: Math.abs(value.top) });
export const systemKey = (values: readonly Fraction[], variables = SYSTEM_VARIABLES): Answer => ({
  parts: values.map((value, i) => ({ name: variables[i], kind: "fraction", value: signed(value) })),
});

export function rowText(row: readonly Fraction[], variables = SYSTEM_VARIABLES): string {
  const terms = row.slice(0, -1).flatMap((value, i) => {
    if (!value.top) return [];
    const magnitude = Math.abs(value.top) === value.bottom ? "" :
      value.bottom === 1 ? String(Math.abs(value.top)) : `(${Math.abs(value.top)}/${value.bottom})`;
    return [(value.top < 0 ? "-" : "+") + magnitude + variables[i]];
  });
  return `${terms.join("").replace(/^\+/, "")}=${signed(row[row.length - 1])}`;
}

export function eliminate(matrix: readonly number[][], variables = SYSTEM_VARIABLES, detailed = false) {
  const size = matrix.length;
  const rows = matrix.map(row => row.map(value => fraction(value, 1)));
  const steps: string[] = [];
  const labels = rows.map((_, i) => i + 1);
  let nextLabel = size + 1;
  for (let column = 0; column < size; column++) {
    const pivot = rows.findIndex((row, i) => i >= column && row[column].top !== 0);
    if (pivot < 0) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    [labels[column], labels[pivot]] = [labels[pivot], labels[column]];
    for (let i = column + 1; i < size; i++) {
      if (!rows[i][column].top) continue;
      const multiple = divide(rows[i][column], rows[column][column]);
      rows[i] = rows[i].map((value, j) => subtract(value, multiply(multiple, rows[column][j])));
      const reduced = rowText(rows[i], variables);
      if (detailed) {
        const op = multiple.top < 0 ? "+" : "-";
        const magnitude = signed(fraction(Math.abs(multiple.top), multiple.bottom));
        const multiplier = magnitude === "1" ? "" : `${magnitude}×`;
        steps.push(`(${labels[i]}) ${op} ${multiplier}(${labels[column]}): ${reduced} (${nextLabel}).`);
        labels[i] = nextLabel++;
      } else {
        steps.push(`Eliminate ${variables[column]}: ${reduced}`);
      }
    }
  }
  const values: Fraction[] = Array.from({ length: size }, () => fraction(0, 1));
  for (let i = size - 1; i >= 0; i--) {
    const row = rows[i];
    const used = row.slice(i + 1, size).reduce((sum, coefficient, j) => add(sum, multiply(coefficient, values[i + j + 1])), fraction(0, 1));
    values[i] = divide(subtract(row[size], used), row[i]);
    if (detailed) {
      const usedValues = row.slice(i + 1, size).flatMap((coefficient, j) => coefficient.top
        ? [`${variables[i + j + 1]} = ${signed(values[i + j + 1])}`] : []);
      const reduced = rowText(row.map((coefficient, j) => j === size ? subtract(coefficient, used) :
        j > i ? fraction(0, 1) : coefficient), variables);
      const action = usedValues.length ? `Put ${usedValues.join(" and ")} into (${labels[i]})` : `Solve (${labels[i]})`;
      steps.push(`${action}: ${reduced}, so ${variables[i]} = ${signed(values[i])}.`);
    } else {
      steps.push(`Substitute: ${variables[i]} = ${signed(values[i])}`);
    }
  }
  return { answer: systemKey(values, variables), steps };
}

export function threeEquationElimination(rows: readonly number[][]): string[] {
  const [first, second, third] = rows;
  if (first[0] !== 1) return eliminate(rows, SYSTEM_VARIABLES.slice(0, 3), true)!.steps;
  const reduced = [second, third].map(row => row.map((value, i) => value - row[0] * first[i]));
  const format = (row: number[]) => rowText(row.map(value => fraction(value, 1)), ["x", "y", "z"]);
  const [a, b] = reduced;
  const values = eliminate(rows, SYSTEM_VARIABLES.slice(0, 3))!.answer.parts.map(part => part.value);
  const [x, y, z] = values;
  const subtractFirst = (number: number, row: readonly number[], result: number[]) =>
    `(${number}) - ${row[0]}×(1): ${format(result)}`;
  const final = `Put y = ${y} and z = ${z} into (1): x = ${first[3]} - ${first[1] * Number(y)} - ${first[2] * Number(z)} = ${x}.`;
  if (a[2] === 0) {
    const onlyZ = [0, 0, b[2], b[3] - b[1] * Number(y)];
    return [`Eliminate x. ${subtractFirst(2, second, a)}, so y = ${y}.`,
      `${subtractFirst(3, third, b)}. Put y = ${y}: ${format(onlyZ)}, so z = ${z}.`, final];
  }
  const multiple = b[2] / a[2];
  if (!Number.isSafeInteger(multiple) || multiple <= 0) return eliminate(rows, SYSTEM_VARIABLES.slice(0, 3), true)!.steps;
  const onlyY = b.map((value, i) => value - multiple * a[i]);
  const reducedY = format(onlyY);
  return [`Eliminate x. ${subtractFirst(2, second, a)} (4).`,
    `${subtractFirst(3, third, b)} (5).`,
    `Eliminate z. (5) - ${multiple}×(4): ${reducedY}${reducedY === `y=${y}` ? "" : `, so y = ${y}`}.`,
    `Put y = ${y} into (4): z = ${z}.`, final];
}

export function comparableTripleSteps(rows: number[][], answer: Answer): string[] | null {
  const [[a, b, c, d], [e, f, g, h], [i, j, k, l]] = rows;
  if (a !== 1 || c !== 0 || g !== 1 || i !== 1 || j !== 1) return null;
  const yTerm = f - e * b;
  const zConstant = h - e * d;
  const yCoefficient = j - b - k * yTerm;
  const constant = d + k * zConstant;
  const [x, y, z] = answer.parts.map(part => part.value);
  const expression = (linear: number, offset: number) =>
    rowText([fraction(linear, 1), fraction(0, 1)], ["y"]).split("=")[0] + (offset >= 0 ? `+${offset}` : offset);
  return [
    "The compare lines are (1)×2, (2)×3 and (3)×4, so both groups give the same values.",
    `From (1): x = ${d} - ${b}y.`,
    `Put into (2): ${e * d} ${yTerm < 0 ? "-" : "+"} ${Math.abs(yTerm)}y + z = ${h}, so z = ${expression(-yTerm, zConstant)}.`,
    `Put both into (3): (${d}-${b}y) + y + ${k}(${expression(-yTerm, zConstant)}) = ${l}.`,
    `Collect: ${expression(yCoefficient, constant)} = ${l}, so y = ${y}. Then x = ${x} and z = ${z}.`,
  ];
}

export function fractionalTripleSteps(rows: number[][], answer: Answer): string[] | null {
  const [[a, b, c, d], [e, f, g, h], [i, j, k, l]] = rows;
  if (a !== 2 || b !== 1 || c !== 0 || e !== 1 || f !== -1 || g !== 1 || i !== 0 || j !== 1 || k !== 1) return null;
  const m = h - l;
  const exact = fraction(d - 2 * m, 5);
  const format = (v: Fraction) => `${v.top}/${v.bottom}`;
  const x = add(multiply(fraction(2, 1), exact), fraction(m, 1));
  const z = subtract(fraction(l, 1), exact);
  if (!answer.parts.some(part => part.value.includes("/"))) return null;
  return [
    `From (3): z = ${l} - y.`,
    `Put into (2): x - 2y + ${l} = ${h}, so x - 2y = ${m}.`,
    `Double it: 2x - 4y = ${2 * m}. Subtract from (1): 5y = ${d - 2 * m}, so y = ${format(exact)}.`,
    `Substitute y: x = 2(${format(exact)}) ${m < 0 ? "-" : "+"} ${Math.abs(m)} = ${format(x)}. Then z = ${l} - ${format(exact)} = ${format(z)}.`,
  ];
}

export function isolatedPairSteps(rows: number[][], expression: string, answer: Answer): string[] {
  const [[a, b, c], [d, e, f]] = rows;
  const slope = fraction(-a, b), intercept = fraction(c, b);
  const coefficient = add(fraction(d, 1), multiply(fraction(e, 1), slope));
  const offset = multiply(fraction(e, 1), intercept);
  const [x, y] = answer.parts.map(part => part.value);
  const term = rowText([coefficient, offset], ["x"]).split("=")[0];
  const combined = `${term} ${offset.top < 0 ? "-" : "+"} ${signed(fraction(Math.abs(offset.top), offset.bottom))}`;
  const right = subtract(fraction(f, 1), offset);
  const sign = e < 0 ? "-" : "+";
  return [
    `Substitute (1) into (2): ${d}x ${sign} ${Math.abs(e)}(${expression}) = ${f}.`,
    `Expand and collect: ${combined} = ${f}, so ${term} = ${signed(right)} and x = ${x}.`,
    `Put x = ${x} into (1): y = ${y}.`,
  ];
}
