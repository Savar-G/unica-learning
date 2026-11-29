import { stepId, stepOf } from "@/lib/reference-method/steps";
import { ITEM_FORMS, SCAFFOLD_KINDS, type Expr, type ItemForm, type PageRecord } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { printsOf, responseInfoOf, SHAPE_PRINTS, tryShapes, tryStory } from "./shape-prints";
import type { FormStatus, LevelKey, PageFeatureGap, QuestionForm, ShapeMap, ShapeTry } from "./types";

const MAX_EXAMPLES = 3;
const LAYOUT = { horizontal: "on one line", vertical: "in columns", bracket: "in a bracket" } as const;
// The faces of the B2 page contract (src/lib/workbook-v2/contract.ts).
const FACES = "column, equation, sequence, bracket, fields, figure and story";

interface Verdict { status: FormStatus; shape: string | null; reason: string; tries: ShapeTry[] }

const short = (ref: string): string => ref.split(":").at(-1) ?? ref;
const printsLine = (shape: string): string => `${shape} prints ${SHAPE_PRINTS[shape] ?? "questions of its own kind"}`;

function verdictOf(expr: unknown, form: unknown, responses: unknown): Verdict {
  if (expr === null) {
    return {
      status: "missing_shape",
      shape: null,
      reason: "This source item has no math expression (for example a read-aloud checkbox or interaction), and no B2 shape prints non-arithmetic interactions.",
      tries: [],
    };
  }
  if (!isPlainObject(expr) || !(ITEM_FORMS as readonly unknown[]).includes(form) || stepOf(expr, form) === null) {
    return { status: "missing_shape", shape: null, reason: "Code cannot tell the step of this question (notation, an unclear value or a number that is not whole), so no shape is matched. Check the record.", tries: [] };
  }
  const known = expr as unknown as Expr;
  const at = form as ItemForm;
  const info = responseInfoOf(known, responses);
  if (known.kind === "word") {
    const story = tryStory(known, info);
    if (story.try.result === "prints" && story.faceGap === null) {
      return { status: "mapped", shape: STORY_SHAPE_ID, reason: `${printsLine(STORY_SHAPE_ID)}.`, tries: [story.try] };
    }
    if (story.try.result === "prints" && story.faceGap !== null) {
      return { status: "capability_gap", shape: null, reason: `${story.faceGap}. ${printsLine(STORY_SHAPE_ID)}.`, tries: [story.try] };
    }
    return { status: "capability_gap", shape: null, reason: `The story row cannot work out this formula with the same answer: ${SHAPE_PRINTS[STORY_SHAPE_ID]}.`, tries: [story.try] };
  }
  if (known.kind === "linked") {
    const each = known.pair.map((part) => {
      const partInfo = responseInfoOf(part, undefined);
      return tryShapes(part, at, partInfo).shape ?? "no shape";
    });
    return { status: "missing_shape", shape: null, reason: `No B2 shape prints a linked pair, where the answer of the first question leads to the second. Alone, the parts are: ${each.join(" and ")}.`, tries: [] };
  }
  const tried = tryShapes(known, at, info);
  if (tried.shape && tried.faceGap === null) return { status: "mapped", shape: tried.shape, reason: `${printsLine(tried.shape)}.`, tries: tried.tries };
  if (tried.shape && tried.faceGap !== null) {
    return {
      status: "capability_gap",
      shape: null,
      reason: `${tried.shape} solves these numbers, but ${tried.faceGap}. ${printsLine(tried.shape)}.`,
      tries: tried.tries,
    };
  }
  if (tried.tries.length === 0) return { status: "missing_shape", shape: null, reason: `No B2 shape prints questions of this kind ${LAYOUT[at]}.`, tries: [] };
  const sample = printsOf(known, at, info.parts)[0]?.rows.join(" / ") ?? "";
  return { status: "capability_gap", shape: null, reason: `The reference prints \`${sample}\`, and no shape reads it back with the same answer: ${tried.tries.map((t) => printsLine(t.shape)).join("; ")}.`, tries: tried.tries };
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

// Every source item of the verified page records of a level (including non-arithmetic items), checked against real B2 shapes and faces.
export function buildShapeMap(key: LevelKey, pages: readonly PageRecord[]): ShapeMap {
  const forms = new Map<string, QuestionForm>();
  let totalItems = 0;
  for (const page of pages) {
    for (const section of Array.isArray(page.sections) ? page.sections : []) {
      const items = Array.isArray(section.items) ? section.items : [];
      for (const item of items) {
        totalItems += 1;
        const rawExpr = isPlainObject(item) ? item.expr : undefined;
        const rawForm = isPlainObject(item) ? item.form : undefined;
        const rawResponses = isPlainObject(item) ? item.responses : undefined;
        const step = rawExpr === null ? null : stepOf(rawExpr, rawForm);
        const form = rawExpr === null ? "non-arithmetic (no expression)" : step ? stepId(step) : "step not known";
        const verdict = verdictOf(rawExpr, rawForm, rawResponses);
        const id = `${form}|${verdict.status}|${verdict.shape}|${verdict.reason}`;
        const entry = forms.get(id) ?? {
          form, features: step ?? "not_stated", status: verdict.status, shape: verdict.shape, reason: verdict.reason, items: 0, pages: [], examples: [], tried: verdict.tries,
        };
        entry.items += 1;
        if (!entry.pages.includes(page.source_ref)) entry.pages.push(page.source_ref);
        const label = isPlainObject(item) && item.n !== undefined ? String(item.n) : "?";
        if (entry.examples.length < MAX_EXAMPLES) entry.examples.push(`${short(page.source_ref)} item ${label}`);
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

// The rules of every map: each source item in one form, and each named shape a real one.
export function checkShapeMap(map: ShapeMap): string[] {
  const problems: string[] = [];
  const sum = map.forms.reduce((n, f) => n + f.items, 0);
  if (sum !== map.totalItems) problems.push(`the forms hold ${sum} items, and the pages have ${map.totalItems}`);
  if (map.mappedItems + map.missingItems !== map.totalItems) problems.push("mappedItems and missingItems do not add up to totalItems");
  const mapped = map.forms.filter((f) => f.status === "mapped").reduce((n, f) => n + f.items, 0);
  if (mapped !== map.mappedItems) problems.push(`the mapped forms hold ${mapped} items, not ${map.mappedItems}`);
  for (const f of map.forms) {
    if (f.status === "mapped" && (f.shape === null || (!SHAPES.has(f.shape) && f.shape !== STORY_SHAPE_ID))) problems.push(`${f.form}: "${f.shape}" is not a B2 shape`);
    if (f.status !== "mapped" && f.shape !== null) problems.push(`${f.form}: a form that is not mapped names no shape`);
    if (f.reason.trim() === "") problems.push(`${f.form}: the reason is empty`);
  }
  return problems;
}
