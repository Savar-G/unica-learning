import { answerLine, type Answer, type AnswerPartKind, type FieldsFace } from "../contract";
import { readLevel9Root } from "../level-9-roots";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["table", "axis", "vertex-intercept", "extreme", "formula", "formula-all", "all", "factor-grid", "zero-grid"] as const;
type Mode = typeof modes[number];
type Question = { mode: Mode; shift: number; offset: number };
type Limits = { mode: Mode | "any"; shift: Range; offset: Range };
const bounds = { shift: { min: -3, max: 3 }, offset: { min: -4, max: 8 } };
const size = { min: 1, max: 3 };
const pair = (x: number, y: number) => `(${x}, ${y})`;
const signed = (n: number) => n > 0 ? "+" + n : n < 0 ? String(n) : "";
const lead = (a: number) => a === 1 ? "" : a === -1 ? "-" : String(a);
const linear = (n: number) => n === 1 ? "+x" : n === -1 ? "-x" : n === 0 ? "" : signed(n) + "x";
const shifted = (h: number) => h === 0 ? "x^2" : `(x${signed(-h)})^2`;
const squareForm = (a: number, h: number, k: number) => `y=${lead(a)}${shifted(h)}${signed(k)}`;
const expanded = (a: number, h: number, k: number) => `y=${lead(a)}x^2${linear(-2 * a * h)}${signed(a * h * h + k)}`;

const labels: Record<Mode, readonly string[]> = {
  table: ["y at -2", "y at 0", "y at 1"],
  axis: ["Vertex", "Axis"],
  "vertex-intercept": ["Vertex", "y-int."],
  extreme: ["Up?", "Value"],
  formula: ["Low x", "High x"],
  "formula-all": ["Low x", "High x", "y-int."],
  all: ["Vertex", "Low x", "High x", "y-int."],
  "factor-grid": ["Vertex", "Low x", "High x", "y-int."],
  "zero-grid": ["Vertex", "Low x", "High x", "y-int."],
};

const graphing = (mode: Mode) => mode === "table" || mode === "vertex-intercept" || mode.endsWith("-grid");

function parameters({ mode, shift, offset }: Question) {
  if (mode === "table") return { a: shift, h: 0, k: offset };
  if (mode === "axis") return { a: 1, h: 0, k: offset };
  if (mode === "extreme") return { a: shift < 0 ? -1 : 1, h: shift, k: offset };
  if (mode === "all") return { a: 2, h: shift, k: -2 * offset ** 2 };
  if (mode === "factor-grid" || mode === "zero-grid") return { a: 1, h: shift, k: -(offset ** 2) };
  return { a: 1, h: shift, k: mode === "vertex-intercept" ? offset : -offset };
}

function questionText(q: Question) {
  const { a, h, k } = parameters(q);
  const inVertexForm = squareForm(a, h, k);
  const inStandardForm = expanded(a, h, k);
  switch (q.mode) {
    case "table": return `Table ${inVertexForm}; y(-1)=${a + k}, y(2)=${4 * a + k}`;
    case "axis": return `Axis ${inVertexForm}`;
    case "vertex-intercept": return `Plot ${inVertexForm}`;
    case "extreme": return `For ${inVertexForm}`;
    case "formula": return `Zeros ${inStandardForm}`;
    case "formula-all": return `Roots ${inStandardForm}`;
    case "all": return `All ${inStandardForm}`;
    case "factor-grid": return `Factor ${inStandardForm}`;
    case "zero-grid": return `Plot from ${inStandardForm}`;
  }
}

function key(parts: readonly (readonly [AnswerPartKind, string])[]): Answer {
  return { parts: parts.map(([kind, value], i) => ({ name: `blank-${i + 1}`, kind, value })) };
}

function makeKey(mode: Mode, a: number, h: number, k: number): Answer {
  const at = (x: number) => a * (x - h) ** 2 + k;
  const vertex = ["ordered-coordinates", pair(h, k)] as const;
  const yIntercept = ["ordered-coordinates", pair(0, at(0))] as const;
  if (mode === "table") return key([-2, 0, 1].map(x => ["signed-number", String(at(x))]));
  if (mode === "axis") return key([vertex, ["line-equation", `x=${h}`]]);
  if (mode === "vertex-intercept") return key([vertex, yIntercept]);
  if (mode === "extreme") return key([["yes-no", a > 0 ? "yes" : "no"], ["signed-number", String(k)]]);
  if (mode === "formula" || mode === "formula-all") {
    const lo = readLevel9Root(`${h}-sqrt(${-k})`), hi = readLevel9Root(`${h}+sqrt(${-k})`);
    if (!lo || !hi) throw new Error("The formula did not give both exact x-intercepts.");
    const roots = [["finished-root", lo.value], ["finished-root", hi.value]] as const;
    return key(mode === "formula" ? roots : [...roots, yIntercept]);
  }
  const radius = Math.sqrt(-k / a);
  return key([vertex, ["ordered-coordinates", pair(h - radius, 0)], ["ordered-coordinates", pair(h + radius, 0)], yIntercept]);
}

const answer = (q: Question) => {
  const { a, h, k } = parameters(q);
  return makeKey(q.mode, a, h, k);
};

