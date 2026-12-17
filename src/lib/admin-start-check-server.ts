import "server-only";
import type { Book } from "@/lib/admin-production";
import { foundNoLimit, withStartChecks, type StartCheck } from "@/lib/admin-start-check";
import { storedResult } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { childBooks, isRow, prepareAttempt } from "@/lib/workbook-v2-publish/prepare-reads";
import { prepareTest } from "@/lib/workbook-v2-publish/workbook-start";

// The reads behind the staff line. Call only for a signed-in admin: results have no reader but the service role. It only
// reads: no start is saved and no test is decided. A failure logs no row and no database message, and never breaks a page.

const CHILDREN = 100;
const PAGE = 500;
type Db = NonNullable<ReturnType<typeof adminClient>>;
interface Test { id: string; parent_id: string | null; result: unknown; committed_start: boolean | null; start_outcome: string | null }

function checkOf(result: unknown): StartCheck {
  try {
    const stored = storedResult(result);
    if (stored.status !== "early-sign") return null;
    const topicStates = isRow(result) ? result.topicStates : null;
    if (!Array.isArray(topicStates)) return "unread";
    return foundNoLimit({ ...stored, topicStates }) ? "check" : null;
  } catch { return "unread"; }
}

/**
 * The test a child's start comes from: the one that set the saved start (a later test never moves it), else the one
 * Prepare would use. Null when neither exists: staff or an older family's records set the start, or Prepare takes no test.
 */
async function startTest(db: Db, childId: string, tests: readonly Test[], saved: boolean): Promise<Test | null> {
  const set = tests.find((test) => test.committed_start === true);
  if (set || saved) return set ?? null;
  const found = await prepareTest(tests.flatMap(prepareAttempt), () => {
    const parentId = tests[0].parent_id;
    if (!parentId) throw new Error("parent");
    return childBooks(db, childId, parentId);
  });
  return "test" in found ? tests.find((test) => test.id === found.test.id) ?? null : null;
}

export async function startChecks(childIds: readonly string[]): Promise<Map<string, StartCheck>> {
  const ids = [...new Set(childIds)], found = new Map<string, StartCheck>();
  if (!ids.length) return found;
  try {
    const db = adminClient(AbortSignal.timeout(5000));
    if (!db) throw new Error("client");
    const tests = new Map<string, Test[]>(), saved = new Set<string>();
    for (let i = 0; i < ids.length; i += CHILDREN) {
      const some = ids.slice(i, i + CHILDREN);
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from("child_bank_state").select("child_id").in("child_id", some).order("child_id").order("level_id").range(from, from + PAGE - 1);
        if (error || !data) throw new Error("read");
        for (const row of data) saved.add(row.child_id);
        if (data.length < PAGE) break;
      }
      // Oldest first, as Prepare reads them.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from("assessment_v2_attempts").select("id, child_id, parent_id, result, committed_start, start_outcome")
          .in("child_id", some).eq("status", "completed").order("completed_at").order("id").range(from, from + PAGE - 1);
        if (error || !data) throw new Error("read");
        for (const row of data) if (row.child_id) tests.set(row.child_id, [...(tests.get(row.child_id) ?? []), row]);
        if (data.length < PAGE) break;
      }
    }
    await Promise.all([...tests].map(async ([id, own]) => {
      const test = await startTest(db, id, own, saved.has(id));
      if (test) found.set(id, checkOf(test.result));
    }));
    return found;
  } catch {
    console.error("[admin] start check read failed");
    return new Map(ids.map((id) => [id, "unread"]));
  }
}

export const startCheck = async (childId: string): Promise<StartCheck> => (await startChecks([childId])).get(childId) ?? null;

export const booksWithStartChecks = async (books: Book[]): Promise<Book[]> =>
  withStartChecks(books, await startChecks(books.flatMap((book) => (book.stage === "none" ? [book.childId] : []))));
