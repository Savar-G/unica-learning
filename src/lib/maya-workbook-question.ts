// Admin workbook selection (#335). Speech transcripts and typed references use the same exact grammar.
// No model interprets a reference. Family and print checks precede the question-package read.
import { checkQuestionPackage, type QuestionPackage, type WorkbookQuestionRef } from "@/lib/question-package";
import { isUuid, type WorkbookStore } from "@/lib/workbook-content";
import { createSession } from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { resolveV2Question, v2Confirmation, v2HeldLine, type V2Item, type V2ItemReader } from "@/lib/maya-workbook-v2";

export const WORKBOOK_REFERENCE_AGAIN = "Type it like: page 4, number 3.";
export const WORKBOOK_REFERENCE_REFUSED = "I can't find that question in this child's workbook.";
export const WORKBOOK_NOT_PRINTED = "This workbook is not printed yet.";

const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const numberOf = (s: string) => /^[1-9][0-9]{0,3}$/.test(s) ? Number(s) : WORDS.indexOf(s);

/** Exact forms only: page N, number M or page N number M, with an optional final period.
 * N and M are decimal integers 1-1000 or the words one through twenty. Case and outer space do not matter.
 */
export function parseWorkbookReference(text: unknown): { page: number; question: number } | null {
  if (typeof text !== "string" || text.length > 100) return null;
  const match = /^page ([a-z]+|[1-9][0-9]{0,3}),? number ([a-z]+|[1-9][0-9]{0,3})\.?$/.exec(text.trim().toLowerCase());
  if (!match) return null;
  const page = numberOf(match[1]), question = numberOf(match[2]);
  return page >= 1 && page <= 1000 && question >= 1 && question <= 1000 ? { page, question } : null;
}

/** Family selection reads only summaries and page existence before the one requested package (#677). */
export interface FamilyWorkbookReader {
  books: Pick<WorkbookStore, "childWorkbooks" | "question">;
  pageExists(workbookId: string, page: number): Promise<boolean>;
  /** Workbook v2 answer rows (UNI-393): the authority for a v2 book's printed question. */
  v2: V2ItemReader;
}
/** `v2` is set for a Workbook v2 book: its printed answer row, which the package copy matches. */
export type FamilyWorkbookSelection = { ok: true; ref: WorkbookQuestionRef; package: QuestionPackage; v2?: V2Item } |
  { ok: false; error: "not_found" | "invalid_question" | "reference_again" | "held"; say: string };


/** The authenticated desk supplies the parent and child. No request field can replace them. */
export async function familyWorkbookIsShipped(parent: string, child: string, workbook: string, reader: FamilyWorkbookReader): Promise<boolean> {
  if (![parent, child, workbook].every(isUuid)) return false;
  return (await reader.books.childWorkbooks(child)).some(b => b.id === workbook && b.parentId === parent && b.childId === child && b.status === "shipped");
}

/**
 * Maya can teach this package: it checks, and a session takes it without a hold. The admin selector, family selection
 * and the voice desk use it for v2 questions, so a question Maya would only hold inside a session never starts one.
 */
export function mayaTeaches(pkg: QuestionPackage): boolean {
  const checked = checkQuestionPackage(pkg);
  return checked.ok && Boolean(createSession({ callId: "selection-check", package: teachingPackage(checked.package) }).package);
}

