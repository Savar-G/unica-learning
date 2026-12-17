import "server-only";
// makeBook on the server (UNI-260): the Supabase adapters of what it reads, the team notice on the new book, monitoring with
// a fixed step only, and the day-7 claim reader. Off unless WORKBOOK_V2_NEXT_BOOK is "test-only" (docs/environment.md),
// which turns it on for the v2 group: the test families and the families on the v2 list (UNI-408).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { lowerPlacement } from "@/lib/lower-placement";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-admin";
import type { WorkbookStatus } from "@/lib/workbook-content";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseBookStore } from "@/lib/workbook-v2-results/supabase-store";
import { scanMarkSource } from "@/lib/workbook-v2-results/server";
import { LEVEL_TEST_STATES, PAGES_REQUESTS, type LevelTestState, type PagesRequest } from "@/lib/workbook-v2-results/types";
import { makeBook, nextBookKeys, v2NextBookEnabled, type LevelSnapshot, type MakeBookResult, type NextBookSource, type NextBookStep, type TeamNotices } from "./make-book";
import type { V2ClaimItem, V2ClaimReader } from "./next-book-claims";
import { isV2Family, v2GroupParentIds } from "@/lib/workbook-v2-family";
import { serverDeps } from "./server";
import { placementStart, startDecision, START_OUTCOMES, type ChildAttempt, type LiveSnapshot, type StartDecision, type StartOutcome, type WorkbookStartStore } from "./workbook-start";

/** Claims are read in pages under PostgREST's 1,000-row cap, by id, so old claims never stop the read. */
const CLAIMS_PAGE = 1000;
const CLAIM_PAGES_MAX = 100;
/** The most finished attempts of one child Prepare reads: a child takes the test a few times at most. */
const ATTEMPTS_MAX = 50;
/** Parent ids, request keys and workbook ids per `in` filter: each answer stays under the row cap and each URL short. */
const IN_CHUNK = 200;

const chunks = <T>(list: readonly T[]): T[][] => Array.from({ length: Math.ceil(list.length / IN_CHUNK) }, (_, i) => list.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK));

/** note_v2_scan_coverage takes 1 to 50 notices of 1 to 240 bytes each, which keeps workbook_audit.detail under its size check. */
export const NOTICES_MAX = 50;
export const NOTICE_BYTES_MAX = 240;
const bytes = (text: string) => new TextEncoder().encode(text).length;

function shorten(text: string): string {
  if (bytes(text) <= NOTICE_BYTES_MAX) return text;
  let kept = "";
  for (const char of text) {
    if (bytes(`${kept}${char}...`) > NOTICE_BYTES_MAX) break;
    kept += char;
  }
  return `${kept}...`;
}

/** The notices as note_v2_scan_coverage takes them: a longer list ends with a count of the rest, a longer notice is cut. */
export function fitNotices(notices: readonly string[]): string[] {
  const given = notices.filter((n) => n.length > 0);
  const kept = given.length <= NOTICES_MAX ? given
    : [...given.slice(0, NOTICES_MAX - 1), `${given.length - NOTICES_MAX + 1} more sheets also repeat because too few pages of the book were scanned.`];
  return kept.map(shorten);
}
const STATUSES: readonly WorkbookStatus[] = ["draft", "approved", "printed", "shipped"];

function oneOf<T extends string>(list: readonly T[], value: unknown, what: string): T {
  if (typeof value !== "string" || !(list as readonly string[]).includes(value)) throw new Error(`next v2 book: unexpected ${what}`);
  return value as T;
}

/** The newest snapshot of a live level with its content hash, the snapshot makeBook plans a new book from. */
async function liveLevelSnapshot(db: SupabaseClient<Database>, levelId: string): Promise<LiveSnapshot> {
  const bank = supabaseBankStore(db);
  const [level, metas] = await Promise.all([
    db.from("bank_levels").select("status").eq("id", levelId).maybeSingle(),
    bank.readSnapshots(levelId),
  ]);
  if (level.error) throw new Error("next v2 book: level status read");
  // A level that is not live yet (draft/retired, e.g. frozen for the placement test only) has no live snapshot: expected,
  // not an error. A live level whose newest snapshot is missing or not a full one breaks the DB invariant and must surface
  // as an error (not notLive) so workbook.v2_start_failed alerts.
  if (level.data?.status !== "live") return { ok: false, problem: "The child's level has no live snapshot.", notLive: true };
  const meta = metas.at(-1);
  if (!meta || (meta.scope ?? "full") !== "full") return { ok: false, problem: "The child's level has no live snapshot." };
  const read = await readSnapshot(bank, meta.id);
  return read.ok ? { ok: true, snapshot: read.snapshot, hash: read.hash } : { ok: false, problem: read.problem };
}

