import { answerLine, notationToken, tokenText, wordToken, type Answer, type FieldsFace, type Notation } from "../contract";
import { readLevel9Line } from "../level-9-linear";
import { fraction, simplestText } from "./fraction";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["table", "table-half", "read", "draw", "draw-half", "points", "through-point"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; rise: Range; intercept: Range };
type Question = { mode: Mode; rise: number; intercept: number };

const bounds = { rise: { min: -3, max: 3 }, intercept: { min: -3, max: 3 } };
const labels: Record<Mode, readonly string[]> = {
  table: ["y when x = -2", "y when x = 2"], "table-half": ["y when x = -2", "y when x = 2"],
  read: ["Slope", "y-intercept"], draw: ["Slope", "y-intercept"], "draw-half": ["Slope", "y-intercept"],
  points: ["y-intercept", "Point at x = 2"], "through-point": ["y-intercept", "Point at x = 2"],
};
const prefix: Record<Mode, string> = {
  table: "Plot", "table-half": "Plot",
  read: "Read", draw: "Draw", "draw-half": "Draw",
  points: "Plot", "through-point": "Through",
};
const runOf = (mode: Mode) => mode === "table-half" || mode === "draw-half" ? 2 : 1;
const pair = (x: number, y: number) => `(${x}, ${y})`;
const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const variable = (name: string): Notation => ({ kind: "var", name });
const sign = (token: "+" | "−" | "="): Notation => ({ kind: "sign", sign: token });
const frac = (top: number, bottom: number): Notation => bottom === 1 ? number(top) :
  { kind: "frac", form: "stacked", num: number(top), den: number(bottom) };
const asWord = (n: number, run: number) => (n < 0 ? "-" : "") + simplestText(fraction(Math.abs(n), run));

function valid({ mode, rise, intercept }: Question) {
  const run = runOf(mode);
  return rise !== 0 && (run === 1 ? Math.abs(rise) <= 2 : rise % 2 !== 0) &&
    Math.abs(intercept) + 2 * Math.abs(rise) / run <= 6 && (mode !== "draw-half" || intercept < 0);
}

function equation({ mode, rise, intercept }: Question): Notation {
  const r = runOf(mode);
  return { kind: "row", items: [
    variable("y"), sign("="), ...(rise < 0 ? [sign("−")] : []),
    ...(Math.abs(rise) === r ? [] : [frac(Math.abs(rise), r)]), variable("x"),
    ...(intercept === 0 ? [] : [sign(intercept < 0 ? "−" : "+"), number(Math.abs(intercept))]),
  ] };
}

function packet(q: Question): FieldsFace {
  const yy = q.intercept - 2 * q.rise;
  const mathPrompt = q.mode === "through-point" ? [
    wordToken(prefix[q.mode]), wordToken(pair(-2, yy)), wordToken("with"), wordToken("slope"),
    notationToken(q.rise < 0 ? { kind: "row", items: [sign("−"), number(-q.rise)] } : number(q.rise)),
  ] : [wordToken(prefix[q.mode]), notationToken(equation(q))];
  return {
    kind: "fields", prompt: mathPrompt.map(tokenText).join(" "), mathPrompt,
    graphing: q.mode !== "read",
    rows: labels[q.mode].map((label, i) => ({ label, blank: `blank-${i + 1}` })),
  };
}

function answer(q: Question): Answer {
  const { mode, rise, intercept } = q;
  const half = 2 * rise / runOf(mode);
  const values = mode === "points" || mode === "through-point" ? [pair(0, intercept), pair(2, intercept + half)] :
    mode === "table" || mode === "table-half" ? [String(intercept - half), String(intercept + half)] :
    [asWord(rise, runOf(mode)), String(intercept)];
  const kind = mode === "points" || mode === "through-point" ? "ordered-coordinates" : "fraction";
  return { parts: values.map((value, i) => ({ name: `blank-${i + 1}`, kind, value })) };
}

function list({ mode, rise, intercept }: Limits): Question[] {
  const questions: Question[] = [];
  for (const form of modes) {
    if (mode !== "any" && mode !== form) continue;
    for (let m = rise.min; m <= rise.max; m++) for (let b = intercept.min; b <= intercept.max; b++) {
      const q = { mode: form, rise: m, intercept: b };
      if (valid(q)) questions.push(q);
    }
  }
  return questions;
}

function printedParameters(prompt: string, rows: readonly string[]) {
  const through = /^Through \(-2, (-?\d)\) with slope (−?\s*[12])$/.exec(prompt);
  if (through) {
    const rise = Number(through[2].replace("−", "-").replaceAll(" ", ""));
    return { mode: "through-point" as const, rise, intercept: Number(through[1]) + 2 * rise };
  }
  const recipe = /^(Plot|Read|Draw) (y\s*=.+)$/.exec(prompt);
  if (!recipe) return null;
  const line = readLevel9Line(recipe[2])?.value;
  if (!line) return null;
  const match = /^y=(-?(?:[1-3]\/2|[12])?)x([+-]\d)?$/.exec(line);
  if (!match) return null;
  const m = match[1].split("/");
  const rise = Number(m[0] === "" ? 1 : m[0] === "-" ? -1 : m[0]);
  const half = m[1] !== undefined;
  const mode = recipe[1] === "Read" ? "read" : recipe[1] === "Draw" ? (half ? "draw-half" : "draw") :
    rows[1] === "Point at x = 2□" ? "points" : half ? "table-half" : "table";
  return { mode, rise, intercept: Number(match[2] ?? 0) } satisfies Question;
}

const answerWidth = (q: Question) => Math.max(...answer(q).parts.map(part => part.value.length));

function drawnLine(id: string, coordinateParts: boolean): Shape<Limits, Question> {
  const readModes = modes.filter(mode => (mode === "points" || mode === "through-point") === coordinateParts);
  const available = (limits: Limits) => list(limits).filter(q => readModes.includes(q.mode));
  return {
    id, version: 1, answerKind: coordinateParts ? "ordered-coordinates" : "fraction",
    readLimits: raw => readLimitsThat(readLimitFields(raw, bounds, { mode: [...readModes, "any"] }), limits => available(limits).length),
    ...smallSpace({
      list: available, item: question => ({ question, answer: answer(question) }),
      form: q => `${q.mode}/${answerWidth(q)}`, difficulty: q => Math.abs(q.rise) + Math.abs(q.intercept),
      width: q => 100 * answerWidth(q) + packet(q).prompt.length,
    }),
    face: packet,
    answer,
    steps(q) {
      const text = q.mode === "read" || q.mode === "draw" || q.mode === "draw-half" ?
        "The coefficient of x is the slope. At x = 0, the y-value is the intercept." :
        "Substitute the given x-values into the line rule.";
      return [text, answerLine(answer(q))].map(text => ({ text, marks: [] }));
    },
    solveAgain([prompt, ...rows]) {
      if (!prompt) return null;
      const parsed = printedParameters(prompt, rows);
      if (!parsed || !readModes.includes(parsed.mode) || !valid(parsed) || packet(parsed).prompt !== prompt ||
          rows.length !== 2 || rows.some((row, i) => row !== labels[parsed.mode][i] + "□")) return null;
      return { question: parsed, answer: answer(parsed) };
    },
  };
}

export const lineRuleValues = drawnLine("line.rule-values", false);
export const linePlotPoints = drawnLine("line.plot-points", true);
