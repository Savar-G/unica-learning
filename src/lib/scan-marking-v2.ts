import type { SupabaseClient } from "@supabase/supabase-js";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import type { Database, Tables } from "@/lib/database";
import { MAX_READ_TEXT, type ReadingIssue, type RegionReading, type PageForObservation } from "@/lib/scan-observation";
import type { RegionQuestion, V2MarkingRegion } from "@/lib/scan-marking-regions";
import { isMixedAnswerProfile } from "@/lib/workbook-v2/contract";
import { answerProblem, mixedAnswerProfile } from "@/lib/workbook-v2/checks/answer-form";
import { acceptedAnswerForms, ANSWER_RULES, canonicalPartOrder, itemResult, registeredAnswerProfile, storedAnswerValue, matchAnswer, type PartResult } from "@/lib/workbook-v2/answer-kinds";
import { inside, isBefore, overlaps } from "@/lib/workbook-v2/checks/rects";
import type { AnswerPart } from "@/lib/workbook-v2/contract";
import type { Box, PrintedRegion } from "@/lib/workbook-print-contract";
import { V2_ITEM_PREFIX } from "@/lib/workbook-v2-results/marks";
import { DRAWING_REGION, isLineGraph, lineGraphOf } from "@/lib/workbook-v2/line-graph";
import { canonicalJson } from "@/lib/workbook-v2/hash";

type Identity = { parent: string; child: string; workbook: string; page: string; revision: string; number: number };
type AnswerRow = Pick<Tables<"workbook_item_answers">, "shape" | "params" | "parent_id" | "child_id" | "workbook_id" | "page_id" | "page_number" | "printed_revision" |
  "question_number" | "item_id" | "sheet_id" | "attempt" | "snapshot_id" | "parts" | "answer_value" | "accepted_forms" | "unit"> & { answer_kind: string };
type Question = PageForObservation["questions"][number] & RegionQuestion & {
  printedItemId: unknown;
  drawingInPhoto?: (box: Box) => boolean;
  printed?: { box: Box | null; regions: readonly PrintedRegion[] | null };
};

export async function v2MarkingQuestions(db: SupabaseClient<Database>, key: Identity, questions: readonly Question[]) {
  if (!questions.length) return null;
  let rows: AnswerRow[];
  try {
    rows = await readCountedPages((from, to) => db.from("workbook_item_answers")
      .select("shape,params,parent_id,child_id,workbook_id,page_id,page_number,printed_revision,question_number,item_id,sheet_id,attempt,snapshot_id,parts,answer_kind,answer_value,accepted_forms,unit", { count: "exact" })
      .eq("parent_id", key.parent).eq("child_id", key.child).eq("workbook_id", key.workbook).eq("page_id", key.page)
      .eq("printed_revision", key.revision).eq("page_number", key.number).order("question_number").range(from, to), 100);
  } catch { return null; }
  if (rows.length !== questions.length) return null;
  const answers = new Map(rows.map(row => [row.question_number, row]));
  if (answers.size !== rows.length || new Set(rows.map(row => row.item_id)).size !== rows.length) return null;
  const bound = questions.map(q => {
    const row = answers.get(q.number);
    if (!row || row.parent_id !== key.parent || row.child_id !== key.child || row.workbook_id !== key.workbook ||
        row.page_id !== key.page || row.printed_revision !== key.revision || row.page_number !== key.number ||
        typeof row.item_id !== "string" || !row.item_id || q.printedItemId !== V2_ITEM_PREFIX + row.item_id ||
        typeof row.sheet_id !== "string" || !row.sheet_id || typeof row.snapshot_id !== "string" || !row.snapshot_id ||
        !Number.isInteger(row.attempt) || row.attempt < 1 || row.attempt > 1000 || !validV2AnswerParts(q, row)) return null;
    const { printed, drawingInPhoto, number, package: pkg, regions, teaching } = q;
    const drawing = printed?.regions?.find(r => r.kind === DRAWING_REGION);
    if (drawing && (!drawing.box || !printed?.box || !inside(rect(drawing.box), rect(printed.box)) ||
      !isLineGraph(drawing.graph) || canonicalJson(drawing.graph) !== canonicalJson(lineGraphOf(row.shape, row.params)) ||
      printed.regions?.some(r => r.kind !== DRAWING_REGION && r.box && overlaps(rect(drawing.box!), rect(r.reach ?? r.box))))) return null;
    return { number, package: pkg, regions, teaching, v2: { itemId: V2_ITEM_PREFIX + row.item_id, parts: row.parts, sheetId: row.sheet_id, attempt: row.attempt, snapshotId: row.snapshot_id,
      ...(drawing?.box && drawing.graph ? { drawing: { box: drawing.box, graph: drawing.graph, visible: drawingInPhoto?.(drawing.box) === true } } : {}) } };
  });
  return bound.every(q => q !== null) ? bound : null;
}

const rect = (box: Box) => ({ x: box.x, y: box.y, w: box.width, h: box.height });