export function nextBookSource(db: SupabaseClient<Database>): NextBookSource {
  const bank = supabaseBankStore(db);
  /**
   * A reservation keeps the snapshot it was planned from, also after a newer freeze or a retirement of its level, and after
   * the child's open level changed. bank_snapshots.content_hash is sha256(canonicalJson(snapshot)), the allocation's
   * snapshotHash; readSnapshot checks the assembled snapshot against it.
   */
  async function reservedSnapshot(contentHash: string): Promise<LevelSnapshot> {
    const { data, error } = await db.from("bank_snapshots").select("id").eq("content_hash", contentHash).order("frozen_at").limit(1);
    if (error || !data) throw new Error("next v2 book: reserved snapshot read");
    if (data.length === 0) return { ok: false, problem: "The reserved snapshot is not stored." };
    const read = await readSnapshot(bank, data[0].id);
    if (!read.ok) return { ok: false, problem: read.problem };
    return read.hash === contentHash ? { ok: true, snapshot: read.snapshot } : { ok: false, problem: "The stored snapshot does not match the reserved hash." };
  }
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
      // UNI-407: a voided v1 book is history: it holds back no v2 book, so the next book does not read it.
      const { data, error } = await db.from("workbooks").select("id, number, status").eq("child_id", childId).eq("parent_id", parentId)
        .neq("status", "voided").order("number").limit(1000);
      if (error || !data) throw new Error("next v2 book: workbooks read");
      return data.map((b) => ({ workbookId: b.id, number: b.number, status: oneOf(STATUSES, b.status, "workbook status") }));
    },
    async snapshot(levelId, contentHash) {
      if (contentHash !== undefined) return reservedSnapshot(contentHash);
      if (levelId === null) throw new Error("next v2 book: no level to read");
      const read = await liveLevelSnapshot(db, levelId);
      return read.ok ? { ok: true, snapshot: read.snapshot } : read;
    },
    results: supabaseBookStore(db, undefined, scanMarkSource(db).marks),
    async resultsCurrent(childId, parentId) {
      const { data, error } = await db.from("scan_marking_revisions").select("revision, sheet_results_revision")
        .eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) throw new Error("next v2 book: marks revision read");
      return !data || data.sheet_results_revision >= data.revision;
    },
    placedLower: (childId) => lowerPlacement(db, childId),
    async placement(childId, parentId) {
      const { data, error } = await db.from("assessment_v2_attempts").select("id, result, start_outcome")
        .eq("child_id", childId).eq("parent_id", parentId).eq("status", "completed").order("completed_at").limit(ATTEMPTS_MAX);
      if (error || !data) throw new Error("next v2 book: placement read");
      const attempts = data.flatMap((a): ChildAttempt[] => {
        const result = placementOf(a.result);
        const outcome = a.start_outcome === null ? null : oneOf<StartOutcome>(START_OUTCOMES, a.start_outcome, "start outcome");
        return result ? [{ id: a.id, result, outcome }] : [];
      });
      // A child with no v2 start and a v1 book or a saved card stays on v1, whatever its tests said; a v2 book keeps it on v2.
      // UNI-407: a voided v1 book is not a v1 book, but it lets a v1-child decided while it was open be decided again.
      return placementStart(workbookStartStore(db), attempts, async () => {
        const [v1Books, v2Books, voided, cards] = await Promise.all([
          db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).neq("generator", "v2").neq("status", "voided").limit(1),
          db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").limit(1),
          db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).eq("status", "voided").limit(1),
          db.from("card_setups").select("child_id").eq("child_id", childId).not("card_saved_at", "is", null).limit(1),
        ]);
        if (v1Books.error || v2Books.error || voided.error || cards.error || !v1Books.data || !v2Books.data || !voided.data || !cards.data) {
          throw new Error("next v2 book: v1 facts read");
        }
        return { v1: v1Books.data.length > 0 || cards.data.length > 0, v2: v2Books.data.length > 0, voided: voided.data.length > 0 };
      });
    },
  };
}

