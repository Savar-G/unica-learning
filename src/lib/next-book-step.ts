import "server-only";
import type { NextBookPlanner, NextBookTrigger, PrepareOutcome } from "./next-book-snapshot";
import { isUuid } from "./workbook-content";

export const NEXT_BOOK_STEP_LIMIT = 20;
export const NEXT_BOOK_STEP_RESERVE_MS = 8_000;
export const NEXT_BOOK_STEP_ANSWER_MS = 1_000;
export const NEXT_BOOK_STEP_PAGE = 50;

export interface NextBookStepEnvironment {
  NEXT_BOOK_PREPARE_ENABLED?: string;
  WORKBOOK_SCAN_TEST_PARENT_IDS?: string;
  WORKBOOK_V2_NEXT_BOOK?: string;
}

export type NextBookRelease = { mode: "test-only" | "families"; testParents: readonly string[] };

export function nextBookRelease(env: NextBookStepEnvironment): NextBookRelease | null {
  const mode = env.NEXT_BOOK_PREPARE_ENABLED;
  if (mode !== "test-only" && mode !== "families") return null;
  const raw = env.WORKBOOK_SCAN_TEST_PARENT_IDS ?? "";
  const testParents = raw.trim() === "" ? [] : raw.split(",").map(s => s.trim());
  if (testParents.length > 20 || testParents.some(id => !isUuid(id)) || new Set(testParents).size !== testParents.length) return null;
  if (mode === "test-only" && testParents.length === 0) return null;
  return { mode, testParents };
}

export type NextBookDueKind = "claim" | "chain" | "hold";

export interface NextBookDueCursor {
  anchorUs: number;
  kind: NextBookDueKind;
  id: string;
}
export interface NextBookDueItem extends NextBookDueCursor {
  workbookId: string;
  parentId: string;
  childId: string;
  trigger: NextBookTrigger;
}

export const holdId = (workbookId: string, deliveryAuditId: number) => `${workbookId}:${String(deliveryAuditId).padStart(19, "0")}`;

export interface NextBookDuePage { items: NextBookDueItem[]; next: NextBookDueCursor | null }

export interface NextBookDueReader {
  page(input: { size: number; after: NextBookDueCursor | null; parents: readonly string[] | null; signal?: AbortSignal }): Promise<NextBookDuePage>;
}

export const KIND_ORDER: Record<NextBookDueKind, number> = { chain: 0, claim: 1, hold: 2 };
export function dueOrder(a: NextBookDueCursor, b: NextBookDueCursor): number {
  return a.anchorUs - b.anchorUs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
const cursorOf = ({ anchorUs, kind, id }: NextBookDueCursor): NextBookDueCursor => ({ anchorUs, kind, id });

export type PrepareCall = (trigger: NextBookTrigger, now: number) => Promise<PrepareOutcome>;

export interface NextBookStepDeps {
  release: NextBookRelease | null;
  planner: NextBookPlanner | null;
  prepare(planner: NextBookPlanner, signal?: AbortSignal): PrepareCall | null;
  reader: NextBookDueReader;
  testAccount(parentId: string, signal: AbortSignal): Promise<boolean>;
  realFamilies: boolean;
  openPlan(input: { parentId: string; childId: string }, signal: AbortSignal): Promise<boolean>;
  v2Child?(input: { parentId: string; childId: string }, signal: AbortSignal): Promise<boolean>;
  placedLower(childId: string, signal: AbortSignal): Promise<boolean>;
  time: { now(): number; endAt: number };
}

export type NextBookStepResult =
  | { status: "off" }
  | { status: "planner-not-ready" }
  | { status: "read-failed" }
  | { status: "ran"; due: number; prepared: number; skipped: number; errors: number; outOfTime: boolean; timedOut: boolean;
    readFailed: boolean; outcomes: Record<string, number> };

const outcomeKey = (o: PrepareOutcome) => o.status === "refused" ? `refused:${o.reason}` : o.status;

async function admitted(item: NextBookDueItem, release: NextBookRelease, deps: NextBookStepDeps, signal: AbortSignal): Promise<boolean> {
  if (deps.v2Child && await deps.v2Child({ parentId: item.parentId, childId: item.childId }, signal)) return false;
  if (release.testParents.includes(item.parentId) && await deps.testAccount(item.parentId, signal)) return true;
  return release.mode === "families" && deps.realFamilies && await deps.openPlan({ parentId: item.parentId, childId: item.childId }, signal);
}

export const PLACED_LOWER = "refused:placed-lower";

async function released(item: NextBookDueItem, release: NextBookRelease, deps: NextBookStepDeps, signal: AbortSignal): Promise<"yes" | "no" | "placed-lower"> {
  if (!await admitted(item, release, deps, signal)) return "no";
  return await deps.placedLower(item.childId, signal) ? "placed-lower" : "yes";
}

class Deadline extends Error {}

export async function untilAborted<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let stop: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(new Deadline());
    signal.addEventListener("abort", stop, { once: true });
  });
  const run = work();
  run.catch(() => {});
  try { return await Promise.race([run, aborted]); }
  finally { signal.removeEventListener("abort", stop); signal.throwIfAborted(); }
}

