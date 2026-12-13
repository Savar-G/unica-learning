// Placement wording is chosen by the authored row and applied after the
// independent check of the printed shape. Workbook faces do not change.
import { expressionOf } from "../shapes/fraction-read";
import type { TestForm } from "./test-rows";

const styles = {
  "larger-root-decimal": { shape: "quadratic.factor", form: "number" },
  "linear-inequality": { shape: "inequality.linear", form: "number" },
  "line-through-points": { shape: "line.x-intercept", form: "solution_pair" },
  "parabola-intersection": { shape: "parabola.coefficient", form: "number" },
  "right-triangle-hypotenuse": { shape: "function.value", form: "number" },
  "simplify": { shape: "poly.divide-monomial", form: "collected_polynomial" },
  "expand-and-simplify": { shape: "poly.divide-monomial", form: "collected_polynomial" },
  "sum-of-squares": { shape: "placement.algebra", form: "number" },
  "quotient-constant": { shape: "placement.algebra", form: "number" },
  "polynomial-remainder": { shape: "poly.remainder", form: "number" },
} satisfies Record<string, { shape: string; form: TestForm }>;

export type PromptStyle = keyof typeof styles;

export function readPromptStyle(value: unknown, shape: unknown, form: unknown): PromptStyle | undefined {
  return (Object.keys(styles) as PromptStyle[]).find(style =>
    style === value && styles[style].shape === shape && styles[style].form === form);
}

export function placementPrompt(style: PromptStyle, rows: readonly string[], projected: string | undefined): string | null {
  const expression = expressionOf(rows);
  switch (style) {
    case "simplify":
      return expression ? `Simplify.\n${expression}` : null;
    case "expand-and-simplify":
      return expression ? `Expand and simplify.\n${expression}` : null;
    case "sum-of-squares": {
      const match = /^Squares of roots: (x\^2-\d+x\+\d+=0)$/.exec(expression ?? "");
      return match ? `Find the sum of the squares of the roots of ${match[1]}.` : null;
    }
    case "quotient-constant": {
      const match = /^Quotient constant: \((.+)\)\/\((.+)\)$/.exec(expression ?? "");
      return match ? `Find the constant term of the quotient when ${match[1]} is divided by ${match[2]}.` : null;
    }
    case "polynomial-remainder": {
      const match = rows.length === 1 ? /^\(([^()]+)\)\/\(([^()]+)\)R□$/.exec(rows[0]) : null;
      return match ? `Find the remainder when ${match[1]} is divided by ${match[2]}.` : null;
    }
    case "larger-root-decimal":
      return projected?.endsWith("What is the larger solution?")
        ? projected.replace("What is the larger solution?", "Give the larger solution as a decimal.") : null;
    case "linear-inequality":
      return projected?.replace(/\+\((-?\d+)\)/g, (_, constant: string) =>
        constant.startsWith("-") ? constant : constant === "0" ? "" : "+" + constant) ?? null;
    case "line-through-points": {
      const match = /^x-intercept point, \((\d+),(\d+)\),\((\d+),(\d+)\)$/.exec(expression ?? "");
      return match ? `Find the x-intercept of the line through (${match[1]}, ${match[2]}) and (${match[3]}, ${match[4]}).` : null;
    }
    case "parabola-intersection": {
      const match = /^\((\d+),\d+\) on y=ax\^2, y=([23]?x\+\d+)\. a$/.exec(expression ?? "");
      return match ? `The parabola y=ax^2 meets the line y=${match[2]} at x=${match[1]}. Find a.` : null;
    }
    case "right-triangle-hypotenuse": {
      const match = /^Right legs (\d+), (\d+)\. Hypotenuse$/.exec(expression ?? "");
      return match ? `A right triangle has legs of length ${match[1]} and ${match[2]}. Find the length of its hypotenuse.` : null;
    }
  }
}
