import { stepId, stepOf } from "@/lib/reference-method/steps";
import { computeExprAnswer, ITEM_FORMS, SCAFFOLD_KINDS, type Expr, type ItemForm, type PageRecord } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { printsOf, SHAPE_PRINTS, tryShapes, tryStory } from "./shape-prints";
import type { FormStatus, LevelKey, PageFeatureGap, QuestionForm, ShapeMap, ShapeTry } from "./types";

const MAX_EXAMPLES = 3;
const LAYOUT = { horizontal: "on one line", vertical: "in columns", bracket: "in a bracket" } as const;
// The faces of the B2 page contract (src/lib/workbook-v2/contract.ts).
const FACES = "column, equation, sequence, bracket, fields, figure and story";

interface Verdict { status: FormStatus; shape: string | null; reason: string; tries: ShapeTry[] }

const short = (ref: string): string => ref.split(":").at(-1) ?? ref;
const printsLine = (shape: string): string => `${shape} prints ${SHAPE_PRINTS[shape] ?? "questions of its own kind"}`;

function verdictOf(expr: unknown, form: unknown, parts: 1 | 2): Verdict {
  if (!isPlainObject(expr) || !(ITEM_FORMS as readonly unknown[]).includes(form) || stepOf(expr, form) === null) {
    return { status: "missing_shape", shape: null, reason: "Code cannot tell the step of this question (notation, an unclear value or a number that is not whole), so no shape is matched. Check the record.", tries: [] };
  }
  const known = expr as unknown as Expr;
  const at = form as ItemForm;
  if (known.kind === "word") {
    const story = tryStory(known);
    if (story.result === "prints") return { status: "mapped", shape: STORY_SHAPE_ID, reason: `${printsLine(STORY_SHAPE_ID)}.`, tries: [story] };
    return { status: "capability_gap", shape: null, reason: `The story row cannot work out this formula with the same answer: ${SHAPE_PRINTS[STORY_SHAPE_ID]}.`, tries: [story] };
  }
  if (known.kind === "linked") {
    const each = known.pair.map((part) => tryShapes(part, at, parts).shape ?? "no shape");
    return { status: "missing_shape", shape: null, reason: `No B2 shape prints a linked pair, where the answer of the first question leads to the second. Alone, the parts are: ${each.join(" and ")}.`, tries: [] };
  }
  const tried = tryShapes(known, at, parts);
  if (tried.shape && tried.sameLayout) return { status: "mapped", shape: tried.shape, reason: `${printsLine(tried.shape)}.`, tries: tried.tries };
  if (tried.shape) {
    return { status: "capability_gap", shape: null, reason: `Only ${tried.shape} prints these numbers, and it prints them in another layout; the reference prints them ${LAYOUT[at]}. ${printsLine(tried.shape)}.`, tries: tried.tries };
  }
  if (tried.tries.length === 0) return { status: "missing_shape", shape: null, reason: `No B2 shape prints questions of this kind ${LAYOUT[at]}.`, tries: [] };
  const sample = printsOf(known, at, parts)[0]?.rows.join(" / ") ?? "";
  return { status: "capability_gap", shape: null, reason: `The reference prints \`${sample}\`, and no shape reads it back with the same answer: ${tried.tries.map((t) => printsLine(t.shape)).join("; ")}.`, tries: tried.tries };
}

// Division questions of a section ask for a remainder when one of them leaves one: the page prints the same answer areas.
function partsOfSection(items: readonly unknown[]): 1 | 2 {
  return items.some((item) => {
    const expr = isPlainObject(item) ? item.expr : null;
    const answer = isPlainObject(expr) ? computeExprAnswer(expr as unknown as Expr) : null;
    return answer?.kind === "single" && (answer.remainder ?? 0) > 0;
  })
    ? 2
    : 1;
}

