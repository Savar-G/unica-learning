import type { PlacementResult, TopicRef } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";

export const START_OUTCOMES = ["written", "clear", "not-test-family", "has-v2-book", "has-start", "v1-child", "v1-card"] as const;
export type StartOutcome = (typeof START_OUTCOMES)[number];

export type StartDecision =
  | { committed: true; outcome: "written" }
  | { committed: false; outcome: Exclude<StartOutcome, "written"> };

export function startDecision(outcome: StartOutcome): StartDecision {
  return outcome === "written" ? { committed: true, outcome } : { committed: false, outcome };
}

export interface StartFacts {
  clear: boolean;
  testFamily: boolean;
  v2Books: number;
  startRows: number;
  v1Books: number;
  savedCard: boolean;
}

export function startRule(facts: StartFacts): Exclude<StartOutcome, "written"> | null {
  if (facts.clear) return "clear";
  if (!facts.testFamily) return "not-test-family";
  if (facts.v2Books > 0) return "has-v2-book";
  if (facts.startRows > 0) return "has-start";
  if (facts.v1Books > 0) return "v1-child";
  if (facts.savedCard) return "v1-card";
  return null;
}

export function startSheetOf(snapshot: Snapshot, start: TopicRef): string | null {
  if (snapshot.level.id !== start.levelId) return null;
  return levelOrder(snapshot).find((sheet) => sheet.topic.code === start.topicId)?.id ?? null;
}

export type LiveSnapshot = { ok: true; snapshot: Record<string, unknown>; hash: string } | { ok: false; problem: string; notLive?: true };

export interface StartSheet { startSheetId: string; snapshotHash: string }

export type StartCommit =
  | ({ status: "decided"; already: boolean } & StartDecision)
  | { status: "not-ready" | "no-sheet" | "snapshot-changed" };

export interface WorkbookStartStore {
  decision(attemptId: string): Promise<StartDecision | null>;
  liveSnapshot(levelId: string): Promise<LiveSnapshot>;
  commit(attemptId: string, sheet: StartSheet | null): Promise<StartCommit>;
}

export type RecordStartResult =
  | ({ status: "decided"; retry: boolean } & StartDecision)
  | { status: "not-ready" }
  | { status: "deferred"; reason: "not-live" }
  | { status: "refused"; problem: string };

export const START_TRIES = 3;

async function sheetFor(store: WorkbookStartStore, start: TopicRef): Promise<{ sheet: StartSheet } | { problem: string; notLive?: true }> {
  const read = await store.liveSnapshot(start.levelId);
  if (!read.ok) return { problem: read.problem, ...(read.notLive ? { notLive: true as const } : {}) };
  const bank = validateSnapshot(read.snapshot);
  if (!bank.ok) return { problem: bank.problems.join(" ") };
  const startSheetId = startSheetOf(bank.snapshot, start);
  if (startSheetId === null) return { problem: `The live snapshot of the level has no sheet of the start topic ${start.topicId}.` };
  return { sheet: { startSheetId, snapshotHash: read.hash } };
}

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

export interface ChildAttempt { id: string; result: Pick<PlacementResult, "status" | "start">; outcome: StartOutcome | null }

export type PlacementStart = { status: "started" } | { status: "v1" } | { status: "none"; problem: string };

const NO_START: Readonly<Record<Exclude<StartOutcome, "written" | "has-start" | "v1-child" | "v1-card">, string>> = {
  clear: "The child's placement test found no start topic.",
  "not-test-family": "The family is not in the v2 group.",
  "has-v2-book": "The child has a v2 book but no level in the bank.",
};

export interface ChildBooks { v1: boolean; v2: boolean; voided?: boolean }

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

export async function prepareTest<T extends Pick<ChildAttempt, "outcome">>(attempts: readonly T[], books: () => Promise<ChildBooks>): Promise<{ test: T } | { answer: PlacementStart }> {
  if (attempts.some((a) => a.outcome === "v1-child" || a.outcome === "v1-card")) {
    const now = await books();
    if (now.v2) return { answer: none(NO_START["has-v2-book"]) };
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

async function decideAgain(store: WorkbookStartStore, stale: ChildAttempt): Promise<PlacementStart> {
  const done = await recordWorkbookStart(store, stale);
  if (done.status === "decided") return fromOutcome(done.outcome);
  if (done.status === "deferred") return none("The child's start level is not live yet.");
  if (done.status === "refused") return none(done.problem);
  return none("The child's placement test is not finished and claimed.");
}
