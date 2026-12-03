import "server-only";
// makeBook on the server (UNI-260): the Supabase adapters of what it reads, the team notice on the new book, monitoring with
// a fixed step only, and the day-7 claim reader. Off unless WORKBOOK_V2_NEXT_BOOK is "test-only" (docs/environment.md).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-admin";
import type { WorkbookStatus } from "@/lib/workbook-content";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseBookStore } from "@/lib/workbook-v2-results/supabase-store";
import { LEVEL_TEST_STATES, PAGES_REQUESTS, type LevelTestState, type PagesRequest } from "@/lib/workbook-v2-results/types";
import { makeBook, nextBookKeys, v2NextBookEnabled, type MakeBookResult, type NextBookSource, type NextBookStep, type TeamNotices } from "./make-book";
import type { V2ClaimItem, V2ClaimReader } from "./next-book-claims";
import { serverDeps } from "./server";

/** The most test families and claims one read takes. More is a fault, never a silent cut. */
const TEST_FAMILIES_MAX = 200;
const CLAIMS_MAX = 1000;
const STATUSES: readonly WorkbookStatus[] = ["draft", "approved", "printed", "shipped"];

function oneOf<T extends string>(list: readonly T[], value: string, what: string): T {
  if (!(list as readonly string[]).includes(value)) throw new Error(`next v2 book: unexpected ${what}`);
  return value as T;
}

export function nextBookSource(db: SupabaseClient<Database>): NextBookSource {
  const bank = supabaseBankStore(db);
  return {
    async levels(childId, parentId) {
      const { data, error } = await db.from("child_bank_state").select("level_id, start_sheet_id, level_test_state, pages_request")
        .eq("child_id", childId).eq("parent_id", parentId);
      if (error || !data) throw new Error("next v2 book: level read");
      return data.map((row) => ({
        levelId: row.level_id, startSheetId: row.start_sheet_id,
        levelTestState: oneOf<LevelTestState>(LEVEL_TEST_STATES, row.level_test_state, "level-test state"),
        pagesRequest: oneOf<PagesRequest>(PAGES_REQUESTS, row.pages_request, "pages request"),
      }));
    },
    async interests(childId, parentId) {
      const { data, error } = await db.from("children").select("interests").eq("id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) throw new Error("next v2 book: interests read");
      return data?.interests ?? [];
    },
    async books(childId, parentId) {
      const { data, error } = await db.from("workbooks").select("id, number, status").eq("child_id", childId).eq("parent_id", parentId)
        .order("number").limit(1000);
      if (error || !data) throw new Error("next v2 book: workbooks read");
      return data.map((b) => ({ workbookId: b.id, number: b.number, status: oneOf(STATUSES, b.status, "workbook status") }));
    },
    async snapshot(levelId, contentHash) {
      const [level, metas] = await Promise.all([
        db.from("bank_levels").select("status").eq("id", levelId).maybeSingle(),
        bank.readSnapshots(levelId),
      ]);
      if (level.error) throw new Error("next v2 book: level status read");
      // A reservation keeps the snapshot it was planned from, also after a newer freeze or a retirement of the level.
      const meta = contentHash ? metas.find((m) => m.content_hash === contentHash) : level.data?.status === "live" ? metas.at(-1) : undefined;
      if (!meta) return { ok: false, problem: contentHash ? "The reserved snapshot is not stored." : "The child's level has no live snapshot." };
      const read = await readSnapshot(bank, meta.id);
      return read.ok ? { ok: true, snapshot: read.snapshot } : { ok: false, problem: read.problem };
    },
    results: supabaseBookStore(db),
    async resultsCurrent(childId, parentId) {
      const { data, error } = await db.from("scan_marking_revisions").select("revision, sheet_results_revision")
        .eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) throw new Error("next v2 book: marks revision read");
      return !data || data.sheet_results_revision >= data.revision;
    },
  };
}