/** The status and start of a stored placement result, or null when it has neither (an older or damaged row). */
function placementOf(result: unknown): ChildAttempt["result"] | null {
  if (!isRow(result) || (result.status !== "placed" && result.status !== "early-sign" && result.status !== "clear")) return null;
  const start = result.start;
  if (start === null) return { status: result.status, start: null };
  if (!isRow(start) || typeof start.levelId !== "string" || typeof start.topicId !== "string") return null;
  return { status: result.status, start: { levelId: start.levelId, topicId: start.topicId } };
}

/** The team notice: one workbook_audit entry on the new book (note_v2_scan_coverage), shown on its admin page. */
export function scanCoverageNotices(db: SupabaseClient<Database>): TeamNotices {
  return {
    async scanCoverage(workbookId, notices) {
      const { data, error } = await db.rpc("note_v2_scan_coverage", { p_workbook: workbookId, p_notices: fitNotices(notices) });
      if (error) throw new Error("next v2 book: notice write");
      const answer = data as { status?: unknown } | null;
      if (answer?.status === "noted" || answer?.status === "existing") return answer.status;
      throw new Error("next v2 book: notice refused");
    },
  };
}

/** Monitoring: the code and the step. No id, name, email or problem text. */
export const reportNextBookFailure = (step: NextBookStep): void => monitorProduct("workbook.v2_book_failed", { step });

/** The day-7 claims of the v2 group's families whose next v2 book is not published yet. */
export function v2ClaimReader(db: SupabaseClient<Database>): V2ClaimReader {
  return {
    async due() {
      // The v2 group (UNI-408): the test families and the families on the v2 list, each read whole, in pages, or not at all.
      const parents = await v2GroupParentIds(db).catch(() => { throw new Error("next v2 book: v2 families read"); });
      if (parents.length === 0) return [];
      type Claim = { id: string; workbook_id: string; parent_id: string; child_id: string; number: number; claimed_at: string };
      const newest = new Map<string, Claim>();
      for (const part of chunks(parents)) {
        for (let page = 0, after: string | null = null; ; page++) {
          if (page >= CLAIM_PAGES_MAX) throw new Error("next v2 book: claims read");
          let query = db.from("workbook_scan_trigger_claims").select("id, workbook_id, parent_id, child_id, number, claimed_at").in("parent_id", part);
          if (after !== null) query = query.gt("id", after);
          const { data, error }: { data: Claim[] | null; error: unknown } = await query.order("id").limit(CLAIMS_PAGE);
          if (error || !data) throw new Error("next v2 book: claims read");
          for (const c of data) if ((newest.get(c.child_id)?.number ?? 0) < c.number) newest.set(c.child_id, c);
          if (data.length < CLAIMS_PAGE) break;
          after = data[data.length - 1].id;
        }
      }
      const keyed = [...newest.values()].map((c) => ({ claim: c, keys: nextBookKeys(c.child_id, { workbookId: c.workbook_id }) }));
      if (keyed.length === 0) return [];
      const allocations: { request_key: string; workbook_id: string }[] = [];
      for (const part of chunks(keyed.flatMap((k) => [k.keys.requestKey, k.keys.secondRequestKey]))) {
        const read = await db.from("workbook_v2_allocations").select("request_key, workbook_id").in("request_key", part);
        if (read.error || !read.data) throw new Error("next v2 book: allocations read");
        allocations.push(...read.data);
      }
      const issued = new Set<string>();
      for (const part of chunks(allocations.map((a) => a.workbook_id))) {
        const read = await db.from("workbooks").select("id").in("id", part);
        if (read.error || !read.data) throw new Error("next v2 book: published books read");
        for (const b of read.data) issued.add(b.id);
      }
      const bookOf = new Map(allocations.map((a) => [a.request_key, a.workbook_id]));
      const isOut = (key: string) => { const id = bookOf.get(key); return id !== undefined && issued.has(id); };
      return keyed
        .filter(({ keys }) => !(isOut(keys.requestKey) && (!bookOf.has(keys.secondRequestKey) || isOut(keys.secondRequestKey))))
        .map(({ claim: c }): V2ClaimItem => ({ claimId: c.id, workbookId: c.workbook_id, parentId: c.parent_id, childId: c.child_id, claimedAt: c.claimed_at }))
        .sort((a, b) => a.claimedAt.localeCompare(b.claimedAt));
    },
  };
}

