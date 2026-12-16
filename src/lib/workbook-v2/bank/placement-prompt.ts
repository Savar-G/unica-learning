// Placement wording is chosen by the authored row and applied after the
// independent check of the printed shape. Workbook faces do not change.
import { graphPrompt } from "../graph-spec";
import { expressionOf } from "../shapes/fraction-read";
import type { TestForm } from "./test-rows";

const styles = {
  "larger-root-decimal": { shape: "quadratic.factor", form: "number" },
  "linear-inequality": { shape: "inequality.linear", form: "number" },
  "line-through-points": { shape: "line.x-intercept", form: "solution_pair" },
  "line-through-points-varied-slopes": { shape: "line.x-intercept", form: "solution_pair" },
  "parabola-intersection": { shape: "parabola.coefficient", form: "number" },
  "right-triangle-hypotenuse": { shape: "function.value", form: "number" },
  "simplify": { shape: "poly.divide-monomial", form: "collected_polynomial" },
  "expand-and-simplify": { shape: "poly.divide-monomial", form: "collected_polynomial" },
  "factor-completely": { shape: "placement.factor-quartic", form: "complete_factorization" },
  "sum-of-squares": { shape: "placement.algebra", form: "number" },
  "quotient-constant": { shape: "placement.algebra", form: "number" },
  "polynomial-remainder": { shape: "poly.remainder", form: "number" },
  "find-vertex": { shape: "parabola.vertex", form: "solution_pair" },
  "read-vertex-form": { shape: "parabola.vertex-form-values", form: "solution_pair" },
  "find-meeting-point": { shape: "line.intersections", form: "solution_pair" },
  "solve-two-equations": { shape: "sys2.two-variable", form: "solution_pair" },
  "find-letter-value": { shape: "placement.algebra", form: "number" },
  "find-perfect-square-constant": { shape: "quadratic.square-term", form: "number" },
  "square-pyramid-distance": { shape: "geometry.solid-distance", form: "number" },
  "box-diagonal": { shape: "geometry.solid-distance", form: "number" },
  "line-y-intercept": { shape: "line.intercept", form: "number" },
  "least-or-greatest-value": { shape: "parabola.feature", form: "number" },
  "mean-inequality-question": { shape: "placement.algebra", form: "number" },
  "read-graph-number": { shape: ["graph.read-slope", "graph.read-y-intercept", "graph.read-x-intercept"], form: "number" },
  "read-graph-point": { shape: ["graph.read-meet", "graph.read-vertex", "graph.read-turning-point", "graph.read-line-parabola"], form: "solution_pair" },
} satisfies Record<string, { shape: string | readonly string[]; form: TestForm }>;

export type PromptStyle = keyof typeof styles;

/** Space the relations and the signs between two terms. A leading sign stays with its term. */
const spaced = (math: string) => math.replace(/[=>]/g, " $& ").replace(/(?<=[\w)])[+-]/g, " $& ");

export function readPromptStyle(value: unknown, shape: unknown, form: unknown): PromptStyle | undefined {
  return (Object.keys(styles) as PromptStyle[]).find(style =>
    style === value && [styles[style].shape].flat().some(id => id === shape) && styles[style].form === form);
}

export function placementPrompt(style: PromptStyle, rows: readonly string[], projected: string | undefined): string | null {
  const expression = expressionOf(rows);
  switch (style) {
    // The printed blank is a workbook answer slot. The test has its own answer field and the report has none.
    case "read-graph-number":
    case "read-graph-point": {
      const [row, ...rest] = rows;
      return row && rest.length === 0 && graphPrompt(row) ? row.replace(/□$/, "") : null;
    }

    case "mean-inequality-question": {
      const minimum = /^Least value of x\+(\d+)\/x for x>0$/.exec(expression ?? "");
      if (minimum) return `Find the least value of x + ${minimum[1]}/x for x > 0.`;
      const equality = /^Where is x\+(\d+)\/x least for x>0\? x$/.exec(expression ?? "");
      return equality ? `Find the value of x > 0 at which x + ${equality[1]}/x is least.` : null;
    }

    case "simplify":
      return expression ? `Simplify.\n${expression}` : null;
    case "factor-completely":
      return expression ? `Factor completely.\n${expression}` : null;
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
    case "find-vertex": {
      const match = /^Vertex of y=(.+)$/.exec(expression ?? "");
      return match ? `Find the vertex of y = ${spaced(match[1])}.` : null;
    }
    // On a phone a long equation broke in the middle, so each of these starts its own line.
    case "read-vertex-form": {
      const match = /^(Vertex|y-intercept) of y=(.+)$/.exec(expression ?? "");
      return match ? `Find the ${match[1].toLowerCase()}.\ny = ${spaced(match[2])}` : null;
    }
    case "find-meeting-point": {
      const match = /^(y=[^,;]+), (y=[^,;]+); meet at$/.exec(expression ?? "");
      return match ? `Where do the lines meet?\n${spaced(match[1])}\n${spaced(match[2])}` : null;
    }
    case "solve-two-equations": {
      const match = rows.length === 1 ? /^([^;:]+); ([^;:]+):□$/.exec(rows[0]) : null;
      return match ? `Solve for x and y.\n${spaced(match[1])}\n${spaced(match[2])}` : null;
    }
    case "find-letter-value": {
      const factor = /^x-ay divides (.+)\. Find a>0$/.exec(expression ?? "");
      if (factor) return `x − ay is a factor of\n${spaced(factor[1])},\nand a > 0. Find a.`;
      // The equation is an identity. Without "for all x", any b would do at a root of both sides.
      const match = /^([^.=]+)=([^.=]+?)(?: for all x)?\. Find b$/.exec(expression ?? "");
      return match ? `${spaced(match[1])}\n= ${spaced(match[2])}\nfor all x. Find b.` : null;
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
    case "box-diagonal": {
      const face = /^Cuboid face (\d+) by (\d+); diagonal$/.exec(expression ?? "");
      if (face) return `One rectangular face\nof a box is ${face[1]} by ${face[2]}.\nHow long is the diagonal of that face?`;
      const space = /^Cuboid (\d+) by (\d+) by (\d+); diagonal$/.exec(expression ?? "");
      return space ? `A rectangular box is\n${space[1]} by ${space[2]} by ${space[3]}.\nHow long is the longest diagonal through the box?` : null;
    }
    case "line-y-intercept": {
      const match = /^Slope (-?\d+) at \((-?\d+),(-?\d+)\); b$/.exec(expression ?? "");
      return match ? `A line with slope ${match[1]}\npasses through (${match[2]}, ${match[3]}).\nWhat is its y-intercept?` : null;
    }
    case "least-or-greatest-value": {
      const match = /^(Min|Max) of y=(.+)$/.exec(expression ?? "");
      return match ? `What is the ${match[1] === "Min" ? "least" : "greatest"} value of y?\ny = ${spaced(match[2])}` : null;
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
      return match ? `The parabola y = ax^2\nand the line y = ${spaced(match[2])}\nmeet at x = ${match[1]}. Find a.` : null;
    }
    case "right-triangle-hypotenuse": {
      const match = /^Right legs (\d+), (\d+)\. Hypotenuse$/.exec(expression ?? "");
      return match ? `A right triangle has legs of length ${match[1]} and ${match[2]}. Find the length of its hypotenuse.` : null;
    }
  }
}
