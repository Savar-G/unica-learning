import { withTimeLimit, type AiClient } from "@/lib/ai-client";
import { WorkbookAiUnavailable } from "@/lib/workbook-ai-unavailable";
import { valueText, type Figure, type QuestionPackage } from "@/lib/question-package";
import { isCodeWorded } from "@/lib/workbook-printed-wording";

export interface PrintedBox {
  id: string;
  asks: string;
  numberOnly?: true;
}

export interface PrintedQuestion {
  id: string;
  text: string;
  picture: string | null;
  shown: string | null;
  boxes: PrintedBox[];
}

export interface KeyedBox {
  question: string;
  box: string;
  right: string[];
  choice: boolean;
}

export interface SolveRequest {
  questions: PrintedQuestion[];
  key: KeyedBox[];
}

export interface Solver {
  readonly model: string;
  solve(request: SolveRequest, signal: AbortSignal): Promise<unknown>;
}

export type SolveVerdict = { status: "agreed" } | { status: "disagreed"; reason: string } | { status: "failed"; reason: string };

export interface SolveLog {
  id: string;
  model: string;
  questions: PrintedQuestion[];
  answers: unknown;
  key: KeyedBox[];
  verdict: SolveVerdict;
  ms: number;
}

const list = (xs: (string | number)[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export function pictureWords(f: Figure | null | undefined): string | null {
  if (!f) return null;
  switch (f.kind) {
    case "dots": {
      const total = f.groups.reduce((a, b) => a + b, 0);
      if (f.takenAway > 0) return `${total} dots; the last ${f.takenAway} are crossed out.`;
      return f.groups.length === 1 ? `${total} dots.` : `Dots in ${f.groups.length} groups: ${list(f.groups)}.`;
    }
    case "ten-frame": {
      const total = f.counters.reduce((a, b) => a + b, 0);
      const frames = total > 10 ? "Two ten-frames" : "A ten-frame";
      return f.counters.length === 1 ? `${frames} with ${total} counters.` : `${frames} with counters in ${f.counters.length} colours: ${list(f.counters)}.`;
    }
    case "number-line":
      return `A number line from ${f.from} to ${f.to}, a tick every ${f.step}.`;
    case "base-ten":
      return `Base-ten blocks: ${f.hundreds} hundreds flats, ${f.tens} tens rods and ${f.ones} ones cubes.`;
    case "array":
      return `An array of squares: ${f.rows} rows and ${f.columns} columns.`;
    case "pattern":
      return `A row of shapes: ${Array.from({ length: f.length }, (_, i) => (i === f.blank ? "[empty]" : f.core[i % f.core.length])).join(", ")}.`;
  }
}

function shownWords(p: QuestionPackage): string | null {
  const parts: string[] = [];
  for (const c of p.item?.checks ?? []) {
    if (c.kind === "sequence") parts.push(`The card prints: ${c.terms.map((t) => ("region" in t ? `[box ${t.region}]` : valueText(t))).join(", ")}.`);
    if (c.kind === "order") parts.push(`The card prints the numbers ${c.numbers.map(valueText).join(", ")}, then the boxes ${c.regions.join(", ")} in a row, in that order.`);
  }
  const error = p.item?.error;
  if (error) parts.push(`Sam's work above it ends with the answer ${valueText(error.answer)}.`);
  return parts.length ? parts.join(" ") : null;
}

export function printedQuestion(p: QuestionPackage): { question: PrintedQuestion; key: KeyedBox[] } | null {
  const regions = p.item?.regions ?? [];
  const boxes: PrintedBox[] = [];
  const key: KeyedBox[] = [];
  const operationBoxes = new Set((p.item?.checks ?? []).flatMap((c) => (c.kind === "operation" ? [c.region] : [])));
  for (const r of regions) {
    if (r.kind === "box" && r.answer) {
      boxes.push({ id: r.id, asks: r.label ? `a box labelled "${r.label}"` : "a box for the answer", ...(r.answer.type === "number" ? { numberOnly: true as const } : {}) });
      const accepted = operationBoxes.has(r.id) ? p.answer?.accepted ?? [] : [];
      key.push({ question: "question", box: r.id, right: [r.answer, ...accepted].map(valueText), choice: false });
    }
    if (r.kind === "choice" && r.answer) {
      boxes.push({ id: r.id, asks: `${r.mark} one of: ${r.choices.join(" | ")}${r.label ? ` (${r.label})` : ""}` });
      key.push({ question: "question", box: r.id, right: [r.answer], choice: true });
    }
  }
  if (boxes.length === 0) return null;
  return { question: { id: "question", text: p.text, picture: pictureWords(p.item?.figure), shown: shownWords(p), boxes }, key };
}

export function toSolve(p: QuestionPackage): SolveRequest {
  if (p.textSource !== "human" && (isCodeWorded(p) || (p.item?.checks ?? []).some((c) => c.kind === "relation"))) return { questions: [], key: [] };
  const main = printedQuestion(p);
  const questions = main ? [main.question] : [];
  const key = main ? [...main.key] : [];
  const e = p.easierExample;
  if (e) {
    questions.push({ id: "easier", text: e.text, picture: null, shown: null, boxes: [{ id: "answer", asks: "a box for the answer", ...(e.answer.type === "number" ? { numberOnly: true as const } : {}) }] });
    key.push({ question: "easier", box: "answer", right: [valueText(e.answer)], choice: false });
  }
  return { questions, key };
}

const even = (s: string) => s.replace(/[−–]/g, "-").replace(/\s+/g, " ").trim().replace(/(?<![ap]\.m)\.$/i, "");

const grouped = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const FORMS: ((k: string) => string[])[] = [
  (k) => {
    const f = /^(-?)(\d+)\/(\d+)$/.exec(k);
    if (f && BigInt(f[3]) > BigInt(0) && BigInt(f[2]) > BigInt(f[3])) {
      const [n, d] = [BigInt(f[2]), BigInt(f[3])];
      return n % d === BigInt(0) ? [] : [`${f[1]}${n / d} ${n % d}/${d}`];
    }
    const m = /^(-?)(\d+) (\d+)\/(\d+)$/.exec(k);
    if (m && BigInt(m[4]) > BigInt(0)) return [`${m[1]}${BigInt(m[2]) * BigInt(m[4]) + BigInt(m[3])}/${m[4]}`];
    return [];
  },
  (k) => (/(?<![\d.])\d{4,}/.test(k) ? [k.replace(/(?<![\d.])\d{4,}/g, grouped)] : []),
  (k) => (/^-?\d+ R \d+$/.test(k) ? [k.replace(/ R /, "R"), k.replace(/ R /, " r "), k.replace(/ R /, "r")] : []),
  (k) => (/\d [A-Za-zµ]/.test(k) && !/ R \d/.test(k) && !/[ap]\.m\.$/.test(k) ? [k.replace(/(\d) (?=[A-Za-zµ])/g, "$1")] : []),
  (k) => {
    const t = /^(\d{1,2}:\d{2}) ([ap])\.m\.$/.exec(k);
    if (!t) return [];
    const [time, h] = [t[1], t[2]];
    return [`${time} ${h}m`, `${time} ${h.toUpperCase()}M`, `${time} ${h.toUpperCase()}.M.`, `${time}${h}m`, `${time}${h.toUpperCase()}M`];
  },
];

export function keyForms(key: string): Set<string> {
  let forms = [even(key)];
  for (const rule of FORMS) forms = [...forms, ...forms.flatMap((f) => rule(f).map(even))];
  return new Set(forms);
}

export function sameAnswer(given: string, right: string[], choice: boolean): boolean {
  const g = even(given);
  if (choice) return right.some((r) => even(r) === g);
  return right.some((r) => keyForms(r).has(g));
}

export function solveSchema(request?: Pick<SolveRequest, "questions">) {
  const ids = request?.questions.map((q) => q.id) ?? [];
  const boxes = [...new Set(request?.questions.flatMap((q) => q.boxes.map((b) => b.id)) ?? [])];
  return {
    type: "object", additionalProperties: false, required: ["answers", "problem"],
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["question", "box", "answer"],
          properties: { question: ids.length ? { enum: ids } : { type: "string" }, box: boxes.length ? { enum: boxes } : { type: "string" }, answer: { type: "string" } },
        },
      },
      problem: { anyOf: [{ type: "string" }, { type: "null" }] },
    },
  };
}

