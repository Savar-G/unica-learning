import "server-only";
import type { Book } from "@/lib/admin-production";
import { foundNoLimit, withStartChecks, type StartCheck } from "@/lib/admin-start-check";
import { lowerPlacement, storedResult } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { isV2Family } from "@/lib/workbook-v2-family";
import { v2NextBookEnabled } from "@/lib/workbook-v2-publish/next-book-claims";
import { allRows, childBooks, childrenWithReservedBook, isRow, orderPrepareAttempts, prepareAttempt, PREPARE_ATTEMPT_LIMIT } from "@/lib/workbook-v2-publish/prepare-reads";
import { prepareTest } from "@/lib/workbook-v2-publish/workbook-start";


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

async function startTest(db: Db, { id, parentId, saved, tests }: Child): Promise<Test | "malformed" | null> {
  const set = tests.find((test) => test.committed_start === true);
  if (set || saved) return set ?? null;
  const attemptWindow = tests.slice(0, PREPARE_ATTEMPT_LIMIT);
  const attempts = attemptWindow.flatMap(prepareAttempt);
  // External (Product review): Prepare skips malformed attempts, while the advisory deliberately shows unread.
  if (attempts.length !== attemptWindow.length) return "malformed";
  const found = await prepareTest(attempts, () => childBooks(db, id, parentId));
  if (!("test" in found) || !v2NextBookEnabled({ WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK })) return null;
  if (!(await isV2Family(db, parentId))) return null;
  const lower = await lowerPlacement(db, id);
  if (lower && !lower.live) return null;
  return attemptWindow.find((test) => test.id === found.test.id) ?? null;
}

async function readChildren(db: Db, ids: string[]): Promise<Child[]> {
  const [children, states, tests] = await Promise.all([
    allRows((from, to) => db.from("children").select("id, parent_id").in("id", ids).order("id").range(from, to)),
    allRows((from, to) => db.from("child_bank_state").select("child_id, parent_id").in("child_id", ids).order("child_id").order("level_id").range(from, to)),
    allRows((from, to) => orderPrepareAttempts(db.from("assessment_v2_attempts").select("id, child_id, parent_id, result, committed_start, start_outcome")
      .in("child_id", ids).eq("status", "completed")).range(from, to)),
  ]);
  return children.map(({ id, parent_id: parentId }) => {
    const own = (row: { child_id: string | null; parent_id: string | null }) => row.child_id === id && row.parent_id === parentId;
    return { id, parentId, saved: states.some(own), tests: tests.filter(own) };
  });
}

export async function startChecks(childIds: readonly string[]): Promise<{ checks: Map<string, StartCheck>; timedOut: boolean }> {
  const ids = [...new Set(childIds)], checks = new Map<string, StartCheck>();
  let timedOut = false;
  if (!ids.length) return { checks, timedOut };
  const budget = AbortSignal.timeout(5000);
  try {
    const db = adminClient(budget, { retry: false });
    if (!db) throw new Error("client");
    for (let i = 0; i < ids.length; i += CHILDREN) {
      if (budget.aborted) {
        timedOut = true;
        break;
      }
      let part = ids.slice(i, i + CHILDREN);
      try {
        const reserved = await childrenWithReservedBook(db, part);
        part = part.filter((id) => !reserved.has(id));
        if (!part.length) continue;
        if (budget.aborted) {
          timedOut = true;
          break;
        }
        const children = await readChildren(db, part);
        if (!children.length) continue;
        if (budget.aborted) {
          timedOut = true;
          break;
        }
        await Promise.all(children.map(async (child) => {
          const check = await startTest(db, child).then((test): StartCheck => {
            const result = test === "malformed" ? "unread" : test && checkOf(test.result);
            if (result === "unread") console.error("[admin] start check malformed assessment result");
            return result;
          }, (): StartCheck => {
            if (budget.aborted) {
              timedOut = true;
              return null;
            }
            console.error("[admin] start check read failed");
            return "unread";
          });
          if (check) checks.set(child.id, check);
        }));
      } catch {
        if (budget.aborted) {
          timedOut = true;
          break;
        }
        console.error("[admin] start check read failed");
        for (const id of part) checks.set(id, "unread");
      }
    }
    return { checks, timedOut };
  } catch {
    console.error("[admin] start check read failed");
    return { checks: new Map(ids.map((id) => [id, "unread"])), timedOut: false };
  }
}

export const startCheck = async (childId: string): Promise<StartCheck> => (await startChecks([childId])).checks.get(childId) ?? null;

export async function booksWithStartChecks(books: Book[]): Promise<{ books: Book[]; startChecksTimedOut: boolean }> {
  const { checks, timedOut } = await startChecks(books.flatMap((book) => (book.stage === "none" ? [book.childId] : [])));
  return { books: withStartChecks(books, checks), startChecksTimedOut: timedOut };
}
