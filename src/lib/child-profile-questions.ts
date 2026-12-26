import type { SupabaseClient } from "@supabase/supabase-js";
import { readAssessmentTest } from "@/lib/assessment-questions";
import type { QuestionReader } from "@/lib/child-profile-ai";
import type { Database } from "@/lib/database";
import type { QuestionLookup, QuestionPackage, WorkbookQuestionRef } from "@/lib/question-package";
import { lookupStoredQuestion } from "@/lib/question-package-assessment";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import { isUuid, storedContent } from "@/lib/workbook-content";

const READS_AT_ONCE = 20;
// External (PostgREST): GET filters go in the URL, one UUID clause per page plus up to 200 question numbers.
const PAGES_PER_BATCH = 24;

function uniqueIndex<T, K>(rows: T[], key: (row: T) => K) {
  const index = new Map(rows.map((row) => [key(row), row]));
  if (index.size !== rows.length) throw new Error("JSON object requested, multiple (or no) rows returned");
  return index;
}

async function workbookQuestions(db: SupabaseClient<Database>, workbookId: string, batch: [number, WorkbookQuestionRef[]][]) {
  const pages = await readCountedPages((from, to) => db.from("workbook_pages")
    .select("id, page_number", { count: "exact" }).eq("workbook_id", workbookId)
    .in("page_number", batch.map(([number]) => number)).order("id").range(from, to));
  const byNumber = uniqueIndex(pages, (p) => p.page_number);
  const filters = batch.flatMap(([number, refs]) => {
    const page = byNumber.get(number);
    if (!page) return [];
    if (!isUuid(page.id)) throw new Error("invalid workbook page id");
    return [`and(page_id.eq.${page.id},question_number.in.(${refs.map((r) => r.question).join(",")}))`];
  });
  if (!filters.length) return [];
  const rows = await readCountedPages((from, to) => db.from("workbook_questions")
    .select("page_id, question_number, schema_version, package", { count: "exact" }).eq("workbook_id", workbookId)
    .or(filters.join(",")).order("id").range(from, to));
  const questions = uniqueIndex(rows, (q) => `${q.page_id}:${q.question_number}`);
  return batch.flatMap(([number, refs]) => {
    const page = byNumber.get(number);
    if (!page) return [];
    return refs.flatMap((ref) => {
      const q = questions.get(`${page.id}:${ref.question}`);
      return q ? [storedContent({ schemaVersion: q.schema_version, package: q.package }, ref)] : [];
    });
  });
}

export function childProfileQuestionReader(db: SupabaseClient<Database>): QuestionReader {
  return async (refs) => {
    const reads: (() => Promise<QuestionLookup[]>)[] = [];
    const tests = Map.groupBy(refs.filter((r) => r.source === "assessment"), (r) => r.assessmentId);
    for (const [id, questions] of tests) {
      reads.push(async () => {
        const test = await readAssessmentTest(db, id);
        return questions.map((ref) => lookupStoredQuestion(ref, test));
      });
    }
    const books = Map.groupBy(refs.filter((r) => r.source === "workbook"), (r) => r.workbookId);
    for (const [id, questions] of books) {
      if (!isUuid(id)) continue;
      const valid = questions.filter((r) => Number.isInteger(r.page) && Number.isInteger(r.question));
      const pages = [...Map.groupBy(valid, (r) => r.page)];
      for (let i = 0; i < pages.length; i += PAGES_PER_BATCH) {
        const batch = pages.slice(i, i + PAGES_PER_BATCH);
        reads.push(() => workbookQuestions(db, id, batch).catch((e: Error) => {
          throw new Error(`workbook question load: ${e.message}`);
        }));
      }
    }
    const packages: QuestionPackage[] = [];
    for (let i = 0; i < reads.length; i += READS_AT_ONCE) {
      const results = await Promise.all(reads.slice(i, i + READS_AT_ONCE).map((read) => read()));
      for (const result of results.flat()) if (result.status === "found") packages.push(result.package);
    }
    return packages;
  };
}
