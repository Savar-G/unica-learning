import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { manifestProblem, pageContentFingerprint, printedRevision, storedPrintContract, type ScanManifest } from "@/lib/workbook-print-contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { allKeysetPages, BOOK_PAGE_ROWS, KeysetCountGrew, type RunPage } from "@/lib/workbook-v2-results/supabase-store";
import { answerFingerprint, itemAnswer, type AnswerMembership } from "./contract-writer";
import { planStoredBook, readSavedInput } from "./replay";
import { hasNativeProof, readNativeLayout, type NativeLayout } from "./native-layout";
import { pageLink } from "./input";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import type { IssuedBook } from "./printed-history";
import type { V2Storage } from "./types";

export type PriorBook = IssuedBook & {
  parentId: string;
  inputHash: string | null;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  inputPath: string | null;
  engineVersion: string | null;
  pdfPath: string | null;
  pdfSha256: string | null;
  printManifest: ScanManifest | null;
};

const ISSUED_LIST_ATTEMPTS = 3;

export async function readIssuedBooks(db: SupabaseClient<Database>, childId: string, parentId: string): Promise<PriorBook[]> {
  const collect = () => allKeysetPages("issued books", (after: number | null) => {
    const query = db.from("workbooks").select("id, number, parent_id, printed_revision, bank_snapshot_id, bank_snapshot_hash, pdf_path, pdf_sha256, print_manifest, input_hash, input_path, engine_version", { count: "exact" })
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
    snapshotId: row.bank_snapshot_id, snapshotHash: row.bank_snapshot_hash, inputHash: row.input_hash, inputPath: row.input_path, engineVersion: row.engine_version,
  }));
}

const failed = (detail: string): never => { throw new Error(`v2 answer history: ${detail}`); };

function packageId(packageData: unknown): string {
  const { id } = (packageData ?? {}) as { id?: unknown };
  return typeof id === "string" && id ? id : failed("a printed question has no package id");
}

async function savedHistoryInput(book: PriorBook, files: V2Storage): Promise<unknown> {
  const { inputPath, parentId, workbookId, inputHash } = book;
  if (!inputHash || inputPath !== `${parentId}/${workbookId}/${inputHash}.json`) return null;
  const bytes = await files.get(inputPath);
  return bytes ? JSON.parse(new TextDecoder().decode(bytes)) as unknown : null;
}

export async function readPrintReservation(db: SupabaseClient<Database>, book: PriorBook): Promise<{ digest: string; composed: boolean }> {
  const { data, error } = await db.from("workbook_v2_allocations").select("allocation")
    .eq("workbook_id", book.workbookId).eq("parent_id", book.parentId).eq("input_hash", book.inputHash ?? "")
    .eq("input_path", book.inputPath ?? "").maybeSingle();
  if (error) return failed(error.message);
  const allocation = data?.allocation;
  if (!isRecord(allocation)) return { digest: "", composed: false };
  return {
    digest: typeof allocation.inputDigest === "string" ? allocation.inputDigest : "",
    composed: isRecord(allocation.approval) && isRecord(allocation.approval.composition),
  };
}

function historyPlan(book: PriorBook, childId: string, raw: unknown) {
  if (raw === null) return failed("the legacy book has no saved input");
  const saved = readSavedInput(raw);
  if (typeof saved === "string" || saved.book.bookId !== book.workbookId || saved.book.childId !== childId) return failed("the saved input belongs to another book");
  const plan = planStoredBook(saved);
  if (!plan.ok || plan.inputHash !== book.inputHash) return failed("the saved input does not match the issued book");
  return plan;
}

export async function legacyPlan(book: PriorBook, childId: string, files: V2Storage) {
  return historyPlan(book, childId, await savedHistoryInput(book, files));
}

export async function verifiedAnswers(
  db: SupabaseClient<Database>, files: V2Storage, childId: string, book: PriorBook, read: RunPage,
): Promise<AnswerMembership[]> {
  let raw: unknown;
  let layout: NativeLayout | undefined;
  if (book.snapshotId && book.snapshotHash && book.inputHash) {
    const reservation = await read(() => readPrintReservation(db, book));
    if (reservation.composed) {
      raw = await read(() => savedHistoryInput(book, files));
      const saved = readSavedInput(raw);
      if (typeof saved === "string") return failed(saved);
      if (saved.book.bookId !== book.workbookId || saved.book.childId !== childId) return failed("the saved input belongs to another book");
      if (hasNativeProof(saved.snapshot)) {
        const native = readNativeLayout(raw, saved, { snapshotId: book.snapshotId, snapshotHash: book.snapshotHash, inputHash: book.inputHash }, reservation.digest);
        if (!native.ok) return failed(native.message);
        layout = native.layout;
      } else if (sha256(canonicalJson(raw)) !== reservation.digest) {
        return failed("the saved input and approval do not match the reserved input digest");
      }
    }
  }
  const verified = await verifyIssuedPrint(db, files, childId, book, read, layout, raw);
  if (layout) {
    const pdf = book.pdfPath && await read(() => files.get(book.pdfPath!));
    if (!pdf || sha256(pdf) !== book.pdfSha256) return failed("the issued PDF is missing or its hash differs");
  }
  return verified.answers;
}

