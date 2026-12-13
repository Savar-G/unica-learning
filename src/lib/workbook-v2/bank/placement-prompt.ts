// Placement wording is chosen by the authored row and applied after the
// independent check of the printed shape. Workbook faces do not change.
import { expressionOf } from "../shapes/fraction-read";
import type { TestForm } from "./test-rows";

const styles = {
  "larger-root-decimal": { shape: "quadratic.factor", form: "number" },
  "linear-inequality": { shape: "inequality.linear", form: "number" },
  "line-through-points": { shape: "line.x-intercept", form: "solution_pair" },
  "line-through-points-varied-slopes": { shape: "line.x-intercept", form: "solution_pair" },
  "parabola-intersection": { shape: "parabola.coefficient", form: "number" },
  "right-triangle-hypotenuse": { shape: "function.value", form: "number" },
  "find-vertex": { shape: "parabola.vertex", form: "solution_pair" },
  "find-perfect-square-constant": { shape: "quadratic.square-term", form: "number" },
  "square-pyramid-distance": { shape: "geometry.solid-distance", form: "number" },
} satisfies Record<string, { shape: string; form: TestForm }>;

export type PromptStyle = keyof typeof styles;

export function readPromptStyle(value: unknown, shape: unknown, form: unknown): PromptStyle | undefined {
  return (Object.keys(styles) as PromptStyle[]).find(style =>
    style === value && styles[style].shape === shape && styles[style].form === form);
}

export function placementPrompt(style: PromptStyle, rows: readonly string[], projected: string | undefined): string | null {
  const expression = expressionOf(rows);
  switch (style) {
    case "find-vertex": {
      const match = /^Vertex of y=(.+)$/.exec(expression ?? "");
      if (!match) return null;
      const polynomial = match[1].replace(/[+-]/g, (sign, index: number) => index === 0 ? sign : ` ${sign} `);
      return `Find the vertex of y = ${polynomial}.`;
    }
    case "find-perfect-square-constant": {
      const match = /^Perfect square x\^2\+([1-9]\d*)x\+c, c$/.exec(expression ?? "");
      return match ? `Find c so that x^2 + ${match[1]}x + c is a perfect square.` : null;
    }
    case "square-pyramid-distance": {
      const slant = /^Right sq\. pyr\., s=(\d+) h=(\d+): slant ht$/.exec(expression ?? "");
      if (slant) return `A square pyramid has base side ${slant[1]} and height ${slant[2]}. Find the slant height.`;
      const height = /^Right sq\. pyr\., s=(\d+) slant ht=(\d+): h$/.exec(expression ?? "");
      return height ? `A square pyramid has base side ${height[1]} and slant height ${height[2]}. Find the height.` : null;
    }

    case "larger-root-decimal":
      return projected?.endsWith("What is the larger solution?")
        ? projected.replace("What is the larger solution?", "Give the larger solution as a decimal.") : null;
    case "linear-inequality":
      return projected?.replace(/\+\((-?\d+)\)/g, (_, constant: string) =>
        constant.startsWith("-") ? constant : constant === "0" ? "" : "+" + constant) ?? null;
    case "line-through-points":
    case "line-through-points-varied-slopes": {
      const match = /^x-intercept point, \((\d+),(\d+)\),\((\d+),(\d+)\)$/.exec(expression ?? "");
      if (!match) return null;
      const [x1, y1, x2, y2] = match.slice(1).map(Number);
      // Scaling both ordinates by the same nonzero factor keeps the checked x-intercept.
      // The selected runs vary the magnitude, while the tail parity varies the sign.
      const scale = style === "line-through-points-varied-slopes"
        ? (x2 - x1 === 2 ? 2 : 1) * (y2 % 2 === 0 ? -1 : 1)
        : 1;
      return `Find the x-intercept of the line through (${x1}, ${y1 * scale}) and (${x2}, ${y2 * scale}).`;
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
