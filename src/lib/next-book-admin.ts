import "server-only";
import { familyTime, type FamilyZone } from "./family-time";
import type { NextBookPlanner, PrepareOutcome, SnapshotActor } from "./next-book-snapshot";
import type { PrepareCall } from "./next-book-step";

export interface AdminNextBookFamily {
  parentId: string;
  deleting: boolean;
  testFamily: boolean;
  deliveredBook1: string | null;
  zone: FamilyZone;
}

export interface AdminNextBookDeps {
  planner: NextBookPlanner | null;
  prepare(planner: NextBookPlanner): PrepareCall | null;
  realFamilies: boolean;
  family(childId: string): Promise<AdminNextBookFamily | null>;
  placedLower(childId: string): Promise<string | null>;
  now(): number;
}

export type AdminNextBookAnswer =
  | { ok: true; line: string }
  | { ok: false; error: "not-found" | "family-deleting" | "test-families-only" | "no-delivered-book" | "planner-not-ready" | "placed-lower" | "refused" | "unavailable"; line: string };

export const PLANNER_NOT_READY = "The planner is not ready yet.";
export const TEST_FAMILIES_ONLY = "Only test families can get the next book for now.";
const TRY_AGAIN = "It could not be prepared. Try again later.";

export function nextBookLine(outcome: PrepareOutcome, zone: FamilyZone): string {
  switch (outcome.status) {
    case "waiting": return `Waiting for the last marks (until ${familyTime(outcome.until, zone)}).`;
    case "held": return outcome.reason === "no-accepted-scans-at-backstop" ? "On hold: no pages scanned." : "No marked pages yet.";
    case "unsupported-source-book": return "Only book 1 can be used for now.";
    case "queued": return "Next book queued.";
    case "planned": return "Next book planned. It is queued after the workbook being made now; press again then.";
    case "refused":
      switch (outcome.reason) {
        case "next-book-exists": return "This book already has a next book.";
        case "test-families-only": return TEST_FAMILIES_ONLY;
        case "no-accepted-scans": return "On hold: no pages scanned.";
        case "missing-delivery": return "Book 1 has not been delivered yet.";
        case "family-unavailable": return "This family is being deleted.";
        case "child-unavailable": return "This child is being deleted.";
        case "source-changed": return "This book can no longer be used for the next book.";
        default: return TRY_AGAIN;
      }
  }
}

export async function prepareFromSnapshot(admin: SnapshotActor | null, childId: string, deps: AdminNextBookDeps): Promise<AdminNextBookAnswer> {
  if (!admin) return { ok: false, error: "not-found", line: "Not found." };
  const prepare = deps.planner ? deps.prepare(deps.planner) : null;
  if (!prepare) return { ok: false, error: "planner-not-ready", line: PLANNER_NOT_READY };
  try {
    const family = await deps.family(childId);
    if (!family) return { ok: false, error: "not-found", line: "Not found." };
    if (family.deleting) return { ok: false, error: "family-deleting", line: "This family is being deleted." };
    if (!family.testFamily && !deps.realFamilies) return { ok: false, error: "test-families-only", line: TEST_FAMILIES_ONLY };
    const lower = await deps.placedLower(childId);
    if (lower) return { ok: false, error: "placed-lower", line: lower };
    if (!family.deliveredBook1) return { ok: false, error: "no-delivered-book", line: "Book 1 has not been delivered yet." };
    const outcome = await prepare({ kind: "admin", workbookId: family.deliveredBook1, actor: admin }, deps.now());
    if (outcome.status === "refused" && outcome.reason === "admin-required") return { ok: false, error: "not-found", line: "Not found." };
    const line = nextBookLine(outcome, family.zone);
    return outcome.status === "refused" ? { ok: false, error: "refused", line } : { ok: true, line };
  } catch {
    return { ok: false, error: "unavailable", line: TRY_AGAIN };
  }
}
