import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { QuestionPackage } from "@/lib/question-package";
import { answerProblem } from "@/lib/workbook-v2/checks/answer-form";
import { acceptedAnswerForms, canonicalPartOrder, registeredAnswerKind, storedAnswerValue } from "@/lib/workbook-v2/answer-kinds";
import type { AnswerKind, AnswerPart, Step } from "@/lib/workbook-v2/contract";
import { V2_ITEM_PREFIX } from "@/lib/workbook-v2-results/marks";
import { isUuid } from "@/lib/workbook-content";
import { TEMPLATES } from "@/lib/maya/lines";

export interface V2Item {
  itemId: string;
  sheetId: string;
  rowId: string;
  snapshotId: string;
  attempt: number;
  printedRevision: string;
  page: number;
  question: number;
  prompt: string;
  answerKind: AnswerKind;
  parts: AnswerPart[];
  acceptedForms: string[];
  unit: string | null;
  workedSteps: Step[];
}

export interface V2BookFacts { parentId: string; childId: string; generator: string; printedRevision: string | null }
export interface V2ItemKey { parent: string; child: string; workbook: string; revision: string; page: number; question: number }
export type V2ItemRow = {
  parent_id: string; child_id: string; workbook_id: string; printed_revision: string; page_number: number; question_number: number;
  item_id: string; sheet_id: string; row_id: string; snapshot_id: string; attempt: number; prompt: string;
  answer_kind: string; answer_value: string; accepted_forms: unknown; unit: string | null; parts: unknown; worked_steps: unknown;
};

export interface V2ItemReader {
  book(workbookId: string): Promise<V2BookFacts | null>;
  item(key: V2ItemKey): Promise<V2ItemRow | null>;
}

export type V2Resolution =
  | { kind: "v1" }
  | { kind: "v2"; item: V2Item }
  | { kind: "refused"; reason: "unprinted" | "missing" | "invalid" | "mismatch" };

const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const isPart = (p: unknown): boolean => !!p && typeof p === "object" && nonEmpty((p as AnswerPart).name) && nonEmpty((p as AnswerPart).kind) &&
  typeof (p as AnswerPart).value === "string" && ((p as AnswerPart).unit === undefined || typeof (p as AnswerPart).unit === "string");
const isStep = (s: unknown): s is Step => !!s && typeof s === "object" && nonEmpty((s as Step).text) && Array.isArray((s as Step).marks);

export function v2ItemOf(row: V2ItemRow, key: V2ItemKey): V2Item | null {
  if (row.parent_id !== key.parent || row.child_id !== key.child || row.workbook_id !== key.workbook || row.printed_revision !== key.revision ||
    row.page_number !== key.page || row.question_number !== key.question) return null;
  if (![row.item_id, row.sheet_id, row.row_id, row.snapshot_id, row.prompt].every(nonEmpty) || !Number.isInteger(row.attempt) || row.attempt < 1) return null;
  if (!registeredAnswerKind(row.answer_kind) || !Array.isArray(row.parts) || !row.parts.every(isPart) || answerProblem({ parts: row.parts as AnswerPart[] }, row.answer_kind)) return null;
  const parts = row.parts as AnswerPart[];
  if (!canonicalPartOrder(parts.map(p => p.name)) || row.answer_value !== storedAnswerValue(parts) || row.unit !== (parts[0].unit ?? null)) return null;
  if (!Array.isArray(row.accepted_forms) || (row.accepted_forms.length > 0 && JSON.stringify(row.accepted_forms) !== JSON.stringify(acceptedAnswerForms(parts)))) return null;
  if (!Array.isArray(row.worked_steps) || row.worked_steps.length === 0 || !row.worked_steps.every(isStep)) return null;
  return {
    itemId: V2_ITEM_PREFIX + row.item_id, sheetId: row.sheet_id, rowId: row.row_id, snapshotId: row.snapshot_id, attempt: row.attempt,
    printedRevision: row.printed_revision, page: row.page_number, question: row.question_number, prompt: row.prompt, answerKind: row.answer_kind,
    parts, acceptedForms: row.accepted_forms as string[], unit: row.unit, workedSteps: row.worked_steps as Step[],
  };
}

