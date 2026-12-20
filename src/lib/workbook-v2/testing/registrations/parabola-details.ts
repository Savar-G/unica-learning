import type { Answer, AnswerPartKind } from "../../contract";
import { SIDE_GRAPH_FIELDS_TEMPLATE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const modes = ["table", "axis", "vertex-intercept", "extreme", "formula", "formula-all", "all", "factor-grid", "zero-grid"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", shift: range(-3, 3), offset: range(-4, 8) };
const seq = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const signed = (n: number, variable = "") => n === 0 ? "" : (n > 0 ? "+" : "-") +
  (variable && Math.abs(n) === 1 ? "" : Math.abs(n)) + variable;
const pair = (x: number, y: number) => `(${x}, ${y})`;
const coordinate = (x: number, y: number): [AnswerPartKind, string] => ["ordered-coordinates", pair(x, y)];

function entry(mode: Mode, shift: number, offset: number) {
  let a = 1, h = shift, k = offset;
  if (mode === "table") {
    a = shift;
    h = 0;
  }
  if (mode === "extreme" && shift < 0) a = -1;
  if (mode === "formula" || mode === "formula-all") k = -offset;
  if (mode === "all") { a = 2; k = -2 * offset * offset; }
  if (mode.endsWith("-grid")) k = -offset * offset;
  const lead = a === 1 ? "" : a === -1 ? "-" : "2";
  const b = -2 * a * h, c = a * h ** 2 + k;
  const vertexRule = "y=" + lead + (h === 0 ? "x^2" : "(x" + signed(-h) + ")^2") + signed(k);
  const expansion = "y=" + lead + "x^2" + signed(b, "x") + signed(c);
  const vertex = coordinate(h, k), yIntercept = coordinate(0, c);
  let shown: Rows, response: [AnswerPartKind, string][], work: string;
  switch (mode) {
    case "table":
      shown = [`Table ${vertexRule}; y(-1)=${a - b + c}, y(2)=${4 * a + 2 * b + c}`, "y at -2□", "y at 0□", "y at 1□"];
      response = [-2, 0, 1].map(x => ["signed-number", String(a * x * x + b * x + c)]);
      work = "Substitute each x-value into the rule to find the matching y-value.";
      break;
    case "axis":
      shown = ["Axis " + vertexRule, "Vertex□", "Axis□"];
      response = [vertex, ["line-equation", "x=0"]];
      work = "The square term is zero at x = 0. The vertical axis passes through the vertex.";
      break;
    case "vertex-intercept":
      shown = ["Plot " + vertexRule, "Vertex□", "y-int.□"];
      response = [vertex, yIntercept];
      work = "Read the vertex from the rule. Set x = 0 to find the y-intercept.";
      break;
    case "extreme":
      shown = ["For " + vertexRule, "Up?□", "Value□"];
      response = [["yes-no", a > 0 ? "yes" : "no"], ["signed-number", String(k)]];
      work = "The leading sign gives the opening. The y-coordinate of the vertex gives the extreme.";
      break;
    case "formula":
    case "formula-all": {
      const includeY = mode === "formula-all";
      const root = offset === 8 ? "2sqrt(2)" : `sqrt(${offset})`;
      shown = [(includeY ? "Roots " : "Zeros ") + expansion,
        "Low x□", "High x□", ...(includeY ? ["y-int.□"] : [])];
      response = [["finished-root", `${h || ""}-${root}`], ["finished-root", h ? `${h}+${root}` : root]];
      if (includeY) response.push(yIntercept);
      work = includeY ? "Use the quadratic formula for the x-intercepts. Set x to zero for the y-intercept." :
        "Set y to zero. Use the quadratic formula and write the roots in increasing order.";
      break;
    }
    default: {
      const prefix = mode === "all" ? "All " : mode === "factor-grid" ? "Factor " : "Plot from ";
      shown = [prefix + expansion, "Vertex□", "Low x□", "High x□", "y-int.□"];
      response = [vertex, coordinate(h - offset, 0), coordinate(h + offset, 0), yIntercept];
      work = mode === "all" ? "Set y to zero for the roots. The axis lies halfway between them. Set x to zero for the y-intercept." :
        mode === "factor-grid" ? "Factor the quadratic to find both roots. The axis lies halfway between them." :
          "Factor out x. Use the two roots to find the axis, then substitute into the rule.";
    }
  }
  const answer: Answer = { parts: response.map(([kind, value], i) => ({ kind, value, name: `blank-${i + 1}` })) };
  return { shown, answer, features: { mode, shift, offset },
    widths: { width: 100 * Math.max(...answer.parts.map(part => part.value.length)) + shown[0].length },
    steps: [said(work), said(response.map(([, value]) => value).join(", "))] };
}
const entries = modes.flatMap(mode => seq(-3, 3).flatMap(shift => seq(-4, 8).flatMap(offset => {
  const correct = mode === "table" ? [1, 2].includes(shift) && Math.abs(offset) <= 2 :
    mode === "axis" ? shift === 0 && Math.abs(offset) <= 4 :
    mode === "vertex-intercept" ? [1, 2].includes(Math.abs(shift)) && Math.abs(offset) <= 3 :
    mode === "extreme" ? shift !== 0 && Math.abs(offset) <= 4 :
    mode === "formula" || mode === "formula-all" ? Math.abs(shift) <= 2 && [2, 3, 5, 6, 7, 8].includes(offset) && (offset !== 8 || shift >= 0) :
    mode === "zero-grid" ? shift !== 0 && offset === Math.abs(shift) :
    offset >= 1 && offset <= (mode === "all" ? 2 : 3);
  return correct ? [entry(mode, shift, offset)] : [];
})));
const example = entry("factor-grid", 1, 2);
export const parabolaDetailsFacts: ShapeRegistration = {
  id: "parabola.details", working: "line-worksheet",
  templates: new Map([[SIDE_GRAPH_FIELDS_TEMPLATE, TEMPLATES.get(SIDE_GRAPH_FIELDS_TEMPLATE)!]]),
  limits: { mode: choiceLimit(modes, "any"), shift: rangeLimit(-3, 3), offset: rangeLimit(-4, 8) },
  space: entries.map(e => e.shown),
  read: rows => entries.find(e => e.shown.length === rows.length && e.shown.every((text, i) => text === rows[i])) ?? null,
  cases: [{ name: "table, vertex, opening, axis and intercepts", limits }],
  smallSpaces: [{ name: "two factored intercept examples", limits: { mode: "factor-grid", shift: range(1), offset: range(1, 2) },
    questions: [entry("factor-grid", 1, 1).shown, example.shown] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "factor-grid" }, inside: example.shown, outside: entry("all", 1, 2).shown },
    { limit: "shift", limits: { ...limits, shift: range(1) }, inside: example.shown, outside: entry("factor-grid", 0, 2).shown },
    { limit: "offset", limits: { ...limits, offset: range(2) }, inside: example.shown, outside: entry("factor-grid", 1, 1).shown },
  ],
  harder: [{ name: "larger root separation", easier: entry("factor-grid", 1, 1).shown, harder: example.shown }],
  examples: [{ name: "two distinct x intercepts and one y-intercept", rows: example.shown, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "omitted vertex region", rows: [example.shown[0], ...example.shown.slice(2)] }],
  refusedLimits: [{ name: "formula needs an irrational root", raw: { mode: "formula", shift: range(0), offset: range(4) }, problem: "no question meets these limits" }],
};
