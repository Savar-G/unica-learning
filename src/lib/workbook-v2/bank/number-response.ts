// Placement can ask for one number from a checked workbook question. Each response
// has a fixed prompt and accepts only the shapes whose printed keys it understands.
import type { Answer } from "../contract";
import { largerQuadraticSurdRoot } from "../quadratic-surd-answer";
import { expressionOf, valueOf } from "../shapes/fraction-read";

const RESPONSE_SHAPES = {
  "integer-radical": ["root.combine", "geometry.triangle-distance"],
  "rationalized-denominator": ["root.rationalize"],
  "rationalized-coefficient": ["root.rationalize"],
  "rationalized-square-factor-coefficient": ["root.rationalize"],
  "larger-root": ["quadratic.factor", "quadratic.formula"],
  "rounded-larger-root": ["quadratic.formula-monic-surds", "quadratic.complete-square-surds"],
  "greatest-integer": ["inequality.linear"],
  "least-integer": ["inequality.linear"],
  "real-part": ["complex.product"],
  "imaginary-coefficient": ["complex.product"],
  "count-integers": ["inequality.intersection"],
} satisfies Record<string, readonly string[]>;

export type NumberResponse = keyof typeof RESPONSE_SHAPES;

export function readNumberResponse(value: unknown, shape: unknown): NumberResponse | undefined {
  return (Object.keys(RESPONSE_SHAPES) as NumberResponse[]).find(response =>
    response === value && RESPONSE_SHAPES[response].some(id => id === shape));
}

// The workbook shapes give canonical inequalities with integer endpoints.
function extremeInteger(value: string, greatest: boolean): number | null {
  const bound = /^x([<>])(=?)(-?\d+)$/.exec(value);
  if (!bound || (bound[1] === "<") !== greatest) return null;
  return Number(bound[3]) + (bound[2] === "=" ? 0 : greatest ? -1 : 1);
}

function countIntegers(value: string): number | null {
  const range = /^(-?\d+)(<=?)x(<=?)(-?\d+)$/.exec(value);
  if (!range) return null;
  const first = Number(range[1]) + Number(range[2] === "<");
  const last = Number(range[4]) - Number(range[3] === "<");
  return Math.max(0, last - first + 1);
}

const inequalityText = (expression: string) =>
  expression.replace(/, x$/, "").replaceAll("<=", "≤").replaceAll(">=", "≥");

export function numberResponse(response: NumberResponse, rows: readonly string[], { parts }: Answer): { prompt: string; value: string } | null {
  const expression = expressionOf(rows);
  if (expression === null || parts.length !== 1) return null;
  const [{ value, kind }] = parts;
  switch (response) {
    case "integer-radical":
      return kind === "simplest-radical" && /^-?\d+$/.test(value)
        ? { prompt: `${expression.replace(/^Dist\. /, "Distance from ")} = □`, value }
        : null;
    case "rationalized-denominator": {
      const denominator = /^(?:[1-9]\d*)?sqrt\([1-9]\d*\)\/([2-9]|[1-9]\d+)$/.exec(value)?.[1];
      return kind === "simplest-radical" && denominator
        ? { prompt: `Rewrite ${expression} in simplest form with no square root in the denominator. What is the denominator?`, value: denominator }
        : null;
    }
    case "rationalized-coefficient":
    case "rationalized-square-factor-coefficient": {
      const radical = kind === "simplest-radical" ? /^([1-9]\d*)?sqrt\(([1-9]\d*)\)$/.exec(value) : null;
      if (!radical) return null;
      let fraction = expression;
      if (response === "rationalized-square-factor-coefficient") {
        const printed = /^([1-9]\d*)\/sqrt\(([2357])\)$/.exec(expression);
        if (!printed || printed[2] !== radical[2]) return null;
        // Scale the numerator and denominator by the same positive integer.
        const base = Number(printed[2]);
        const scale = base <= 3 ? 2 : 3;
        fraction = `${Number(printed[1]) * scale}/sqrt(${base * scale ** 2})`;
      }
      return {
        prompt: `Rationalize and simplify ${fraction}. Write it as k sqrt(${radical[2]}). What is k?`,
        value: radical[1] ?? "1",
      };
    }
    case "larger-root": {
      const roots = value.split(", ").map(root => valueOf(root));
      const [a, b] = roots;
      if (kind !== "quadratic-solutions" || roots.length !== 2 || !a || !b || a.top * b.bottom >= b.top * a.bottom) return null;
      return { prompt: `${expression.replace(/, x$/, "")}\nWhat is the larger solution?`, value: String(Number(b.top) / Number(b.bottom)) };
    }
    case "rounded-larger-root": {
      const root = kind === "quadratic-solutions" ? largerQuadraticSurdRoot(value) : null;
      return root === null ? null : {
        prompt: `${expression.replace(/, x$/, "")}\nWhat is the larger solution? Round to the nearest hundredth.`,
        value: root.toFixed(2),
      };
    }
    case "greatest-integer":
    case "least-integer": {
      const greatest = response === "greatest-integer";
      const integer = kind === "linear-inequality" ? extremeInteger(value, greatest) : null;
      if (integer === null) return null;
      return { prompt: `What is the ${greatest ? "greatest" : "least"} integer that satisfies ${inequalityText(expression)}?`, value: String(integer) };
    }
    case "real-part":
    case "imaginary-coefficient": {
      const complex = kind === "complex-number" ? /^(-?\d+)([+-]\d+)i$/.exec(value) : null;
      if (!complex) return null;
      const real = response === "real-part";
      const target = real ? "real part" : "coefficient of i";
      return { prompt: `${expression}\nWhat is the ${target}?`, value: String(Number(complex[real ? 1 : 2])) };
    }
    case "count-integers": {
      const count = kind === "linear-inequality" ? countIntegers(value) : null;
      return count === null ? null : { prompt: `How many integers satisfy ${inequalityText(expression)}?`, value: String(count) };
    }
  }
}
