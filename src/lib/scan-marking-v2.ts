import type { SupabaseClient } from "@supabase/supabase-js";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import type { Database, Tables } from "@/lib/database";
import type { ReadingIssue, RegionReading, PageForObservation } from "@/lib/scan-observation";
import type { RegionQuestion, V2MarkingRegion } from "@/lib/scan-marking-regions";
import { answerProblem } from "@/lib/workbook-v2/checks/answer-form";
import { acceptedAnswerForms, ANSWER_RULES, itemResult, registeredAnswerKind, storedAnswerValue, matchAnswer, type PartResult } from "@/lib/workbook-v2/answer-kinds";
import { isBefore } from "@/lib/workbook-v2/checks/rects";
import type { AnswerPart } from "@/lib/workbook-v2/contract";
import type { Box } from "@/lib/workbook-print-contract";
import { V2_ITEM_PREFIX } from "@/lib/workbook-v2-results/marks";

type Identity = { parent: string; child: string; workbook: string; page: string; revision: string; number: number };
type AnswerRow = Pick<Tables<"workbook_item_answers">, "parent_id" | "child_id" | "workbook_id" | "page_id" | "page_number" | "printed_revision" |
  "question_number" | "item_id" | "sheet_id" | "attempt" | "snapshot_id" | "parts" | "answer_kind" | "answer_value" | "accepted_forms" | "unit">;
type Question = PageForObservation["questions"][number] & RegionQuestion & { printedItemId: unknown };

/** Bind every answer to the scan's authorized print identity. A damaged or incomplete page has no automatic score. */
export async function v2MarkingQuestions(db: SupabaseClient<Database>, key: Identity, questions: readonly Question[]) {
  if (!questions.length) return null;
  let rows: AnswerRow[];
  try {
    rows = await readCountedPages((from, to) => db.from("workbook_item_answers")
      .select("parent_id,child_id,workbook_id,page_id,page_number,printed_revision,question_number,item_id,sheet_id,attempt,snapshot_id,parts,answer_kind,answer_value,accepted_forms,unit", { count: "exact" })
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
        !Number.isInteger(row.attempt) || row.attempt < 1 || row.attempt > 1000 ||
        !registeredAnswerKind(row.answer_kind) || answerProblem({ parts: row.parts }, row.answer_kind)) return null;
    if (row.answer_value !== storedAnswerValue(row.parts) || row.unit !== (row.parts[0].unit ?? null) ||
        !Array.isArray(row.accepted_forms) || (row.accepted_forms.length > 0 &&
          JSON.stringify(row.accepted_forms) !== JSON.stringify(acceptedAnswerForms(row.parts)))) return null;
    if (!printedInOrder(q, row.parts)) return null;
    const question = Object.fromEntries(Object.entries(q).filter(([key]) => key !== "printedItemId")) as Omit<Question, "printedItemId">;
    return { ...question, v2: { itemId: V2_ITEM_PREFIX + row.item_id, parts: row.parts, sheetId: row.sheet_id, attempt: row.attempt, snapshotId: row.snapshot_id } };
  });
  return bound.every(q => q !== null) ? bound : null;
}

const rect = (box: Box) => ({ x: box.x, y: box.y, w: box.width, h: box.height });

/** Each part has exactly one printed area of its name and kind, and a reader meets the areas in the order of the parts. */
function printedInOrder(q: Question, parts: readonly AnswerPart[]): boolean {
  if (q.regions?.length !== parts.length) return false;
  const boxes = parts.map(part => {
    const found = q.regions?.filter(region => region.id === part.name && region.kind === ANSWER_RULES[part.kind].region && region.box) ?? [];
    return found.length === 1 ? found[0].box : null;
  });
  return boxes.every(box => box !== null) && boxes.slice(1).every((box, i) => isBefore(rect(boxes[i]!), rect(box!)));
}

/** The mark of a v2 item from the readings of its areas (`itemResult` holds the rule). */
export function v2ItemResult(parts: readonly AnswerPart[], regions: readonly RegionReading[]): PartResult {
  return itemResult(parts, regions.map(r => r.certainty === "certain" ? r.result as PartResult : null));
}

export function readV2Region(region: V2MarkingRegion, reading: Record<string, unknown>, text: string | null, issue: ReadingIssue | null): RegionReading {
  const supported = reading.issue === null && reading.verdict == null && reading.reason == null;
  const checked = supported && reading.state === "written" ? matchAnswer(text?.trim() ?? "", region.part) : null;
  // As in v1: a blank area with no text and no issue is blank.
  const blank = supported && reading.state === "blank" && (text === "" || reading.text === null);
  return { regionId: region.id, text: blank ? "" : text, value: checked?.value ?? null, certainty: blank || checked ? "certain" : "uncertain",
    result: blank ? "blank" : checked?.result ?? null, issue: blank || checked ? null : issue ?? "answer-form" };
}
