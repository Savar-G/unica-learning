import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database, type Tables } from "@/lib/database";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import { QUESTION_PACKAGE_VERSION } from "@/lib/question-package";
import {
  isQrToken,
  isUuid,
  renderingProblem,
  storedContent,
  storedQuestion,
  workbookProblem,
  WORKBOOK_FILES_BUCKET,
  type StoredQuestion,
  type WorkbookFiles,
  type WorkbookPage,
  type WorkbookStore,
  type WorkbookSummary,
  type WorkbookWrite,
} from "@/lib/workbook-content";
import { storedPrintContract, type ScanManifest } from "@/lib/workbook-print-contract";

type BookRow = Tables<"workbooks">;
type PageRow = Tables<"workbook_pages">;
type QuestionRow = Tables<"workbook_questions">;

const BOOK_COLUMNS = "id, created_at, parent_id, child_id, number, levels, level_name, generator, status, pdf_path, profile_build, approved_at, printed_at, shipped_at, pdf_sha256, print_manifest, printed_revision";
const PAGE_COLUMNS = "id, page_number, day_label, page_type, image_path, image_width, image_height, qr_token, print_contract";
const QUESTION_COLUMNS = "page_id, question_number, schema_version, package, box_x, box_y, box_width, box_height, regions, teaching";

function summary(r: Pick<BookRow, "id" | "created_at" | "parent_id" | "child_id" | "number" | "levels" | "level_name" | "status" | "pdf_path" | "profile_build" | "approved_at" | "printed_at" | "shipped_at"> & { generator?: string | null }): WorkbookSummary {
  return {
    id: r.id, parentId: r.parent_id, childId: r.child_id, number: r.number, levels: r.levels, ...(r.level_name ? { levelName: r.level_name } : {}),
    ...(r.generator === "v2" ? { generator: "v2" as const } : {}),
    status: r.status, pdfPath: r.pdf_path, profileBuild: r.profile_build,
    // External (PostgreSQL / PostgREST): formats UTC timestamptz with +00:00 instead of Z, requiring ISO UTC normalization.
    createdAt: new Date(r.created_at).toISOString(),
    approvedAt: r.approved_at && new Date(r.approved_at).toISOString(),
    printedAt: r.printed_at && new Date(r.printed_at).toISOString(),
    shippedAt: r.shipped_at && new Date(r.shipped_at).toISOString(),
  };
}

type QuestionFields = Pick<QuestionRow, "question_number" | "schema_version" | "package" | "box_x" | "box_y" | "box_width" | "box_height" | "regions" | "teaching">;

const stored = (q: QuestionFields): StoredQuestion => ({
  number: q.question_number, box: { x: q.box_x, y: q.box_y, width: q.box_width, height: q.box_height }, schemaVersion: q.schema_version, package: q.package, regions: q.regions, teaching: q.teaching,
});

function writeAnswer(data: unknown): WorkbookWrite {
  const a = data as { status?: unknown; workbookId?: unknown; reason?: unknown } | null;
  if (a?.status === "written" && typeof a.workbookId === "string") return { status: "written", workbookId: a.workbookId };
  if (a?.status === "refused" && typeof a.reason === "string") return { status: "refused", reason: a.reason };
  throw new Error("workbook write: unexpected answer");
}

function page(workbookId: string, p: Pick<PageRow, "page_number" | "day_label" | "page_type" | "image_path" | "image_width" | "image_height" | "qr_token" | "print_contract">,
  questions: QuestionFields[]): WorkbookPage {
  const image = p.image_path !== null && p.image_width !== null && p.image_height !== null ? { path: p.image_path, width: p.image_width, height: p.image_height } : null;
  return {
    number: p.page_number, dayLabel: p.day_label, type: p.page_type, image,
    qrToken: p.qr_token,
    questions: questions.map((q) => storedQuestion(stored(q), { source: "workbook", workbookId, page: p.page_number, question: q.question_number }, image)),
    printContract: p.print_contract === null ? null : storedPrintContract(p.print_contract, { workbookId, page: p.page_number, image }),
  };
}

// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
export async function workbookStandardsFor(db: SupabaseClient<Database>, parentId: string, workbookId: string): Promise<string[]> {
  const rows = await readCountedPages((from, to) => db.from("workbook_questions").select("standard:package->skill->>standard", { count: "exact" })
    .eq("parent_id", parentId).eq("workbook_id", workbookId).order("id").range(from, to));
  return [...new Set(rows.flatMap(row => row.standard ?? []))];
}

