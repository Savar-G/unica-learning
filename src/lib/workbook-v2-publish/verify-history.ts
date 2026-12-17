import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { pageContentFingerprint, printedRevision, storedPrintContract, type ScanManifest } from "@/lib/workbook-print-contract";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { allKeysetPages, BOOK_PAGE_ROWS, KeysetCountGrew, type RunPage } from "@/lib/workbook-v2-results/supabase-store";
import { answerFingerprint, itemAnswer, type AnswerMembership } from "./contract-writer";
import { planStoredBook, readSavedInput } from "./replay";
import type { IssuedBook } from "./printed-history";
import type { V2Storage } from "./types";

type PriorBook = IssuedBook & {
  parentId: string;
  inputHash: string | null;
  inputPath: string | null;
  engineVersion: string | null;
  pdfPath: string | null;
  pdfSha256: string | null;
  printManifest: ScanManifest | null;
};

const ISSUED_LIST_ATTEMPTS = 3;

export async function readIssuedBooks(db: SupabaseClient<Database>, childId: string, parentId: string): Promise<PriorBook[]> {
  const collect = () => allKeysetPages("issued books", (after: number | null) => {
    const query = db.from("workbooks").select("id, number, parent_id, printed_revision, pdf_path, pdf_sha256, print_manifest, input_hash, input_path, engine_version", { count: "exact" })
      .eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").order("number").limit(BOOK_PAGE_ROWS);
    return after === null ? query : query.gt("number", after);
  }, (row) => row.number, true);
  let rows: Awaited<ReturnType<typeof collect>>;
  for (let attempt = 1; ; attempt++) {
    try {
      rows = await collect();
      break;
    } catch (error) {
      if (!(error instanceof KeysetCountGrew) || attempt === ISSUED_LIST_ATTEMPTS) throw error;
    }
  }
  return rows.map((row) => ({
    workbookId: row.id, number: row.number, parentId: row.parent_id, printedRevision: row.printed_revision,
    pdfPath: row.pdf_path, pdfSha256: row.pdf_sha256, printManifest: row.print_manifest as ScanManifest | null,
    inputHash: row.input_hash, inputPath: row.input_path, engineVersion: row.engine_version,
  }));
}

const failed = (detail: string): never => { throw new Error(`v2 answer history: ${detail}`); };

function packageId(packageData: unknown): string {
  const { id } = (packageData ?? {}) as { id?: unknown };
  return typeof id === "string" && id ? id : failed("a printed question has no package id");
}

/** The plan of an issued book whose print contract has no item fingerprint, from its saved input. Exported for its tests. */
export async function legacyPlan(book: PriorBook, childId: string, files: V2Storage) {
  const { inputPath, parentId, workbookId, inputHash } = book;
  if (!inputHash || inputPath !== `${parentId}/${workbookId}/${inputHash}.json`) return failed("the legacy book has no saved input");
  const bytes = await files.get(inputPath);
  if (!bytes) return failed("the legacy book has no saved input");
  const saved = readSavedInput(JSON.parse(new TextDecoder().decode(bytes)));
  if (typeof saved === "string" || saved.book.bookId !== workbookId || saved.book.childId !== childId) return failed("the saved input belongs to another book");
  // An issued book is replanned as it was made, so a book of the native publisher is read with its sealed proof sides.
  const plan = planStoredBook(saved);
  if (!plan.ok || plan.inputHash !== inputHash) return failed("the saved input does not match the issued book");
  return plan;
}

