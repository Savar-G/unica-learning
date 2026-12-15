// Workbook v2 questions for Maya (UNI-393). A v2 book's answer of record is its `workbook_item_answers` row (architecture
// spec 9.3, 10.5); the question package written beside it is a copy for readers that do not read item rows. Selection
// checks the copy against the row of the book's current printed revision, so Maya never opens a question that is not
// the one printed, and it confirms the printed question (every answer area, never the answer) before any teaching.
// No model reads a reference or a row. v1 books are not v2 and keep their package-only path.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { QuestionPackage } from "@/lib/question-package";
import { answerProblem } from "@/lib/workbook-v2/checks/answer-form";
import { acceptedAnswerForms, canonicalPartOrder, registeredAnswerKind, storedAnswerValue } from "@/lib/workbook-v2/answer-kinds";
import type { AnswerKind, AnswerPart, Step } from "@/lib/workbook-v2/contract";
import { V2_ITEM_PREFIX } from "@/lib/workbook-v2-results/marks";
import { isUuid } from "@/lib/workbook-content";
import { TEMPLATES } from "@/lib/maya/lines";

/** One printed v2 question, read from its answer row. `answer`, `acceptedForms` and `workedSteps` never reach the child here. */
export interface V2Item {
  /** `v2:<item_id>`, the id of the question package copy and of v2 marks. */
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
/** The raw answer row, as the database returns it. Validation is here, not in the adapter. */
export type V2ItemRow = {
  parent_id: string; child_id: string; workbook_id: string; printed_revision: string; page_number: number; question_number: number;
  item_id: string; sheet_id: string; row_id: string; snapshot_id: string; attempt: number; prompt: string;
  answer_kind: string; answer_value: string; accepted_forms: unknown; unit: string | null; parts: unknown; worked_steps: unknown;
};

export interface V2ItemReader {
  book(workbookId: string): Promise<V2BookFacts | null>;
  /** At most one row: (page_id, question_number) is unique, and the key names the printed revision. */
  item(key: V2ItemKey): Promise<V2ItemRow | null>;
}

export type V2Resolution =
  | { kind: "v1" }
  | { kind: "v2"; item: V2Item }
  | { kind: "refused"; reason: "unprinted" | "missing" | "invalid" | "mismatch" };

const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const isStep = (s: unknown): s is Step => !!s && typeof s === "object" && nonEmpty((s as Step).text) && Array.isArray((s as Step).marks);

/** The same row checks as v2 marking (scan-marking-v2.ts), without page geometry. Null when any fails. */
export function v2ItemOf(row: V2ItemRow, key: V2ItemKey): V2Item | null {
  if (row.parent_id !== key.parent || row.child_id !== key.child || row.workbook_id !== key.workbook || row.printed_revision !== key.revision ||
    row.page_number !== key.page || row.question_number !== key.question) return null;
  if (![row.item_id, row.sheet_id, row.row_id, row.snapshot_id, row.prompt].every(nonEmpty) || !Number.isInteger(row.attempt) || row.attempt < 1) return null;
  if (!registeredAnswerKind(row.answer_kind) || !Array.isArray(row.parts) || answerProblem({ parts: row.parts as AnswerPart[] }, row.answer_kind)) return null;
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

/**
 * Resolves a selected question of a v2 book against its answer row. The caller has already checked that the parent and
 * child own the workbook and that it is printed or shipped. A v1 book resolves to `v1` and keeps its own path.
 * `pkg` is the stored question package copy: it must be this row's copy, with this row's printed prompt.
 */
export async function resolveV2Question(reader: V2ItemReader, at: { parent: string; child: string; workbook: string; page: number; question: number }, pkg: QuestionPackage | null): Promise<V2Resolution> {
  if (!isUuid(at.workbook)) return { kind: "refused", reason: "missing" };
  const book = await reader.book(at.workbook);
  if (!book || book.parentId !== at.parent || book.childId !== at.child) return { kind: "refused", reason: "missing" };
  if (book.generator !== "v2") return { kind: "v1" };
  // A book taken back to draft has no printed revision: none of its rows is the printed question.
  if (!book.printedRevision) return { kind: "refused", reason: "unprinted" };
  const key: V2ItemKey = { ...at, revision: book.printedRevision };
  const row = await reader.item(key);
  if (!row) return { kind: "refused", reason: "missing" };
  const item = v2ItemOf(row, key);
  if (!item) return { kind: "refused", reason: "invalid" };
  if (!pkg || pkg.id !== item.itemId || pkg.text !== item.prompt || pkg.ref.source !== "workbook" || pkg.ref.page !== item.page || pkg.ref.question !== item.question) return { kind: "refused", reason: "mismatch" };
  return { kind: "v2", item };
}

/** "blank-2" and "quotient" as a child reads them: "blank", "quotient". */
const partName = (name: string) => name.replace(/-\d+$/, "").replace(/-/g, " ");
const listed = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** What the child writes, when there is more than one answer area: "Write the quotient and the remainder." Never a value. */
export function v2PartsLine(parts: readonly Pick<AnswerPart, "name">[]): string | null {
  if (parts.length < 2) return null;
  const names = parts.map(p => partName(p.name));
  if (names.every(n => n === "blank")) return `There are ${parts.length} blanks to fill.`;
  return `Write ${listed(names.map(n => `the ${n}`))}.`;
}

/** The exact printed question, as Maya confirms it before she teaches: the printed prompt, then every answer area. */
export function v2Confirmation(item: Pick<V2Item, "page" | "question" | "prompt" | "parts">): string {
  return `Page ${item.page}, number ${item.question}: ${v2QuestionText(item)}`;
}

/** The printed prompt and, for several answer areas, what to write in them. */
export function v2QuestionText(item: Pick<V2Item, "prompt" | "parts">): string {
  const parts = v2PartsLine(item.parts);
  return `${item.prompt}${parts ? ` ${parts}` : ""}`;
}

/**
 * Selection's answer for a v2 question that Maya cannot teach yet, before any session: the AI disclosure first, then the
 * question confirmed, then the approved held lines (D-250, D-327: before any hello, all three are said).
 */
export const v2HeldLine = (item: Pick<V2Item, "page" | "question" | "prompt" | "parts">): string =>
  `${TEMPLATES["held.hello"][0]} ${v2Confirmation(item)} ${TEMPLATES["held.cannot"][0]} ${TEMPLATES["held.next"][0]}`;

const ROW_COLUMNS = "parent_id,child_id,workbook_id,printed_revision,page_number,question_number,item_id,sheet_id,row_id,snapshot_id,attempt,prompt,answer_kind,answer_value,accepted_forms,unit,parts,worked_steps";

/** The Supabase reader. Every read names the parent, child, workbook and printed revision. */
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

/** The memory reader for tests: the same rules over rows a test writes. */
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
