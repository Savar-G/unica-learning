import { isRecord } from "../shapes/shape";
import { readLevel9Line } from "../level-9-linear";
import { readExpr, solve, type Expr } from "./solver";

export interface AffineStory {
  affine: {
    input: string;
    output: string;
    starting: Expr;
    rate: Expr;
    at?: Expr;
  };
}

export function readAffineStory(raw: unknown, slots: readonly string[]): AffineStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !isRecord(raw.affine)) return null;
  const { input, output, starting, rate, at } = raw.affine;
  if (Object.keys(raw.affine).length !== (at === undefined ? 4 : 5) || typeof input !== "string" || !/^[a-z]$/.test(input) ||
      typeof output !== "string" || !/^[A-Z]$/.test(output)) return null;
  const b = readExpr(starting, slots, 7);
  const m = readExpr(rate, slots);
  const x = at === undefined ? null : readExpr(at, slots);
  return b.ok && m.ok && (x === null || x.ok)
    ? { affine: { input, output, starting: b.expr, rate: m.expr, ...(x && { at: x.expr }) } } : null;
}

export function readAffineStoryEquation(text: string): string | null {
  const variables = [...new Set(text.match(/[A-Za-z]/g))];
  const input = variables.find(letter => /^[a-z]$/.test(letter));
  const output = variables.find(letter => /^[A-Z]$/.test(letter));
  if (variables.length !== 2 || !input || !output) return null;
  const normal = text.replace(/[A-Za-z]/g, letter => letter === input ? "x" : "y");
  const line = readLevel9Line(normal);
  if (!line?.value.startsWith("y=") || !line.value.includes("x")) return null;
  return line.value.replace(/[xy]/g, letter => letter === "x" ? input : output);
}

export function solveAffineStory({ affine: { input, output, starting, rate, at } }: AffineStory, values: Readonly<Record<string, number>>) {
  const slope = solve(rate, values);
  if (!slope.ok) return slope;
  const intercept = solve(starting, values);
  if (!intercept.ok) return intercept;
  if (slope.value < 1) return { ok: false as const, problem: "an increasing story rule needs a positive rate" };
  const lines = [...slope.lines, ...intercept.lines];
  if (at) {
    const x = solve(at, values);
    if (!x.ok) return x;
    const value = slope.value * x.value + intercept.value;
    if (!Number.isSafeInteger(value)) return { ok: false as const, problem: "the predicted result must be an exact whole number" };
    return { ok: true as const, value: String(value), lines: [...lines, ...x.lines,
      `${slope.value} × ${x.value} + ${intercept.value} = ${value}`] };
  }
  const increase = slope.value === 1 ? input : `${slope.value}${input}`;
  const base = intercept.value === 0 ? "" : `+${intercept.value}`;
  return { ok: true as const, value: `${output}=${increase}${base}`, lines };
}