export const SOLVE_SCHEMA = solveSchema();

const SYSTEM = [
  "You check printed math questions from a workbook for a child aged 6 to 12. Each question is given as the child sees it: its text, the picture in words, what the card prints beside the text, and its answer boxes and choices.",
  "Name each question by its id (\"question\" or \"easier\") and each box by its id, exactly as given; never by its text. Answer every box and choice of every question, as a careful child who reads the question exactly as printed would. Write a box's answer exactly in one of these forms: a count or a plain number as the number only, in digits, with no word after it and no extra zeros (12, not 12 shells; 1250 or 1,250; 0.5; -3), a fraction as 3/4 or 1 1/2, a remainder as 9 R 2, money as $4.75 or 75¢, an amount with its unit symbol as the question writes it (2.5 km, 1 h 30 min), a time as 3:30 p.m. or 15:30, a word in lower case (even, yes). Never convert a unit. For a choice, give one of its options exactly as printed.",
  "A box marked numberOnly takes the number only, without a unit, including when its question describes a measurement. This answer format takes priority over the unit rules. For other measurement boxes, include the requested unit even when the question names it in words. Write square metres as m², square centimetres as cm², cubic metres as m³ and cubic centimetres as cm³. Keep the unit's scale. Write dollar amounts with $ and two decimal places, including whole dollars such as $12.00.",
  "Use only what is printed. Do not guess what the writer meant. If a question cannot be answered as printed (it is unclear, it leaves out a number, or its boxes do not take what it asks), say which and why in problem; else problem is null.",
].join("\n");