const byNumber = (a: { question_number: number }, b: { question_number: number }) => a.question_number - b.question_number;

export async function workbookAnswerDay(db: SupabaseClient<Database>, parent: string, id: string, day: string) {
  if (!day || day.length > 40 || day.includes("\0")) return "fallback";
  const [book, index, pages] = await Promise.all([
    db.from("workbooks").select(BOOK_COLUMNS).eq("id", id).eq("parent_id", parent).maybeSingle(),
    readCountedPages((from, to) => db.from("workbook_pages")
      .select("id, number:page_number, dayLabel:day_label, questions:workbook_questions(number:question_number), totals:workbook_questions(count)", { count: "exact" })
      .eq("workbook_id", id).eq("parent_id", parent).order("page_number").range(from, to)),
    readCountedPages((from, to) => db.from("workbook_pages")
      .select(`${PAGE_COLUMNS}, workbook_questions(${QUESTION_COLUMNS})`, { count: "exact" })
      .eq("workbook_id", id).eq("parent_id", parent).eq("day_label", day).order("page_number").range(from, to)),
  ]).catch((e: Error) => { throw new Error(`workbook load: ${e.message}`); });
  if (book.error) throw new Error(`workbook load: ${book.error.message}`);
  if (!book.data) return null;
  const selected = index.filter(p => p.dayLabel === day);
  if (index.some(p => (p.dayLabel !== null && typeof p.dayLabel !== "string")
    || !Array.isArray(p.questions) || p.totals?.[0]?.count !== p.questions.length)
    || !selected.some(p => p.questions.length) || selected.length !== pages.length) return "fallback";
  for (const [i, p] of pages.entries()) {
    const expected = selected[i];
    const numbers = new Set(expected.questions.map(q => q.number));
    if (p.id !== expected.id || p.page_number !== expected.number || p.day_label !== day
      || !Array.isArray(p.workbook_questions) || p.workbook_questions.length !== numbers.size
      || p.workbook_questions.some(q => q.page_id !== p.id || !numbers.delete(q.question_number))) return "fallback";
  }
  return { ...summary(book.data), index, pages: pages.map(p => page(id, p, p.workbook_questions)) };
}