const START_ANSWERS = { not_ready: "not-ready", no_sheet: "no-sheet", snapshot_changed: "snapshot-changed" } as const;
const isRow = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The stored start decision of an attempt row; a half-written or unknown one is a broken contract and throws. */
function startDecisionOf(committed: unknown, outcome: unknown): StartDecision | null {
  if (committed === null && outcome === null) return null;
  const decision = startDecision(oneOf(START_OUTCOMES, outcome, "start outcome"));
  if (committed !== decision.committed) throw new Error("workbook start: the stored decision is malformed");
  return decision;
}

/** UNI-407: the child has a voided book and no book that is not voided (assessment_v2_commit_start's own test). */
async function onlyVoidedBooks(db: SupabaseClient<Database>, childId: string): Promise<boolean> {
  const [open, voided] = await Promise.all([
    db.from("workbooks").select("id").eq("child_id", childId).neq("status", "voided").limit(1),
    db.from("workbooks").select("id").eq("child_id", childId).eq("status", "voided").limit(1),
  ]);
  if (open.error || voided.error || !open.data || !voided.data) throw new Error("workbook start: books read");
  return open.data.length === 0 && voided.data.length > 0;
}

/**
 * What recordWorkbookStart (UNI-325, UNI-364) reads and its one write. The write is assessment_v2_commit_start (migration
 * 20261205230338_workbook_start_once): under the family write lock, then the attempt's and the child's row locks, it
 * applies the start rule, takes the bank lock last to check the sheet against the live snapshot, inserts the row and
 * records the attempt's decision, in one transaction.
 */
export function workbookStartStore(db: SupabaseClient<Database>): WorkbookStartStore {
  return {
    async decision(attemptId) {
      const { data, error } = await db.from("assessment_v2_attempts").select("committed_start, start_outcome, parent_id, child_id").eq("id", attemptId).maybeSingle();
      if (error) throw new Error("workbook start: decision read");
      const decision = data ? startDecisionOf(data.committed_start, data.start_outcome) : null;
      // UNI-408: a child placed before the family joined the v2 group is decided again (assessment_v2_commit_start does too).
      if (decision?.outcome === "not-test-family" && data?.parent_id && await isV2Family(db, data.parent_id)) return null;
      // UNI-407: so is a v1-child of a v2 family's child whose books are all voided v1 books now, as the database decides.
      if (decision?.outcome === "v1-child" && data?.child_id && data.parent_id && await onlyVoidedBooks(db, data.child_id)
        && await isV2Family(db, data.parent_id)) return null;
      return decision;
    },
    liveSnapshot: (levelId) => liveLevelSnapshot(db, levelId),
    async commit(attemptId, sheet) {
      const { data, error } = await db.rpc("assessment_v2_commit_start", {
        p_attempt_id: attemptId, p_start_sheet: sheet?.startSheetId ?? null, p_snapshot_hash: sheet?.snapshotHash ?? null,
      });
      if (error || !isRow(data)) throw new Error("workbook start: start write");
      if (data.status === "decided") {
        const decision = startDecisionOf(data.committed, data.outcome);
        if (!decision || typeof data.already !== "boolean") throw new Error("workbook start: start write answered no decision");
        return { status: "decided", already: data.already, ...decision };
      }
      const status = typeof data.status === "string" && Object.hasOwn(START_ANSWERS, data.status)
        ? START_ANSWERS[data.status as keyof typeof START_ANSWERS] : null;
      if (!status) throw new Error("workbook start: start write gave an unknown answer");
      return { status };
    },
  };
}

export interface V2NextBookServer {
  /** The child's family is in the v2 group (a test family or on the v2 list): the v2 book replaces the v1 run for it. */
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
