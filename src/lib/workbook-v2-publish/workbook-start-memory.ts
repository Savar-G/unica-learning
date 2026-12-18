import type { PlacementResult } from "@/lib/assessment-v2";
import { hashOf } from "@/lib/workbook-v2-bank/snapshot-items";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { ChildBankState } from "@/lib/workbook-v2-results/types";
import { startDecision, startRule, startSheetOf, type StartCommit, type StartDecision, type StartOutcome, type WorkbookStartStore } from "./workbook-start";

export interface MemoryStartAttempt {
  completed: boolean;
  childId: string | null;
  parentId: string | null;
  result: Pick<PlacementResult, "status" | "start"> | null;
  decision: StartDecision | null;
}

export interface MemoryWorkbookStartStore extends WorkbookStartStore {
  attempts: Map<string, MemoryStartAttempt>;
  testFamilies: Set<string>;
  books: Map<string, { v1: number; v2: number; voided?: number }>;
  savedCards: Set<string>;
  rows: ChildBankState[];
  snapshots: Map<string, Record<string, unknown>[]>;
  live: Set<string>;
  freeze(levelId: string, snapshot: Record<string, unknown>): { ok: true } | { ok: false; problem: string };
  setStatus(levelId: string, status: "draft" | "live" | "retired"): { ok: true } | { ok: false; problem: string };
}

const isOpen = (row: ChildBankState) => row.startSheetId !== null && row.levelTestState !== "passed";
const sheetIds = (snapshot: Record<string, unknown>): Set<string> =>
  new Set(Array.isArray(snapshot.sheets) ? snapshot.sheets.map((s) => String((s as { id?: unknown }).id)) : []);

export function memoryWorkbookStartStore(): MemoryWorkbookStartStore {
  const attempts = new Map<string, MemoryStartAttempt>();
  const testFamilies = new Set<string>();
  const books = new Map<string, { v1: number; v2: number; voided?: number }>();
  const savedCards = new Set<string>();
  const rows: ChildBankState[] = [];
  const snapshots = new Map<string, Record<string, unknown>[]>();
  const live = new Set<string>();
  const newest = (levelId: string) => snapshots.get(levelId)?.at(-1);
  const stale = (attempt: MemoryStartAttempt) => {
    if (!attempt.parentId || !testFamilies.has(attempt.parentId)) return false;
    if (attempt.decision?.outcome === "not-test-family") return true;
    const own = attempt.childId ? books.get(attempt.childId) : undefined;
    return attempt.decision?.outcome === "v1-child" && !!own && (own.voided ?? 0) > 0 && own.v1 === 0 && own.v2 === 0;
  };
  const decide = (attempt: MemoryStartAttempt, outcome: StartOutcome): StartCommit => {
    attempt.decision = startDecision(outcome);
    return { status: "decided", already: false, ...attempt.decision };
  };

  return {
    attempts, testFamilies, books, savedCards, rows, snapshots, live,

    async decision(attemptId) {
      const attempt = attempts.get(attemptId);
      if (!attempt?.decision || stale(attempt)) return null;
      return { ...attempt.decision };
    },

    async liveSnapshot(levelId) {
      if (!live.has(levelId)) return { ok: false, problem: "The child's level has no live snapshot.", notLive: true };
      const snapshot = newest(levelId);
      if (!snapshot) return { ok: false, problem: "The child's level has no live snapshot." };
      return { ok: true, snapshot: structuredClone(snapshot), hash: hashOf(snapshot) };
    },

    async commit(attemptId, sheet) {
      const attempt = attempts.get(attemptId);
      if (!attempt || !attempt.completed || !attempt.childId || !attempt.parentId || !attempt.result) return { status: "not-ready" };
      if (attempt.decision && !stale(attempt)) return { status: "decided", already: true, ...attempt.decision };
      const { childId, parentId, result } = attempt;
      const own = books.get(childId) ?? { v1: 0, v2: 0 };
      const skip = startRule({
        clear: result.status === "clear" || result.start === null, testFamily: testFamilies.has(parentId), v2Books: own.v2,
        startRows: rows.filter((r) => r.childId === childId).length, v1Books: own.v1, savedCard: savedCards.has(childId),
      });
      if (skip !== null) return decide(attempt, skip);
      const start = result.start;
      if (!start || !sheet) return { status: "no-sheet" };
      const snapshot = newest(start.levelId);
      if (!snapshot || !live.has(start.levelId) || hashOf(snapshot) !== sheet.snapshotHash) return { status: "snapshot-changed" };
      const bank = validateSnapshot(structuredClone(snapshot));
      if (!bank.ok || startSheetOf(bank.snapshot, start) !== sheet.startSheetId) return { status: "no-sheet" };
      const taken = rows.some((r) => (r.childId === childId && r.levelId === start.levelId) || (r.childId === childId && isOpen(r)));
      if (taken) return decide(attempt, "has-start");
      rows.push({ childId, levelId: start.levelId, startSheetId: sheet.startSheetId, levelTestState: "not-due", pagesRequest: "same" });
      return decide(attempt, "written");
    },

    freeze(levelId, snapshot) {
      const previous = newest(levelId);
      const before = previous ? sheetIds(previous) : new Set<string>();
      const kept = sheetIds(snapshot);
      const dropped = [...new Set(rows
        .filter((r) => r.levelId === levelId && isOpen(r) && before.has(r.startSheetId ?? "") && !kept.has(r.startSheetId ?? ""))
        .map((r) => r.startSheetId))];
      if (dropped.length > 0) return { ok: false, problem: `The snapshot drops the start sheet of a child's open start: ${dropped.join(", ")}.` };
      snapshots.set(levelId, [...(snapshots.get(levelId) ?? []), structuredClone(snapshot)]);
      return { ok: true };
    },

    setStatus(levelId, status) {
      if (status === "live") {
        live.add(levelId);
        return { ok: true };
      }
      const open = live.has(levelId) ? rows.filter((r) => r.levelId === levelId && isOpen(r)).length : 0;
      if (open > 0) return { ok: false, problem: `The level cannot leave live while ${open} child start(s) on it are open.` };
      live.delete(levelId);
      return { ok: true };
    },
  };
}
