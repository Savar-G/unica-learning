import "server-only";
import type { Book } from "@/lib/admin-production";
import { foundNoLimit, withStartChecks, type StartCheck } from "@/lib/admin-start-check";
import { storedResult } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { allRows, childBooks, childrenWithReservedBook, isRow, prepareAttempt } from "@/lib/workbook-v2-publish/prepare-reads";
import { prepareTest } from "@/lib/workbook-v2-publish/workbook-start";

// The reads behind the staff line. Call only for a signed-in admin: results have no reader but the service role. It only
// reads: no start is saved and no test is decided. A failure logs no row and no database message, and never breaks a page.

const CHILDREN = 100;
type Db = NonNullable<ReturnType<typeof adminClient>>;
interface Child { id: string; parentId: string; saved: boolean; tests: Test[] }
interface Test { id: string; result: unknown; committed_start: boolean | null; start_outcome: string | null }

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
async function startTest(db: Db, { id, parentId, saved, tests }: Child): Promise<Test | null> {
  const set = tests.find((test) => test.committed_start === true);
  if (set || saved) return set ?? null;
  const found = await prepareTest(tests.flatMap(prepareAttempt), () => childBooks(db, id, parentId));
  return "test" in found ? tests.find((test) => test.id === found.test.id) ?? null : null;
}

/** These children with no v2 workbook reserved yet, and their finished tests under their current parent, oldest first. */
async function readChildren(db: Db, ids: string[]): Promise<Child[]> {
  const [children, states, tests, reserved] = await Promise.all([
    allRows((from, to) => db.from("children").select("id, parent_id").in("id", ids).order("id").range(from, to)),
    allRows((from, to) => db.from("child_bank_state").select("child_id, parent_id").in("child_id", ids).order("child_id").order("level_id").range(from, to)),
    allRows((from, to) => db.from("assessment_v2_attempts").select("id, child_id, parent_id, result, committed_start, start_outcome")
      .in("child_id", ids).eq("status", "completed").order("completed_at").order("id").range(from, to)),
    childrenWithReservedBook(db, ids),
  ]);
  return children.filter(({ id }) => !reserved.has(id)).map(({ id, parent_id: parentId }) => {
    const own = (row: { child_id: string | null; parent_id: string | null }) => row.child_id === id && row.parent_id === parentId;
    return { id, parentId, saved: states.some(own), tests: tests.filter(own) };
  });
}

export async function startChecks(childIds: readonly string[]): Promise<Map<string, StartCheck>> {
  const ids = [...new Set(childIds)], found = new Map<string, StartCheck>();
  if (!ids.length) return found;
  try {
    const db = adminClient(AbortSignal.timeout(5000));
    if (!db) throw new Error("client");
    const children: Child[] = [];
    for (let i = 0; i < ids.length; i += CHILDREN) children.push(...await readChildren(db, ids.slice(i, i + CHILDREN)));
    await Promise.all(children.map(async (child) => {
      // One child whose test cannot be read never marks another child.
      const check = await startTest(db, child).then((test) => test && checkOf(test.result), () => "unread" as const);
      if (check) found.set(child.id, check);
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