function face(q: Question): FieldsFace {
  return { kind: "fields", prompt: questionText(q), graphing: graphing(q.mode),
    rows: labels[q.mode].map((label, i) => ({ label, blank: `blank-${i + 1}` })) };
}

function valid({ mode, shift, offset }: Question) {
  if (!within(shift, bounds.shift) || !within(offset, bounds.offset)) return false;
  switch (mode) {
    case "table": return shift >= 1 && shift <= 2 && Math.abs(offset) <= 2;
    case "axis": return shift === 0 && Math.abs(offset) <= 4;
    case "vertex-intercept": return shift !== 0 && Math.abs(shift) <= 2 && Math.abs(offset) <= 3;
    case "extreme": return shift !== 0 && Math.abs(offset) <= 4;
    case "formula":
    case "formula-all": return offset >= 2 && offset <= 8 && offset !== 4 && (offset !== 8 || shift >= 0) && Math.abs(shift) <= 2;
    case "zero-grid": return shift !== 0 && offset === Math.abs(shift);
    case "all":
    case "factor-grid": return within(offset, size) && (mode === "factor-grid" || offset <= 2);
  }
}

function list({ mode, shift, offset }: Limits): Question[] {
  const questions: Question[] = [];
  for (const form of modes) {
    if (mode !== "any" && form !== mode) continue;
    for (let x = shift.min; x <= shift.max; x++) for (let k = offset.min; k <= offset.max; k++) {
      const q = { mode: form, shift: x, offset: k };
      if (valid(q)) questions.push(q);
    }
  }
  return questions;
}

const work: Record<Mode, string> = {
  table: "Substitute each x-value into the rule to find the matching y-value.",
  axis: "The square term is zero at x = 0. The vertical axis passes through the vertex.",
  "vertex-intercept": "Read the vertex from the rule. Set x = 0 to find the y-intercept.",
  extreme: "The leading sign gives the opening. The y-coordinate of the vertex gives the extreme.",
  formula: "Set y to zero. Use the quadratic formula and write the roots in increasing order.",
  "formula-all": "Use the quadratic formula for the x-intercepts. Set x to zero for the y-intercept.",
  all: "Set y to zero for the roots. The axis lies halfway between them. Set x to zero for the y-intercept.",
  "factor-grid": "Factor the quadratic to find both roots. The axis lies halfway between them.",
  "zero-grid": "Factor out x. Use the two roots to find the axis, then substitute into the rule.",
};

function readPrinted(text: string, rows: readonly string[]) {
  const prefixModes = [
    ["Table ", "table"], ["Axis ", "axis"], ["Plot from ", "zero-grid"], ["Plot ", "vertex-intercept"],
    ["For ", "extreme"], ["Zeros ", "formula"],
    ["Roots ", "formula-all"], ["All ", "all"],
    ["Factor ", "factor-grid"],
  ] as const;
  const matching = prefixModes.find(([prefix]) => text.startsWith(prefix));
  if (!matching) return null;
  const [prefix, mode] = matching;
  if (rows.length !== labels[mode].length || rows.some((row, i) => row !== labels[mode][i] + "□")) return null;
  const printed = text.slice(prefix.length).split("; ")[0];
  const expandedForm = mode === "formula" || mode === "formula-all" || mode === "all" || mode.endsWith("-grid");
  const pattern = expandedForm
    ? /^y=(2|-)?x\^2(?:([+-])([1-9]\d?)?x)?([+-][1-9]\d?)?$/
    : /^y=(2|-)?(?:\(x([+-][1-3])\)|x)\^2([+-][1-9]\d?)?$/;
  const parsed = pattern.exec(printed);
  if (!parsed) return null;
  const a = parsed[1] === "-" ? -1 : Number(parsed[1] ?? 1);
  let h: number, k: number;
  if (expandedForm) {
    const b = parsed[2] ? Number(parsed[2] + (parsed[3] ?? "1")) : 0, c = Number(parsed[4] ?? 0);
    h = -b / (2 * a) || 0;
    k = a * h * h + b * h + c;
  } else {
    h = -Number(parsed[2] ?? 0) || 0;
    k = Number(parsed[3] ?? 0);
  }
  const offset = mode === "formula" || mode === "formula-all" ? -k :
    mode === "all" || mode.endsWith("-grid") ? Math.sqrt(-k / a) : k;
  const q = { mode, shift: mode === "table" ? a : h, offset };
  if (!Number.isInteger(h) || !Number.isInteger(offset) || !valid(q) || (questionText(q) !== text && !(mode === "table" && text === `Table ${printed}`))) return null;
  return { question: q, answer: makeKey(mode, a, h, k) };
}

const width = (q: Question) => Math.max(...answer(q).parts.map(part => part.value.length));

export const parabolaDetails: Shape<Limits, Question> = {
  id: "parabola.details", version: 2, answerKind: "parabola-details",
  readLimits: raw => readLimitsThat(readLimitFields(raw, bounds, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => `${q.mode}/${width(q)}`, difficulty: q => modes.indexOf(q.mode) + Math.abs(q.shift) + Math.abs(q.offset),
    width: q => 100 * width(q) + questionText(q).length,
  }),
  face, answer,
  steps: q => [work[q.mode], answerLine(answer(q))].map(text => ({ text, marks: [] })),
  solveAgain: ([prompt, ...rows]) => prompt ? readPrinted(prompt, rows) : null,
};