function areasOf(regions: readonly PrintedRegion[] | null | undefined, parts: readonly AnswerPart[]): Box[] | null {
  const boxesOnly = regions?.filter(r => r.kind !== DRAWING_REGION);
  if (boxesOnly?.length !== parts.length) return null;
  const boxes = parts.map(part => {
    const found = boxesOnly.filter(region => region.id === part.name && region.kind === ANSWER_RULES[part.kind].region && region.box);
    return found.length === 1 ? found[0].box : null;
  });
  return boxes.every(box => box !== null) ? boxes : null;
}

function boundByGeometry(q: Pick<Question, "printed" | "regions">, parts: readonly AnswerPart[]): boolean {
  const own = q.printed?.box, printed = areasOf(q.printed?.regions, parts), placed = areasOf(q.regions, parts);
  if (!own || !printed || !placed) return false;
  const centre = (box: Box) => rect({ x: box.x + box.width / 2, y: box.y + box.height / 2, width: 0, height: 0 });
  return printed.every(box => inside(rect(box), rect(own))) && placed.every((box, i) => inside(centre(box), rect(printed[i]))) &&
    printed.slice(1).every((box, i) => isBefore(rect(printed[i]), rect(box)));
}

type SavedParts = Pick<AnswerRow, "shape" | "answer_kind" | "parts" | "answer_value" | "unit" | "accepted_forms">;

export function validV2AnswerParts(q: Pick<Question, "printed" | "regions">, row: SavedParts): boolean {
  const { answer_kind: kind, shape, parts } = row;
  if (!registeredAnswerProfile(kind) ||
    mixedAnswerProfile(shape) !== (isMixedAnswerProfile(kind) ? kind : undefined) ||
    answerProblem({ parts }, kind)) return false;
  return row.answer_value === storedAnswerValue(parts) && row.unit === (parts[0].unit ?? null) &&
    Array.isArray(row.accepted_forms) && (row.accepted_forms.length === 0 ||
      JSON.stringify(row.accepted_forms) === JSON.stringify(acceptedAnswerForms(parts))) &&
    canonicalPartOrder(parts.map(part => part.name)) && boundByGeometry(q, parts);
}

export function v2ItemResult(parts: readonly AnswerPart[], regions: readonly RegionReading[]): PartResult {
  const scoped = parts.some(part => part.kind.startsWith("proof-")) ||
    parts.some(part => part.kind === "decimal") && parts.some(part => part.kind === "root-value" || part.kind === "finished-root");
  if (scoped && parts.some((part, i) => part.name !== regions[i]?.regionId)) return null;
  return itemResult(parts, regions.map(r => r.certainty === "certain" ? r.result as PartResult : null));
}

export function v2MarkedParts(parts: readonly AnswerPart[], regions: readonly RegionReading[]): { result: PartResult; text?: string | null } {
  const drawing = regions.find(r => r.regionId === DRAWING_REGION);
  const boxed = regions.filter(r => r !== drawing);
  const boxResult = v2ItemResult(parts, boxed);
  if (!drawing) return { result: boxResult };
  const both = [boxResult, drawing.certainty === "certain" ? drawing.result as PartResult : null];
  const result: PartResult = both.includes(null) ? null : both.includes("wrong") ? "wrong" : both.every(r => r === "right") ? "right" : both.every(r => r === "blank") ? "blank" : null;
  const text = boxed.map(r => r.text).filter(Boolean).join("; ").slice(0, MAX_READ_TEXT) ||
    (drawing.result === "right" || drawing.result === "wrong" ? "Line drawing" : result === "blank" ? "" : null);
  return { result, text };
}

function formFeedback(part: AnswerPart, note: NonNullable<RegionReading["note"]>): readonly string[] | undefined {
  if (part.kind === "line-equation" && note === "slope-intercept") {
    const form = part.value.includes("x") ? "*y* = *mx* + *b*" : "*y* = *b*";
    return [`Your equation is right. Write it in the form ${form}.`];
  }
  if ((part.kind === "root-value" || part.kind === "quadratic-root-set") && (note === "simplify" || note === "rationalize")) {
    const simpler = "Your answer is right. Write it in simplest form.";
    return note === "rationalize" ? [simpler, "Make the denominator a whole number."] : [simpler];
  }
  return undefined;
}

export function readV2Region(region: V2MarkingRegion, reading: Record<string, unknown>, text: string | null, issue: ReadingIssue | null): RegionReading {
  const supported = reading.issue === null && reading.verdict == null && reading.reason == null;
  const written = text?.trim() ?? "";
  const selection = region.part.kind === "proof-reason" ? region.part.options?.find(option => option.label === written)?.id : written;
  const checked = supported && reading.state === "written" && selection !== undefined ? matchAnswer(selection, region.part) : null;
  const blank = supported && reading.state === "blank" && (text === "" || reading.text === null);
  const feedback = checked?.result === "right" && checked.note ? formFeedback(region.part, checked.note) : undefined;
  return { regionId: region.id, text: blank ? "" : text, value: checked?.value ?? null, certainty: blank || checked ? "certain" : "uncertain",
    result: blank ? "blank" : checked?.result ?? null, ...(!blank && checked?.note && { note: checked.note }), ...(feedback && { feedback }), issue: blank || checked ? null : issue ?? "answer-form" };
}
