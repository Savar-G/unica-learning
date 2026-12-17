import "server-only";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AdminSession } from "@/lib/admin-store";
import type { TestFamilies } from "@/lib/admin-test-families";
import { levelFollowUpState, placedLowerRows, type ContactNote, type LowerTest, type PlacedLowerLoad } from "@/lib/admin-placed-lower";
import { parseCustomerHistory } from "@/lib/customer-activity-server";
import { lowerStart, storedResult } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { isUuid } from "@/lib/workbook-content";

// The reads behind Plans and delivery > "Placed below Level 3" (src/lib/admin-placed-lower.ts). Only for a signed-in admin.
// Everything but the test results is read with the admin's own session; the results have no reader but the service role.
// A failure logs no row and no database message, since both can hold a family's details.

const PAGE = 500;
const CHUNK = 100;
/** admin_customer_history answers at most this many rows, and refuses a period longer than 366 days. */
const HISTORY_ROWS = 51;
const WINDOW_MS = 365 * 86_400_000;

type Answer<T> = PromiseLike<{ data: T[] | null; error: PostgrestError | null }>;
async function everyRow<T>(read: (from: number, to: number) => Answer<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error || !data) throw new Error("read");
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
async function byIds<T>(ids: readonly string[], read: (chunk: string[], from: number, to: number) => Answer<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) rows.push(...await everyRow((from, to) => read(ids.slice(i, i + CHUNK), from, to)));
  return rows;
}

