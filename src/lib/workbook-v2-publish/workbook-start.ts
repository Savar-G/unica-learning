// Where Workbook 1 starts, written once per child (UNI-325, UNI-364; Assessment v2 spec UNI-305 part 7, report v2
// "Start commitment"). A finished placement test gives a start level and topic ("3-7"); the child's start sheet is the
// first sheet of that topic in the live snapshot of its level, stored as a new child_bank_state row. The start is an
// input: position() still computes the queue from the start sheet and the marks, and nothing else is stored (ADR 0007).
//
// The attempt that finished first writes it, and records whether it did in the same transaction
// (assessment_v2_commit_start, migration 20261205230338_workbook_start_once): under the family write lock, then the
// attempt's row lock, then the per-child lock (the child's row), the order the claim takes them, it applies startRule,
// and to write it takes the bank lock of bank_freeze_level last and checks that the sheet came from the level's newest
// live snapshot. A partial unique index keeps one open start row per child, so the first write wins and a later test
// never moves the start. A retry after a lost response reads the attempt's decision and never decides again, except a
// 'not-test-family' decision once the family is in the v2 group (UNI-408): a child placed before the family was switched
// on is decided again by the same rule, so has-v2-book, has-start, v1-child and v1-card still hold; and a 'v1-child'
// decision of a v2 family's child whose v1 books are all voided now (UNI-407: the decision was made while they were
// open), by the same rule again, so another open book, a saved card, a v2 book or leaving the v2 group still holds. A freeze
// that would drop an open start sheet (one its current snapshot holds) is refused. A start on a level that is not live
// yet (one frozen for the placement test only, UNI-330, until its full workbook freeze) is deferred: the attempt stays
// undecided, quietly, and a later read of it writes the start once the level is live.
import type { PlacementResult, TopicRef } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";

/**
 * What one start decision found. written: this attempt wrote the child's start. clear: the result has no start topic.
 * not-test-family: outside the v2 group (public.is_v2_family, UNI-408). has-v2-book, has-start (an earlier test, another writer, or the legacy map
 * of UNI-264), v1-child (v1 books) and v1-card (a saved card waiting for its first workbook, which stays on v1): a later
 * test or a v1 family, which only makes a report.
 */
export const START_OUTCOMES = ["written", "clear", "not-test-family", "has-v2-book", "has-start", "v1-child", "v1-card"] as const;
export type StartOutcome = (typeof START_OUTCOMES)[number];

/** The attempt's stored start decision. `committed` is true only when this attempt wrote the child's start row. */
export type StartDecision =
  | { committed: true; outcome: "written" }
  | { committed: false; outcome: Exclude<StartOutcome, "written"> };

export function startDecision(outcome: StartOutcome): StartDecision {
  return outcome === "written" ? { committed: true, outcome } : { committed: false, outcome };
}

/** What the child and the family have, read under the per-child lock. */
export interface StartFacts {
  clear: boolean;
  testFamily: boolean;
  v2Books: number;
  /** The child's rows of child_bank_state, any level. */
  startRows: number;
  /** The child's books of any other generator. */
  v1Books: number;
  /** A card_setups row of the child with a saved card (every row is a v1 card until checkout versions exist). */
  savedCard: boolean;
}

/** The start rule, in order; null means write. assessment_v2_commit_start applies the same rule in SQL. */
export function startRule(facts: StartFacts): Exclude<StartOutcome, "written"> | null {
  if (facts.clear) return "clear";
  if (!facts.testFamily) return "not-test-family";
  if (facts.v2Books > 0) return "has-v2-book";
  if (facts.startRows > 0) return "has-start";
  if (facts.v1Books > 0) return "v1-child";
  if (facts.savedCard) return "v1-card";
  return null;
}

/** The first sheet of the start topic in level order, or null when the snapshot is of another level or lacks the topic. */
export function startSheetOf(snapshot: Snapshot, start: TopicRef): string | null {
  if (snapshot.level.id !== start.levelId) return null;
  return levelOrder(snapshot).find((sheet) => sheet.topic.code === start.topicId)?.id ?? null;
}

/**
 * The newest snapshot of a live level and its content hash (bank_snapshots.content_hash), or why there is none.
 * `notLive` says the level itself is not live: expected while it is frozen for the placement test only, so the start
 * waits for it; a live level missing a full snapshot or any other problem is an error.
 */
export type LiveSnapshot = { ok: true; snapshot: Record<string, unknown>; hash: string } | { ok: false; problem: string; notLive?: true };

/** The sheet a write names, with the hash of the snapshot it was resolved in. */
export interface StartSheet { startSheetId: string; snapshotHash: string }