export function workbookStore(db: SupabaseClient<Database>): WorkbookStore {
  const questionsOf = (workbookId: string) =>
    readCountedPages((from, to) => db.from("workbook_questions").select(`id, ${QUESTION_COLUMNS}`, { count: "exact" }).eq("workbook_id", workbookId).order("id", { ascending: true }).range(from, to))
      .then((rows) => rows.sort(byNumber));
  return {
    async write(input) {
      const problem = workbookProblem(input);
      if (problem) return { status: "refused", reason: problem };
      const { data, error } = await db.rpc("write_workbook", { p_workbook: toJson(input), p_schema_version: QUESTION_PACKAGE_VERSION });
      if (error) throw new Error(`workbook write: ${error.message}`);
      return writeAnswer(data);
    },

    async saveRendering(rendering) {
      const problem = renderingProblem(rendering);
      if (problem) return { status: "refused", reason: problem };
      const { data, error } = await db.rpc("save_workbook_rendering", { p_rendering: toJson(rendering) });
      if (error) throw new Error(`workbook rendering save: ${error.message}`);
      return writeAnswer(data);
    },

    async workbook(id) {
      if (!isUuid(id)) return null;
      const [book, pages, questions] = await Promise.all([
        db.from("workbooks").select(BOOK_COLUMNS).eq("id", id).maybeSingle(),
        readCountedPages((from, to) => db.from("workbook_pages").select(PAGE_COLUMNS, { count: "exact" })
          .eq("workbook_id", id).order("page_number").range(from, to))
          .catch((e: Error) => { throw new Error(`workbook load: ${e.message}`); }),
        questionsOf(id).catch((e: Error) => { throw new Error(`workbook load: ${e.message}`); }),
      ]);
      if (book.error) throw new Error(`workbook load: ${book.error.message}`);
      if (!book.data) return null;
      const onPage = new Map<string, typeof questions>();
      for (const q of questions) {
        const list = onPage.get(q.page_id);
        if (list) list.push(q);
        else onPage.set(q.page_id, [q]);
      }
      return {
        ...summary(book.data),
        pdfSha256: book.data.pdf_sha256,
        printManifest: book.data.print_manifest as ScanManifest | null,
        printedRevision: book.data.printed_revision,
        pages: pages.map((p) => page(id, p, onPage.get(p.id) ?? [])),
      };
    },

    async shipment({ workbookId, parentId, childId }) {
      if (![workbookId, parentId, childId].every(isUuid)) return null;
      const { data, error } = await db.from("workbooks").select("id, parent_id, child_id, status")
        .eq("id", workbookId).eq("parent_id", parentId).eq("child_id", childId).maybeSingle();
      if (error) throw new Error(`workbook shipment load: ${error.message}`);
      return data && { workbookId: data.id, parentId: data.parent_id, childId: data.child_id, status: data.status };
    },

    async childWorkbooks(childId) {
      if (!isUuid(childId)) return [];
      const { data, error } = await db.from("workbooks").select(BOOK_COLUMNS).eq("child_id", childId).order("number", { ascending: false });
      if (error) throw new Error(`child workbooks load: ${error.message}`);
      return data.map(summary);
    },

    async page(workbookId, pageNumber) {
      if (!isUuid(workbookId) || !Number.isInteger(pageNumber)) return null;
      const { data: p, error } = await db.from("workbook_pages").select(PAGE_COLUMNS).eq("workbook_id", workbookId).eq("page_number", pageNumber).maybeSingle();
      if (error) throw new Error(`workbook page load: ${error.message}`);
      if (!p) return null;
      const questions = await readCountedPages((from, to) => db.from("workbook_questions").select(QUESTION_COLUMNS, { count: "exact" })
        .eq("workbook_id", workbookId).eq("page_id", p.id).order("question_number").range(from, to))
        .catch((e: Error) => { throw new Error(`workbook page load: ${e.message}`); });
      return page(workbookId, p, questions);
    },

    async pageIndex(workbookId) {
      if (!isUuid(workbookId)) return [];
      const pages = await readCountedPages((from, to) => db.from("workbook_pages")
        .select("page_number, questions:workbook_questions(count)", { count: "exact" })
        .eq("workbook_id", workbookId).order("page_number").range(from, to))
        .catch((e: Error) => { throw new Error(`workbook page index load: ${e.message}`); });
      return pages.map(({ page_number, questions }) => {
        const count = questions?.[0]?.count;
        if (!Array.isArray(questions) || questions.length !== 1 || !Number.isSafeInteger(count) || count < 0) {
          throw new Error("workbook page index load: invalid question count");
        }
        return { number: page_number, questions: count };
      });
    },

    async question(ref) {
      if (!isUuid(ref.workbookId) || !Number.isInteger(ref.page) || !Number.isInteger(ref.question)) return { status: "not-found" };
      const { data: p, error } = await db.from("workbook_pages").select("id").eq("workbook_id", ref.workbookId).eq("page_number", ref.page).maybeSingle();
      if (error) throw new Error(`workbook question load: ${error.message}`);
      if (!p) return { status: "not-found" };
      const { data: q, error: qError } = await db.from("workbook_questions").select(QUESTION_COLUMNS)
        .eq("page_id", p.id).eq("question_number", ref.question).maybeSingle();
      if (qError) throw new Error(`workbook question load: ${qError.message}`);
      if (!q) return { status: "not-found" };
      return storedContent(stored(q), ref);
    },

    async pageByToken(token) {
      if (!isQrToken(token)) return null;
      const { data: p, error } = await db.from("workbook_pages").select("workbook_id, page_number").eq("qr_token", token).maybeSingle();
      if (error) throw new Error(`workbook page token load: ${error.message}`);
      if (!p) return null;
      const { data: book, error: bookError } = await db.from("workbooks").select(BOOK_COLUMNS).eq("id", p.workbook_id).maybeSingle();
      if (bookError) throw new Error(`workbook page token load: ${bookError.message}`);
      return book ? { workbook: summary(book), page: p.page_number } : null;
    },
  };
}

export function workbookFiles(db: SupabaseClient<Database>): WorkbookFiles {
  const bucket = () => db.storage.from(WORKBOOK_FILES_BUCKET);
  return {
    async put(file) {
      const { error } = await bucket().upload(file.path, file.bytes, { contentType: file.contentType, upsert: false });
      if (error) throw new Error(`workbook file upload: ${error.message}`);
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket().remove(paths);
      if (error) throw new Error(`workbook file removal: ${error.message}`);
    },
  };
}