export function aiSolver(ai: AiClient): Solver {
  return {
    model: ai.model,
    solve: (request, signal) => ai.json({
      name: "solve_check",
      system: SYSTEM,
      content: [{ type: "text", text: JSON.stringify({ questions: request.questions }) }],
      schema: solveSchema(request),
      effort: "low",
      maxTokens: 4000,
    }, signal),
  };
}

export function keySolver(): Solver {
  return {
    model: "fake",
    solve: async (request) => ({ answers: request.key.map((k) => ({ question: k.question, box: k.box, answer: k.right[0] })), problem: null }),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function questionOf(named: unknown, request: SolveRequest): string | null {
  if (typeof named !== "string") return null;
  if (request.questions.some((q) => q.id === named)) return named;
  const byText = request.questions.filter((q) => q.text.trim() === named.trim());
  return byText.length === 1 ? byText[0].id : null;
}

export function judge(output: unknown, request: SolveRequest): SolveVerdict {
  if (!isObject(output) || !Array.isArray(output.answers) || !(output.problem === null || typeof output.problem === "string")) {
    return { status: "failed", reason: "the solve check's answer was malformed" };
  }
  if (typeof output.problem === "string" && output.problem.trim()) return { status: "disagreed", reason: `a reader could not answer it as printed: ${output.problem.trim().slice(0, 300)}` };
  const answers = output.answers.filter(isObject);
  const wrong: string[] = [];
  for (const k of request.key) {
    const a = answers.find((x) => questionOf(x.question, request) === k.question && x.box === k.box);
    if (!a || typeof a.answer !== "string") return { status: "failed", reason: `the solve check's answer was malformed: no answer for ${k.question === "easier" ? "the easier example" : `box ${k.box}`}` };
    if (!sameAnswer(a.answer, k.right, k.choice)) wrong.push(`${k.question === "easier" ? "the easier example" : `box ${k.box}`}: a reader of the printed text answers ${JSON.stringify(a.answer.slice(0, 60))}, the key says ${JSON.stringify(k.right[0])}`);
  }
  return wrong.length ? { status: "disagreed", reason: wrong.join("; ") } : { status: "agreed" };
}

export async function solveCheck(solver: Solver, p: QuestionPackage, ms: number, now: () => number = () => 0): Promise<SolveLog | null> {
  const request = toSolve(p);
  if (request.questions.length === 0) return null;
  const start = now();
  let answers: unknown = null;
  let verdict: SolveVerdict;
  try {
    answers = await withTimeLimit(ms, (signal) => solver.solve(request, signal));
    verdict = judge(answers, request);
  } catch (e) {
    if (e instanceof WorkbookAiUnavailable) throw e;
    const message = e instanceof Error ? e.message : String(e);
    verdict = { status: "failed", reason: message === "time is up" ? "the solve check was late" : `the solve check failed: ${message.slice(0, 200)}` };
  }
  return { id: p.id, model: solver.model, questions: request.questions, answers, key: request.key, verdict, ms: now() - start };
}

export const solveReason = (v: Exclude<SolveVerdict, { status: "agreed" }>) =>
  `the solve check ${v.status === "failed" ? "could not confirm the answer key" : "read the printed question another way"}: ${v.reason}. Write the text so it asks exactly what the answer key answers, with every number it needs`;