function pageFeatures(pages: readonly PageRecord[]): PageFeatureGap[] {
  const found = new Map<string, PageFeatureGap>();
  const add = (kind: string, what: PageFeatureGap["what"], ref: string, reason: string): void => {
    const entry = found.get(kind) ?? { kind, what, pages: [], reason };
    if (!entry.pages.includes(ref)) entry.pages.push(ref);
    found.set(kind, entry);
  };
  for (const page of pages) {
    for (const section of Array.isArray(page.sections) ? page.sections : []) {
      for (const scaffold of Array.isArray(section.scaffolds) ? section.scaffolds : []) {
        const kind = isPlainObject(scaffold) && (SCAFFOLD_KINDS as readonly unknown[]).includes(scaffold.kind) ? String(scaffold.kind) : "not_stated";
        const reason = kind === "answer_boxes"
          ? "B2 prints one answer area for each part of an answer. It has no box for each digit (a place guide)."
          : `No B2 face (${FACES}) has a field for a scaffold of this kind, so a page cannot print it.`;
        add(kind, "scaffold", page.source_ref, reason);
      }
    }
    for (const example of Array.isArray(page.examples) ? page.examples : []) {
      const relation = isPlainObject(example) && typeof example.relation === "string" ? example.relation : "not_stated";
      add(`example_${relation}`, "worked_example", page.source_ref, "The B2 page contract prints questions and their answer areas. The steps of a shape are worked steps for the parent, not a worked example on the page of the child.");
    }
  }
  return [...found.values()];
}

// Every question of the verified page records of a level, put into one form each, against the real B2 shapes.
export function buildShapeMap(key: LevelKey, pages: readonly PageRecord[]): ShapeMap {
  const forms = new Map<string, QuestionForm>();
  let totalItems = 0;
  for (const page of pages) {
    for (const section of Array.isArray(page.sections) ? page.sections : []) {
      const items = Array.isArray(section.items) ? section.items : [];
      const parts = partsOfSection(items);
      for (const item of items) {
        if (!isPlainObject(item) || item.expr === null) continue;
        totalItems += 1;
        const step = stepOf(item.expr, item.form);
        const form = step ? stepId(step) : "step not known";
        const verdict = verdictOf(item.expr, item.form, parts);
        const id = `${form}|${verdict.status}|${verdict.shape}|${verdict.reason}`;
        const entry = forms.get(id) ?? {
          form, features: step ?? "not_stated", status: verdict.status, shape: verdict.shape, reason: verdict.reason, items: 0, pages: [], examples: [], tried: verdict.tries,
        };
        entry.items += 1;
        if (!entry.pages.includes(page.source_ref)) entry.pages.push(page.source_ref);
        if (entry.examples.length < MAX_EXAMPLES) entry.examples.push(`${short(page.source_ref)} item ${String(item.n)}`);
        forms.set(id, entry);
      }
    }
  }
  const list = [...forms.values()].sort((a, b) => a.status.localeCompare(b.status) || a.form.localeCompare(b.form));
  const mappedItems = list.filter((f) => f.status === "mapped").reduce((sum, f) => sum + f.items, 0);
  return {
    kind: "level_shape_map",
    ...key,
    shapes: [...SHAPES.keys(), STORY_SHAPE_ID],
    totalItems,
    mappedItems,
    missingItems: totalItems - mappedItems,
    forms: list,
    pageFeatures: pageFeatures(pages),
  };
}

// The rules of every map: each question in one form, and each named shape a real one.
export function checkShapeMap(map: ShapeMap): string[] {
  const problems: string[] = [];
  const sum = map.forms.reduce((n, f) => n + f.items, 0);
  if (sum !== map.totalItems) problems.push(`the forms hold ${sum} questions, and the pages have ${map.totalItems}`);
  if (map.mappedItems + map.missingItems !== map.totalItems) problems.push("mappedItems and missingItems do not add up to totalItems");
  const mapped = map.forms.filter((f) => f.status === "mapped").reduce((n, f) => n + f.items, 0);
  if (mapped !== map.mappedItems) problems.push(`the mapped forms hold ${mapped} questions, not ${map.mappedItems}`);
  for (const f of map.forms) {
    if (f.status === "mapped" && (f.shape === null || (!SHAPES.has(f.shape) && f.shape !== STORY_SHAPE_ID))) problems.push(`${f.form}: "${f.shape}" is not a B2 shape`);
    if (f.status !== "mapped" && f.shape !== null) problems.push(`${f.form}: a form that is not mapped names no shape`);
    if (f.reason.trim() === "") problems.push(`${f.form}: the reason is empty`);
  }
  return problems;
}