const plannerUntilAborted = (planner: NextBookPlanner, signal: AbortSignal): NextBookPlanner =>
  ({ plan: input => untilAborted(() => planner.plan(input), signal) });

export async function runNextBookStep(deps: NextBookStepDeps): Promise<NextBookStepResult> {
  const release = deps.release;
  if (!release) return { status: "off" };
  const planner = deps.planner;
  if (!planner || !deps.prepare(planner)) return { status: "planner-not-ready" };
  const left = () => deps.time.endAt - deps.time.now();
  const result = { status: "ran" as const, due: 0, prepared: 0, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false,
    outcomes: {} as Record<string, number> };
  if (left() < NEXT_BOOK_STEP_RESERVE_MS) return { ...result, outOfTime: true };
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Deadline()), Math.max(0, left() - NEXT_BOOK_STEP_ANSWER_MS));
  const signal = deadline.signal;
  const guard = <T>(work: () => Promise<T>) => untilAborted(work, signal);
  const call = deps.prepare(plannerUntilAborted(planner, signal), signal);
  const parents = release.mode === "test-only" ? release.testParents : null;
  const seenBooks = new Set<string>();
  let after: NextBookDueCursor | null = null, first = true;
  try {
    if (!call) { result.errors++; return result; }
    read: while (result.prepared < NEXT_BOOK_STEP_LIMIT) {
      if (left() < NEXT_BOOK_STEP_RESERVE_MS) { result.outOfTime = true; break; }
      let page: NextBookDuePage;
      try {
        page = await guard(() => deps.reader.page({ size: NEXT_BOOK_STEP_PAGE, after, parents, signal }));
      } catch {
        if (signal.aborted) { result.timedOut = true; result.outOfTime = true; break; }
        if (first) return { status: "read-failed" };
        result.readFailed = true;
        break;
      }
      first = false;
      for (const item of [...page.items].sort(dueOrder)) {
        if ((after && dueOrder(item, after) <= 0) || seenBooks.has(item.workbookId)) continue;
        if (left() < NEXT_BOOK_STEP_RESERVE_MS) { result.outOfTime = true; break read; }
        seenBooks.add(item.workbookId);
        result.due++;
        try {
          const answer = await guard(() => released(item, release, deps, signal));
          if (answer !== "yes") {
            result.skipped++;
            if (answer === "placed-lower") result.outcomes[PLACED_LOWER] = (result.outcomes[PLACED_LOWER] ?? 0) + 1;
            continue;
          }
          const outcome = await guard(() => call(item.trigger, deps.time.now()));
          result.prepared++;
          const key = outcomeKey(outcome);
          result.outcomes[key] = (result.outcomes[key] ?? 0) + 1;
        } catch {
          if (signal.aborted) { result.timedOut = true; result.outOfTime = true; break read; }
          result.errors++;
        }
        if (result.prepared >= NEXT_BOOK_STEP_LIMIT) break read;
      }
      if (page.next === null) break;
      if (after && dueOrder(page.next, after) <= 0) { result.readFailed = true; break; }
      after = cursorOf(page.next);
    }
    return result;
  } finally {
    clearTimeout(timer);
    if (!signal.aborted) deadline.abort(new Deadline());
  }
}