export async function selectFamilyWorkbookQuestion(parent: string, child: string, input: Omit<WorkbookSelectionInput, "childId">, reader: FamilyWorkbookReader): Promise<FamilyWorkbookSelection> {
  const refuseFamily = (error: "not_found" | "invalid_question" | "reference_again" | "held", say = WORKBOOK_REFERENCE_REFUSED): FamilyWorkbookSelection => ({ ok: false, error, say });
  const typed = input.reference !== undefined;
  const at = typed ? parseWorkbookReference(input.reference) : { page: input.page, question: input.question };
  if ((typed && (input.page !== undefined || input.question !== undefined)) || !at ||
    !Number.isInteger(at.page) || !Number.isInteger(at.question) || Number(at.page) < 1 || Number(at.page) > 1000 || Number(at.question) < 1 || Number(at.question) > 1000) return refuseFamily("reference_again", WORKBOOK_REFERENCE_AGAIN);
  if (!isUuid(input.workbookId)) return refuseFamily("not_found");
  const workbookId = input.workbookId.toLowerCase();
  if (!await familyWorkbookIsShipped(parent, child, workbookId, reader)) return refuseFamily("not_found");
  if (!await reader.pageExists(workbookId, Number(at.page))) return refuseFamily("not_found", `Page ${at.page} is not in this workbook.`);
  const ref: WorkbookQuestionRef = { source: "workbook", workbookId, page: Number(at.page), question: Number(at.question) };
  const found = await reader.books.question(ref);
  if (found.status !== "found") return refuseFamily("invalid_question", `Page ${at.page} has no available number ${at.question}.`);
  const checked = checkQuestionPackage(found.package);
  const pkg = checked.ok || checked.status === "not-checked" ? checked.package : null;
  if (!pkg || pkg.ref.source !== "workbook" || pkg.ref.workbookId !== workbookId || pkg.ref.page !== ref.page || pkg.ref.question !== ref.question) return refuseFamily("invalid_question");
  // A v2 book's printed question is its answer row at the book's printed revision (UNI-393). A missing, stale or damaged
  // row refuses with the same words as a missing question, so no other family's or revision's state is told.
  const v2 = await resolveV2Question(reader.v2, { parent, child, workbook: workbookId, page: ref.page, question: ref.question }, pkg);
  if (v2.kind === "refused") return refuseFamily("invalid_question");
  // A v2 question Maya cannot teach yet (several answer areas, until UNI-394) is confirmed and held with the approved
  // lines (D-327), before any session. A v1 package that does not check is refused as before.
  if (!checked.ok && v2.kind !== "v2") return refuseFamily("invalid_question");
  // Selection may have waited for storage. A book taken out of shipment in that interval cannot start teaching.
  if (!await familyWorkbookIsShipped(parent, child, workbookId, reader)) return refuseFamily("not_found");
  if (!checked.ok) return refuseFamily("held", v2HeldLine((v2 as Extract<typeof v2, { kind: "v2" }>).item));
  // A checked v2 question Maya cannot teach yet (a fraction product in a story) is held the same way, before any session.
  if (v2.kind === "v2" && !mayaTeaches(checked.package)) return refuseFamily("held", v2HeldLine(v2.item));
  // Valid but unsupported v1 packages reach the controller's D-279 held path. It invents no alternate question.
  const item = v2.kind === "v2" ? v2.item : undefined;
  return { ok: true, ref, package: checked.package, ...(item ? { v2: item } : {}) };
}

export interface WorkbookSelectionInput {
  childId: unknown;
  workbookId: unknown;
  reference?: unknown;
  /** A tap submits only the printed numbers. It never submits a package or pixel coordinates. */
  page?: unknown;
  question?: unknown;
}

export interface WorkbookSelectionReader {
  child(id: string): Promise<{ parentId: string; firstName: string | null; grade?: number } | null>;
  isTestFamily(parentId: string): Promise<boolean>;
  books: Pick<WorkbookStore, "childWorkbooks" | "page" | "question">;
  /** Workbook v2 answer rows (UNI-393). */
  v2: V2ItemReader;
}

type WorkbookRefusal = { ok: false; error: "reference_again" | "reference_refused" | "not_test_family"; say: string };
export type WorkbookSelection = { ok: true; parentId: string; childId: string; childName: string | null; grade?: number; ref: WorkbookQuestionRef; package: QuestionPackage; v2?: V2Item } | WorkbookRefusal;
const refuse = (say = WORKBOOK_REFERENCE_REFUSED, error: WorkbookRefusal["error"] = "reference_refused"): WorkbookRefusal => ({ ok: false, error, say });