/** Each child's newest finished test, kept when it is below the levels sold or cannot be read. The order is lowerPlacement's. */
async function lowerTests(hidden: ReadonlySet<string>, signal: AbortSignal): Promise<LowerTest[]> {
  const service = adminClient(signal);
  if (!service) throw new Error("client");
  const rows = await everyRow((from, to) => service.from("assessment_v2_attempts")
    .select("id, parent_id, child_id, completed_at, placed:result->status, start:result->start")
    .eq("status", "completed").not("child_id", "is", null)
    .order("completed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(from, to));
  const seen = new Set<string>();
  return rows.flatMap((row): LowerTest[] => {
    if (!row.child_id || !row.parent_id || !row.completed_at || hidden.has(row.parent_id) || seen.has(row.child_id)) return [];
    seen.add(row.child_id);
    const base = { resultId: row.id, childId: row.child_id, parentId: row.parent_id, completedAt: row.completed_at };
    try {
      const start = lowerStart(storedResult({ status: row.placed, start: row.start }));
      return start ? [{ ...base, placed: { level: levelLabel(topicCodeParts(start.topicId)!.levelName), topic: start.topicId } }] : [];
    } catch { return [{ ...base, placed: null }]; }
  });
}

/** A family's contact notes since `since`. Null when any part could not be read: a missed note could mean a second call. */
async function familyNotes(admin: AdminSession, parentId: string, since: string, now: number, signal: AbortSignal): Promise<ContactNote[] | null> {
  const notes: ContactNote[] = [], end = now + 60_000;
  try {
    for (let from = Date.parse(since); from < end; from += WINDOW_MS) {
      let after: { at: string; key: string } | null = null;
      for (;;) {
        const { data, error } = await admin.db.rpc("admin_customer_history", {
          p_parent: parentId, p_child: null, p_book: null, p_from: new Date(from).toISOString(), p_to: new Date(Math.min(from + WINDOW_MS, end)).toISOString(),
          p_type: "note", p_actor: null, p_after_at: after?.at ?? null, p_after_key: after?.key ?? null, p_tests: true,
        }).abortSignal(signal);
        if (error) return null;
        const rows = parseCustomerHistory(data);
        for (const row of rows) {
          const id = row.key.startsWith("activity:") ? row.key.slice("activity:".length) : null;
          if (!isUuid(id)) return null;
          notes.push({ id, at: row.at, childId: row.child, by: row.actorName, note: row.note ?? "" });
        }
        const last = rows.at(-1);
        if (rows.length < HISTORY_ROWS || !last) break;
        after = { at: last.at, key: last.key };
      }
    }
    return notes;
  } catch { return null; }
}

/** A stale save can keep its contact note against the old result. A reopen must still target the current action. */
export async function checkLevelFollowUp(
  admin: AdminSession, db: SupabaseClient<Database>,
  { parent, child, resultId, reopenId, request }: {
    parent: string; child: string; resultId: string; reopenId?: string; request: string;
  },
): Promise<"ok" | "stale" | "already" | "unread"> {
  const results = db.from("assessment_v2_attempts").select("id, completed_at")
    .eq("parent_id", parent).eq("child_id", child).eq("status", "completed").not("completed_at", "is", null);
  const selected = reopenId ? results.order("completed_at", { ascending: false }).order("id", { ascending: false }) : results.eq("id", resultId);
  const { data, error } = await selected.limit(1).maybeSingle();
  if (error) return "unread";
  if (!data?.completed_at || data.id !== resultId) return "stale";
  if (!reopenId) return "ok";

  const notes = await familyNotes(admin, parent, data.completed_at, Date.now(), AbortSignal.timeout(5000));
  if (!notes) return "unread";
  const status = levelFollowUpState({ resultId, childId: child, completedAt: data.completed_at }, notes);
  if (status.reopenRequest === request) return "already";
  return status.followUp && status.followUp !== "unread" && status.followUp.id === reopenId ? "ok" : "stale";
}

/** Never throws: the page shows that the list could not be read, never an empty list. */
export async function loadPlacedLower(admin: AdminSession, tests: Pick<TestFamilies, "hidden">, now: number): Promise<PlacedLowerLoad> {
  try {
    const signal = AbortSignal.timeout(10_000), db = admin.db;
    const lower = await lowerTests(new Set(tests.hidden), signal);
    if (!lower.length) return { rows: [], unavailable: false };
    const childIds = lower.map((test) => test.childId);
    const [plans, cards, books, runs, reservations] = await Promise.all([
      byIds(childIds, (ids, from, to) => db.from("child_plan_states").select("child_id, kind").in("child_id", ids).order("child_id").range(from, to).abortSignal(signal)),
      byIds(childIds, (ids, from, to) => db.rpc("admin_card_setups").select("id, child_id").in("child_id", ids).not("card_saved_at", "is", null).order("id").range(from, to).abortSignal(signal)),
      byIds(childIds, (ids, from, to) => db.from("workbooks").select("id, child_id, number, status, voided_at").in("child_id", ids).order("id").range(from, to).abortSignal(signal)),
      byIds(childIds, (ids, from, to) => db.from("workbook_runs").select("id, child_id, number, status, draft_id, created_at").in("child_id", ids).in("status", ["queued", "running", "done"]).order("id").range(from, to).abortSignal(signal)),
      byIds(childIds, (ids, from, to) => db.from("workbook_v2_allocations").select("child_id, workbook_id, workbook_number").in("child_id", ids).order("id").range(from, to).abortSignal(signal)),
    ]);
    const input = { tests: lower, plans, cards, books, runs, reservations };
    // Names, contact details and notes are read only for the children the list will show.
    const shown = placedLowerRows({ ...input, children: [], parents: [], waitlistJoins: null, notes: new Map() });
    if (!shown.length) return { rows: [], unavailable: false };
    const parentIds = [...new Set(shown.map((row) => row.parentId))];
    const shownChildIds = shown.map((row) => row.childId);
    const [children, parents, waitlistJoins, notes] = await Promise.all([
      byIds(shownChildIds, (ids, from, to) => db.rpc("admin_children").select("id, parent_id, first_name").in("id", ids).order("id").range(from, to).abortSignal(signal)),
      byIds(parentIds, (ids, from, to) => db.rpc("admin_parents").select("id, name, email, phone").in("id", ids).order("id").range(from, to).abortSignal(signal)),
      byIds(shownChildIds, (ids, from, to) => db.rpc("admin_waitlist_joins").select("child_id, parent_id, created_at")
        .in("child_id", ids).order("id").range(from, to).abortSignal(signal)).catch(() => null),
      Promise.all(parentIds.map(async (id) => {
        const since = shown.filter((row) => row.parentId === id).map((row) => row.completedAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
        return [id, await familyNotes(admin, id, since, now, signal)] as const;
      })),
    ]);
    return { rows: placedLowerRows({ ...input, children, parents, waitlistJoins, notes: new Map(notes) }), unavailable: false };
  } catch {
    console.error("[admin] placed below Level 3: the list could not be read");
    return { rows: [], unavailable: true };
  }
}