export async function verifyIssuedPrint(
  db: SupabaseClient<Database>, files: V2Storage, childId: string, book: PriorBook, read: RunPage,
  layout?: NativeLayout, raw?: unknown,
): Promise<{ answers: AnswerMembership[]; imageHashes: string[] }> {
  const { workbookId, parentId } = book;
  if (layout && (layout.bookId !== workbookId || layout.childId !== childId)) return failed("the sealed layout belongs to another book");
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
      .select("id, page_id, printed_revision, item_id, sheet_id, row_id, attempt, page_number, question_number, shape, shape_version, params, question_id, phrasing_id, scenario_id, snapshot_id, engine_version, prompt, parts, answer_kind, answer_value, unit, accepted_forms, worked_steps, difficulty, item_hash", { count: "exact" })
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

  if (layout && (layout.pages.length !== pages.length || layout.items.length !== answers.length)) {
    return failed("the sealed layout disagrees with the issued page or answer count");
  }
  const answerRows = new Map(answers.map((answer) => [answer.item_id, answer]));
  const imageHashes: string[] = [];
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
    if (contract.fingerprints.items !== undefined && contract.fingerprints.items !== fingerprint) {
      return failed("the answers disagree with the printed membership");
    }
    if (layout || contract.fingerprints.items === undefined) {
      if (!layout) legacy ??= raw === undefined ? await read(() => legacyPlan(book, childId, files)) : historyPlan(book, childId, raw);
      const nativePage = layout?.pages[number - 1];
      const model = nativePage ?? legacy?.pages[number - 1];
      const snapshotId = (layout ?? legacy)?.snapshot.id;
      if (!model || model.id !== contract.label || !book.engineVersion || !snapshotId) return failed("the saved input does not match the issued page");
      if (nativePage && (placed.sheet.snapshot_id !== snapshotId || contract.layout?.side !== placed.side || pageLink(qrToken) !== nativePage.qr
          || contract.day !== nativePage.day || contract.pageOfDay !== nativePage.pageOfDay
          || page.day_label !== `Day ${nativePage.day}` || page.page_type !== "practice")) {
        return failed("the print contract disagrees with the sealed page position");
      }
      const items = nativePage?.items ?? legacy!.items.filter((item) => item.id.startsWith(`${model.id}/`));
      const expected = items.map((item) => itemAnswer(item, number, model.attempt, snapshotId, book.engineVersion!)).sort((a, b) => a.questionNumber - b.questionNumber);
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
      if (nativePage && expected.some((answer) => {
        const row = answerRows.get(answer.itemId);
        return !row || canonicalJson([row.prompt, row.parts, row.answer_kind, row.answer_value, row.unit, row.accepted_forms, row.worked_steps, row.difficulty, row.item_hash])
          !== canonicalJson([answer.prompt, answer.parts, answer.answerKind, answer.answerValue, answer.unit, answer.acceptedForms, answer.workedSteps, answer.difficulty, answer.itemHash]);
      })) return failed("an issued answer differs from its sealed question and answer proof");
    }
    imageHashes.push(contract.fingerprints.image);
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
  if (layout) {
    const manifest = book.printManifest;
    const problem = manifestProblem(manifest, pages.map((page) => ({
      number: page.page_number, type: page.page_type, dayLabel: page.day_label, questions: printQuestions.get(page.id) ?? [],
    })));
    if (problem || manifest?.curriculum.key !== "workbook-v2" || manifest.curriculum.version !== layout.snapshot.id ||
        manifest.days.flatMap((day) => day.pages).length !== layout.pages.length) return failed(problem ?? "the scan manifest disagrees with the sealed book");
  }
  const revision = printedRevision({ id: workbookId, pdfPath: book.pdfPath, pdfSha256: book.pdfSha256, printManifest: book.printManifest, pages: revisionPages as Parameters<typeof printedRevision>[0]["pages"] });
  if (!revision || revision !== book.printedRevision) return failed("the issued print revision does not match");
  return { answers: verified, imageHashes };
}