/** Also authorizes the short microphone connection. This reads summaries, never question packages. */
export async function workbookSelectionContext(input: Pick<WorkbookSelectionInput, "childId" | "workbookId">, reader: WorkbookSelectionReader) {
  if (!isUuid(input.childId) || !isUuid(input.workbookId)) return refuse();
  const childId = input.childId.toLowerCase(), workbookId = input.workbookId.toLowerCase();
  const child = await reader.child(childId);
  if (!child) return refuse();
  const book = (await reader.books.childWorkbooks(childId)).find(b => b.id === workbookId);
  // Check ownership before reporting any workbook state, including its print status.
  if (!book || book.childId !== childId || book.parentId !== child.parentId) return refuse();
  if (!await reader.isTestFamily(child.parentId)) return refuse("Only test families can start a Maya session.", "not_test_family");
  if (!["printed", "shipped"].includes(book.status) || !book.printedAt) return refuse(WORKBOOK_NOT_PRINTED);
  return { ok: true as const, book, childId, childName: child.firstName, parentId: child.parentId, grade: child.grade };
}

export async function selectWorkbookQuestion(input: WorkbookSelectionInput, reader: WorkbookSelectionReader): Promise<WorkbookSelection> {
  if (!isUuid(input.childId) || !isUuid(input.workbookId)) return refuse();
  // Ambiguous requests cannot silently prefer one reference over another.
  const typed = input.reference !== undefined;
  const at = typed ? parseWorkbookReference(input.reference) : { page: input.page, question: input.question };
  if ((typed && (input.page !== undefined || input.question !== undefined)) || !at ||
    !Number.isInteger(at.page) || !Number.isInteger(at.question) || Number(at.page) < 1 || Number(at.page) > 1000 || Number(at.question) < 1 || Number(at.question) > 1000) {
    return { ok: false, error: "reference_again", say: WORKBOOK_REFERENCE_AGAIN };
  }
  const context = await workbookSelectionContext(input, reader);
  if (!context.ok) return context;
  const { book, childId, childName, parentId, grade } = context;
  const workbookId = book.id;
  const page = await reader.books.page(book.id, Number(at.page));
  if (!page) return refuse(`Page ${at.page} is not in this workbook.`);
  if (!page.questions.some(q => q.number === at.question)) return refuse(`Page ${at.page} has no number ${at.question}.`);
  if (!page.image) return refuse(`Page ${at.page} has no saved image.`);
  const ref: WorkbookQuestionRef = { source: "workbook", workbookId, page: Number(at.page), question: Number(at.question) };
  const found = await reader.books.question(ref);
  if (found.status === "not-found") return refuse(`Page ${at.page} has no number ${at.question}.`);
  if (found.status !== "found") return refuse(`The saved content for page ${at.page}, number ${at.question} is not available.`);
  const checked = checkQuestionPackage(found.package);
  const pkg = checked.ok || checked.status === "not-checked" ? checked.package : null;
  if (!pkg) return refuse(`Page ${at.page}, number ${at.question} has invalid saved content.`);
  const saved = pkg.ref;
  if (saved.source !== "workbook" || saved.workbookId !== ref.workbookId || saved.page !== ref.page || saved.question !== ref.question) return refuse(`The saved content does not match page ${at.page}, number ${at.question}.`);
  const v2 = await resolveV2Question(reader.v2, { parent: parentId, child: childId, workbook: workbookId, page: ref.page, question: ref.question }, pkg);
  if (v2.kind === "refused") return refuse(v2.reason === "unprinted" ? WORKBOOK_NOT_PRINTED : v2.reason === "missing" ? WORKBOOK_REFERENCE_REFUSED :
    `The saved content for page ${at.page}, number ${at.question} does not match its printed answer.`);
  const item = v2.kind === "v2" ? v2.item : undefined;
  if (!checked.ok) return item ? refuse(`${v2Confirmation(item)} Maya cannot teach this question yet.`) : refuse(`Page ${at.page}, number ${at.question} has invalid saved content.`);
  if (!mayaTeaches(checked.package)) return refuse(item ? `${v2Confirmation(item)} Maya cannot teach this question yet.` : `Maya cannot teach page ${at.page}, number ${at.question} yet.`);
  return { ok: true, ref, package: checked.package, parentId, childId, childName, grade, ...(item ? { v2: item } : {}) };
}