/** Read one issued revision. The contract supplies membership for new books. Older contracts need their saved input. */
export async function verifiedAnswers(
  db: SupabaseClient<Database>, files: V2Storage, childId: string, book: PriorBook,
  read: RunPage,
): Promise<AnswerMembership[]> {
  const { workbookId, parentId } = book;
  if (!book.printedRevision) return failed("the issued book has no print revision");
  const readPages = allKeysetPages("issued pages", (after: number | null) => {
    const query = db.from("workbook_pages").select("id, page_number, day_label, page_type, qr_token, image_width, image_height, print_contract", { count: "exact" })
      .eq("workbook_id", workbookId).eq("parent_id", parentId).order("page_number").limit(BOOK_PAGE_ROWS);
    return after === null ? query : query.gt("page_number", after);
  }, (row) => row.page_number, true, read);
  const readSheets = allKeysetPages("issued sheets", (after: string | null) => {
    const query = db.from("workbook_sheets").select("id, sheet_id, attempt, front_page_number, back_page_number, snapshot_id", { count: "exact" })
      .eq("workbook_id", workbookId).eq("parent_id", parentId).eq("child_id", childId).order("id").limit(BOOK_PAGE_ROWS);
    return after === null ? query : query.gt("id", after);
  }, (row) => row.id, true, read);
  const readQuestions = allKeysetPages("issued questions", (after: string | null) => {
    const query = db.from("workbook_questions").select("id, page_id, question_number, package, box_x, box_y, box_width, box_height, regions, teaching", { count: "exact" })
      .eq("workbook_id", workbookId).eq("parent_id", parentId).order("id").limit(BOOK_PAGE_ROWS);
    return after === null ? query : query.gt("id", after);
  }, (row) => row.id, true, read);
  const readAnswers = allKeysetPages("answer history", (after: string | null) => {
    const query = db.from("workbook_item_answers")
      .select("id, page_id, printed_revision, item_id, sheet_id, row_id, attempt, page_number, question_number, shape, shape_version, params, question_id, phrasing_id, scenario_id, snapshot_id, engine_version", { count: "exact" })
      .eq("child_id", childId).eq("parent_id", parentId).eq("workbook_id", workbookId)
      .order("id").limit(BOOK_PAGE_ROWS);
    return after === null ? query : query.gt("id", after);
  }, (row) => row.id, true, read);

  const streams = [readPages, readSheets, readQuestions, readAnswers] as const;
  const [pages, sheets, questions, answers] = await Promise.all(streams).catch(async (error: unknown) => {
    await Promise.allSettled(streams);
    throw error;
  });

  const pageById = new Map(pages.map((p) => [p.id, p]));
  const uniqueItems = new Set(answers.map((a) => a.item_id));
  const sideByPage = new Map<number, { sheet: typeof sheets[number]; side: "front" | "back" }>(sheets.flatMap((s) => [
    [s.front_page_number, { sheet: s, side: "front" }], [s.back_page_number, { sheet: s, side: "back" }],
  ] as const));
  if (pages.length === 0 || pages.length !== sheets.length * 2 || pages.length !== sideByPage.size || uniqueItems.size !== answers.length || answers.length !== questions.length) {
    return failed("the issued pages, sheets or answers are incomplete");
  }
  const printQuestions = new Map<string, typeof questions>();
  for (const q of questions) {
    if (!pageById.has(q.page_id)) return failed("a printed question has no page");
    const own = printQuestions.get(q.page_id) ?? [];
    own.push(q);
    printQuestions.set(q.page_id, own);
  }
  const byPage = new Map<string, AnswerMembership[]>();
  for (const a of answers) {
    const page = pageById.get(a.page_id);
    const placed = sideByPage.get(a.page_number);
    if (!page || page.page_number !== a.page_number || a.printed_revision !== book.printedRevision || !placed) return failed("an answer belongs to another page or revision");
    const { sheet, side } = placed;
    if (a.snapshot_id !== sheet.snapshot_id || a.engine_version !== book.engineVersion || a.sheet_id !== sheet.sheet_id || a.attempt !== sheet.attempt
      || a.item_id !== `${sheet.sheet_id}/${sheet.attempt}/${side}/${a.question_number}`) return failed("an answer does not match its issued sheet");
    const own = byPage.get(page.id) ?? [];
    own.push({ pageNumber: a.page_number, itemId: a.item_id, questionNumber: a.question_number, snapshotId: a.snapshot_id,
      sheetId: a.sheet_id, rowId: a.row_id, attempt: a.attempt, questionId: a.question_id, phrasingId: a.phrasing_id,
      scenarioId: a.scenario_id, engineVersion: a.engine_version, shape: a.shape, shapeVersion: a.shape_version, params: a.params });
    byPage.set(page.id, own);
  }

  const revisionPages = [];
  const verified = [];
  let legacy: Awaited<ReturnType<typeof legacyPlan>> | undefined;
  for (const page of pages) {
    const { page_number: number, qr_token: qrToken } = page;
    const placed = sideByPage.get(number);
    const image = page.image_width && page.image_height ? { width: page.image_width, height: page.image_height } : null;
    const contract = storedPrintContract(page.print_contract, { workbookId, page: number, image });
    if (!placed || !contract || contract.label !== `${placed.sheet.sheet_id}/${placed.sheet.attempt}/${placed.side}`) return failed("a print contract does not match its issued page");
    const printed = (printQuestions.get(page.id) ?? []).sort((a, b) => a.question_number - b.question_number);
    const own = (byPage.get(page.id) ?? []).sort((a, b) => a.questionNumber - b.questionNumber);
    if (own.length !== printed.length || own.some((a, i) => a.questionNumber !== printed[i].question_number || packageId(printed[i].package) !== `v2:${a.itemId}`)) return failed("an answer does not match its issued question position");

    const fingerprint = answerFingerprint(own);
    if (contract.fingerprints.items !== undefined) {
      if (contract.fingerprints.items !== fingerprint) return failed("the answers disagree with the printed membership");
    } else {
      legacy ??= await read(() => legacyPlan(book, childId, files));
      const model = legacy.pages[number - 1];
      if (!model || model.id !== contract.label || !book.engineVersion) return failed("the saved input does not match the issued page");
      const expected = legacy.items.filter((item) => item.id.startsWith(`${model.id}/`))
        .map((item) => itemAnswer(item, number, model.attempt, legacy!.snapshot.id, book.engineVersion!)).sort((a, b) => a.questionNumber - b.questionNumber);
      const content = pageContentFingerprint({
        number, dayLabel: page.day_label, type: page.page_type, qrToken,
        questions: printed.map((q) => ({ number: q.question_number, package: q.package })),
        content: { model: model.id, template: model.template },
      });
      const promptsMatch = expected.every((answer, i) => {
        const { text } = (printed[i]?.package ?? {}) as { text?: unknown };
        return text === answer.prompt;
      });
      if (!promptsMatch || answerFingerprint(expected) !== fingerprint || content !== contract.fingerprints.content) return failed("the saved input or answers disagree with the printed page");
    }
    verified.push(...own);
    revisionPages.push({ number, qrToken, printContract: contract, questions: printed.map((q) => ({
      number: q.question_number, package: { id: packageId(q.package) },
      box: { x: q.box_x, y: q.box_y, width: q.box_width, height: q.box_height },
      regions: q.regions, teaching: q.teaching,
    })) });
  }
  if (legacy && (legacy.pages.length !== pages.length || canonicalJson(legacy.items.map((i) => i.id).sort()) !== canonicalJson([...uniqueItems].sort()))) {
    return failed("the saved input does not match the issued book's membership");
  }
  const revision = printedRevision({ id: workbookId, pdfPath: book.pdfPath, pdfSha256: book.pdfSha256, printManifest: book.printManifest, pages: revisionPages as Parameters<typeof printedRevision>[0]["pages"] });
  if (!revision || revision !== book.printedRevision) return failed("the issued print revision does not match");
  return verified;
}