/** The team notice: one workbook_audit entry on the new book (note_v2_scan_coverage), shown on its admin page. */
export function scanCoverageNotices(db: SupabaseClient<Database>): TeamNotices {
  return {
    async scanCoverage(workbookId, notices) {
      const { data, error } = await db.rpc("note_v2_scan_coverage", { p_workbook: workbookId, p_notices: [...notices] });
      if (error) throw new Error("next v2 book: notice write");
      const answer = data as { status?: unknown } | null;
      if (answer?.status === "noted" || answer?.status === "existing") return answer.status;
      throw new Error("next v2 book: notice refused");
    },
  };
}

/** Monitoring: the code and the step. No id, name, email or problem text. */
export const reportNextBookFailure = (step: NextBookStep): void => monitorProduct("workbook.v2_book_failed", { step });

/** The day-7 claims of test families whose next v2 book is not published yet. */
export function v2ClaimReader(db: SupabaseClient<Database>): V2ClaimReader {
  return {
    async due() {
      const families = await db.from("test_accounts").select("parent_id", { count: "exact" }).limit(TEST_FAMILIES_MAX);
      if (families.error || !families.data || (families.count ?? 0) > families.data.length) throw new Error("next v2 book: test families read");
      const parents = families.data.map((f) => f.parent_id);
      if (parents.length === 0) return [];
      const claims = await db.from("workbook_scan_trigger_claims").select("id, workbook_id, parent_id, child_id, number, claimed_at", { count: "exact" })
        .in("parent_id", parents).order("claimed_at", { ascending: false }).limit(CLAIMS_MAX);
      if (claims.error || !claims.data || (claims.count ?? 0) > claims.data.length) throw new Error("next v2 book: claims read");
      const newest = new Map<string, (typeof claims.data)[number]>();
      for (const c of claims.data) if ((newest.get(c.child_id)?.number ?? 0) < c.number) newest.set(c.child_id, c);
      const keyed = [...newest.values()].map((c) => ({ claim: c, keys: nextBookKeys(c.child_id, { workbookId: c.workbook_id }) }));
      if (keyed.length === 0) return [];
      const allocations = await db.from("workbook_v2_allocations").select("request_key, workbook_id")
        .in("request_key", keyed.flatMap((k) => [k.keys.requestKey, k.keys.secondRequestKey]));
      if (allocations.error || !allocations.data) throw new Error("next v2 book: allocations read");
      const ids = allocations.data.map((a) => a.workbook_id);
      const books = ids.length === 0 ? { data: [], error: null } : await db.from("workbooks").select("id").in("id", ids);
      if (books.error || !books.data) throw new Error("next v2 book: published books read");
      const issued = new Set(books.data.map((b) => b.id));
      const bookOf = new Map(allocations.data.map((a) => [a.request_key, a.workbook_id]));
      const isOut = (key: string) => { const id = bookOf.get(key); return id !== undefined && issued.has(id); };
      return keyed
        .filter(({ keys }) => !(isOut(keys.requestKey) && (!bookOf.has(keys.secondRequestKey) || isOut(keys.secondRequestKey))))
        .map(({ claim: c }): V2ClaimItem => ({ claimId: c.id, workbookId: c.workbook_id, parentId: c.parent_id, childId: c.child_id, claimedAt: c.claimed_at }))
        .sort((a, b) => a.claimedAt.localeCompare(b.claimedAt));
    },
  };
}

export interface V2NextBookServer {
  /** The child's family is a test family: the v2 book replaces the v1 run for it. */
  handles(childId: string): Promise<boolean>;
  make(childId: string, options?: { sourceWorkbookId?: string }): Promise<MakeBookResult>;
  claims: V2ClaimReader;
}

/** Null when the switch is off or the server has no secret key: callers keep the v1 path. */
export function v2NextBookServer(env: { WORKBOOK_V2_NEXT_BOOK?: string } = { WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK }): V2NextBookServer | null {
  if (!v2NextBookEnabled(env)) return null;
  const db = adminClient();
  const job = serverDeps();
  if (!db || !job) return null;
  const deps = { enabled: true, job, source: nextBookSource(db), notices: scanCoverageNotices(db), report: reportNextBookFailure };
  return {
    handles: async (childId) => (await job.store.family(childId)).status === "test",
    make: (childId, options) => makeBook(deps, childId, options),
    claims: v2ClaimReader(db),
  };
}