export async function resolveV2Question(reader: V2ItemReader, at: { parent: string; child: string; workbook: string; page: number; question: number }, pkg: QuestionPackage | null | Promise<QuestionPackage | null>): Promise<V2Resolution> {
  if (!isUuid(at.workbook)) return { kind: "refused", reason: "missing" };
  const book = await reader.book(at.workbook);
  if (!book || book.parentId !== at.parent || book.childId !== at.child) return { kind: "refused", reason: "missing" };
  if (book.generator !== "v2") return { kind: "v1" };
  if (!book.printedRevision) return { kind: "refused", reason: "unprinted" };
  const key: V2ItemKey = { ...at, revision: book.printedRevision };
  const row = await reader.item(key);
  if (!row) return { kind: "refused", reason: "missing" };
  const item = v2ItemOf(row, key);
  if (!item) return { kind: "refused", reason: "invalid" };
  const resolved = await pkg;
  if (!resolved || resolved.id !== item.itemId || resolved.text !== item.prompt || resolved.textSource !== "code" || resolved.ref.source !== "workbook" || resolved.ref.page !== item.page || resolved.ref.question !== item.question) return { kind: "refused", reason: "mismatch" };
  return { kind: "v2", item };
}

const partName = (name: string) => name.replace(/-\d+$/, "").replace(/-/g, " ");
const listed = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function v2PartsLine(parts: readonly Pick<AnswerPart, "name">[]): string | null {
  if (parts.length < 2) return null;
  const names = parts.map(p => partName(p.name));
  if (names.every(n => n === "blank")) return `There are ${parts.length} blanks to fill.`;
  return `Write ${listed(names.map(n => `the ${n}`))}.`;
}

export function v2Confirmation(item: Pick<V2Item, "page" | "question" | "prompt" | "parts">): string {
  return `Page ${item.page}, number ${item.question}: ${v2QuestionText(item)}`;
}

export function v2QuestionText(item: Pick<V2Item, "prompt" | "parts">): string {
  const parts = v2PartsLine(item.parts);
  return `${item.prompt}${parts ? ` ${parts}` : ""}`;
}

export const v2HeldLine = (item: Pick<V2Item, "page" | "question" | "prompt" | "parts">): string =>
  `${TEMPLATES["held.hello"][0]} ${v2Confirmation(item)} ${TEMPLATES["held.cannot"][0]} ${TEMPLATES["held.next"][0]}`;

const ROW_COLUMNS = "parent_id,child_id,workbook_id,printed_revision,page_number,question_number,item_id,sheet_id,row_id,snapshot_id,attempt,prompt,answer_kind,answer_value,accepted_forms,unit,parts,worked_steps";

export function supabaseV2ItemReader(db: SupabaseClient<Database>): V2ItemReader {
  return {
    async book(workbookId) {
      if (!isUuid(workbookId)) return null;
      const { data, error } = await db.from("workbooks").select("parent_id, child_id, generator, printed_revision").eq("id", workbookId).maybeSingle();
      if (error) throw new Error(`v2 book load: ${error.message}`);
      return data && { parentId: data.parent_id, childId: data.child_id, generator: data.generator, printedRevision: data.printed_revision };
    },
    async item(key) {
      const { data, error } = await db.from("workbook_item_answers").select(ROW_COLUMNS)
        .eq("parent_id", key.parent).eq("child_id", key.child).eq("workbook_id", key.workbook).eq("printed_revision", key.revision)
        .eq("page_number", key.page).eq("question_number", key.question).limit(2);
      if (error) throw new Error(`v2 item load: ${error.message}`);
      return data.length === 1 ? data[0] as V2ItemRow : null;
    },
  };
}

export function memoryV2ItemReader(books: Map<string, V2BookFacts>, rows: V2ItemRow[]): V2ItemReader {
  return {
    book: async id => books.get(id) ?? null,
    item: async key => {
      const found = rows.filter(r => r.parent_id === key.parent && r.child_id === key.child && r.workbook_id === key.workbook &&
        r.printed_revision === key.revision && r.page_number === key.page && r.question_number === key.question);
      return found.length === 1 ? structuredClone(found[0]) : null;
    },
  };
}