/**
 * What one commit did. decided: the attempt's decision (`already` when an earlier call made it). not-ready: no such
 * attempt, or it is not completed or not claimed. no-sheet: the rule says write but no valid sheet was given.
 * snapshot-changed: the level's newest live snapshot is not the one the sheet came from. Only decided changes anything.
 */
export type StartCommit =
  | ({ status: "decided"; already: boolean } & StartDecision)
  | { status: "not-ready" | "no-sheet" | "snapshot-changed" };

/** What recordWorkbookStart reads and writes. The Supabase adapter is workbookStartStore (make-book-server.ts). */
export interface WorkbookStartStore {
  /** The attempt's stored decision, or null when it has none yet or it is a 'not-test-family' of a family now in the v2 group. */
  decision(attemptId: string): Promise<StartDecision | null>;
  liveSnapshot(levelId: string): Promise<LiveSnapshot>;
  /** One transaction under the per-child lock: the rule, the row when it says write, and the attempt's decision. */
  commit(attemptId: string, sheet: StartSheet | null): Promise<StartCommit>;
}

/**
 * deferred: the rule says write, but the start level is not live yet (LiveSnapshot.notLive). Nothing is decided and
 * nothing is wrong: a later read of the attempt writes the start once the level is live.
 */
export type RecordStartResult =
  | ({ status: "decided"; retry: boolean } & StartDecision)
  | { status: "not-ready" }
  | { status: "deferred"; reason: "not-live" }
  | { status: "refused"; problem: string };

/** A freeze between the snapshot read and the commit makes the commit read again; this many tries, then it is refused. */
export const START_TRIES = 3;

/** The start sheet of a result in the level's live snapshot, or why there is none. */
async function sheetFor(store: WorkbookStartStore, start: TopicRef): Promise<{ sheet: StartSheet } | { problem: string; notLive?: true }> {
  const read = await store.liveSnapshot(start.levelId);
  if (!read.ok) return { problem: read.problem, ...(read.notLive ? { notLive: true as const } : {}) };
  const bank = validateSnapshot(read.snapshot);
  if (!bank.ok) return { problem: bank.problems.join(" ") };
  const startSheetId = startSheetOf(bank.snapshot, start);
  if (startSheetId === null) return { problem: `The live snapshot of the level has no sheet of the start topic ${start.topicId}.` };
  return { sheet: { startSheetId, snapshotHash: read.hash } };
}

/**
 * Decides the start of a finished, claimed attempt, once: the stored decision when there is one (a retry), else one
 * commit. A Clear reads no snapshot. The snapshot is read before the lock and checked again under it; when a freeze came
 * between, it is read again. When the rule says write but there is no valid sheet, nothing is decided and it is refused,
 * or deferred when the start level is not live yet. The rules that write nothing (not-test-family, has-start, v1-child
 * and so on) still decide at once on a level that is not live.
 */
export async function recordWorkbookStart(store: WorkbookStartStore, attempt: { id: string; result: Pick<PlacementResult, "status" | "start"> }): Promise<RecordStartResult> {
  const known = await store.decision(attempt.id);
  if (known) return { status: "decided", retry: true, ...known };
  const start = attempt.result.status === "clear" ? null : attempt.result.start;
  let problem = "The level kept changing while the start was written.";
  for (let tries = 0; tries < START_TRIES; tries++) {
    const found = start === null ? null : await sheetFor(store, start);
    const sheet = found && "sheet" in found ? found.sheet : null;
    const notLive = found !== null && "problem" in found && found.notLive === true;
    if (found && "problem" in found) problem = found.problem;
    const done = await store.commit(attempt.id, sheet);
    if (done.status === "decided") {
      const { already, ...decision } = done;
      return { ...decision, retry: already };
    }
    if (done.status === "not-ready") return { status: "not-ready" };
    if (done.status === "no-sheet" && notLive) return { status: "deferred", reason: "not-live" };
    if (done.status === "no-sheet") return { status: "refused", problem: sheet ? "The start sheet is not the first sheet of the start topic." : problem };
  }
  return { status: "refused", problem };
}

/** A finished, claimed attempt of a child as Prepare reads it: its result and its stored start decision. Oldest first. */
export interface ChildAttempt { id: string; result: Pick<PlacementResult, "status" | "start">; outcome: StartOutcome | null }

/**
 * UNI-408: what "Prepare next workbook" can start a v2 family's child from when the child has no level in the bank yet.
 * started: the child has a start row now. v1: the child stays on v1 books (the start rule's v1-child or v1-card, or no v2
 * start, no v2 book and a v1 book or a saved card): the v1 run starts, as before. none: no v2 start can be made now, and why.
 */
export type PlacementStart = { status: "started" } | { status: "v1" } | { status: "none"; problem: string };

const NO_START: Readonly<Record<Exclude<StartOutcome, "written" | "has-start" | "v1-child" | "v1-card">, string>> = {
  clear: "The child's placement test found no start topic.",
  "not-test-family": "The family is not in the v2 group.",
  "has-v2-book": "The child has a v2 book but no level in the bank.",
};

/**
 * The child's books now: v1, a v1 book that is not voided or a saved card (a v1 card); v2, a v2 book; voided, a v1 book
 * an admin voided (UNI-407).
 */
export interface ChildBooks { v1: boolean; v2: boolean; voided?: boolean }

/**
 * The child's start for Prepare. A stored 'not-test-family' decision (the child was placed before the family joined the
 * v2 group) is decided again with the same rule (recordWorkbookStart), so the v1-child, v1-card and has-v2-book
 * safeguards still hold. An undecided attempt is left to its own read (it may wait for a retake or for its level to go
 * live). `books` (read at most once) is asked before a stored v1-child or v1-card is honored, as the start rule puts
 * has-v2-book first: a child with a v2 book now stays on v2 (UNI-408 review round 3). It is asked before any "none" too,
 * whatever the attempts: a child with a v1 book or a saved card and no v2 book, whose test was a Clear or decided before
 * its v1 history was read, keeps the v1 run. A v2 start ("started") never asks it.
 */
export async function placementStart(store: WorkbookStartStore, attempts: readonly ChildAttempt[], books: () => Promise<ChildBooks>): Promise<PlacementStart> {
  let read: Promise<ChildBooks> | undefined;
  const once = () => (read ??= books());
  const found = await placementStartOf(store, attempts, once);
  if (found.status !== "none") return found;
  const now = await once();
  return now.v1 && !now.v2 ? { status: "v1" } : found;
}

async function placementStartOf(store: WorkbookStartStore, attempts: readonly ChildAttempt[], books: () => Promise<ChildBooks>): Promise<PlacementStart> {
  const found = await prepareTest(attempts, books);
  return "test" in found ? decideAgain(store, found.test) : found.answer;
}

/**
 * The finished test Prepare decides the start from when the child has no start yet, or its answer when it takes none.
 * The staff line about a start follows the same test, so the choice is made only here. It has no store: it saves no
 * start and decides no attempt. Oldest first.
 */
export async function prepareTest<T extends Pick<ChildAttempt, "outcome">>(attempts: readonly T[], books: () => Promise<ChildBooks>): Promise<{ test: T } | { answer: PlacementStart }> {
  if (attempts.some((a) => a.outcome === "v1-child" || a.outcome === "v1-card")) {
    const now = await books();
    if (now.v2) return { answer: none(NO_START["has-v2-book"]) };
    // UNI-407: a v1-child decided while the child's v1 books were open, all voided now, is decided again by the same
    // rule (the store says whether the family is in the v2 group); anything else keeps the child on v1.
    const voided = now.voided && !now.v1 ? attempts.find((a) => a.outcome === "v1-child") : undefined;
    return voided ? { test: voided } : { answer: { status: "v1" } };
  }
  const stale = attempts.find((a) => a.outcome === "not-test-family");
  if (stale) return { test: stale };
  if (attempts.length === 0) return { answer: none("The child has no finished placement test.") };
  const decided = attempts.filter((a) => a.outcome !== null);
  if (decided.some((a) => a.outcome === "written" || a.outcome === "has-start")) return { answer: { status: "started" } };
  const newest = decided.at(-1)?.outcome;
  return { answer: newest ? fromOutcome(newest) : none("The child's placement start is not written yet.") };
}

const none = (problem: string): PlacementStart => ({ status: "none", problem });
const fromOutcome = (outcome: StartOutcome): PlacementStart =>
  outcome === "written" || outcome === "has-start" ? { status: "started" }
    : outcome === "v1-child" || outcome === "v1-card" ? { status: "v1" } : none(NO_START[outcome]);

/** A stored decision that may be stale, decided again by recordWorkbookStart (a final one is read back as it is). */
async function decideAgain(store: WorkbookStartStore, stale: ChildAttempt): Promise<PlacementStart> {
  const done = await recordWorkbookStart(store, stale);
  if (done.status === "decided") return fromOutcome(done.outcome);
  if (done.status === "deferred") return none("The child's start level is not live yet.");
  if (done.status === "refused") return none(done.problem);
  return none("The child's placement test is not finished and claimed.");
}
