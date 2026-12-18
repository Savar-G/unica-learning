import "server-only";
import { nextBookIssuedSkills, planNextBookFromSnapshot, type NextBookSnapshot } from "./workbook-next-book-snapshot";
import type { FrozenNextBookSnapshot, NextBookPlanner } from "./next-book-snapshot";
import type { NextBookServerOptions } from "./next-book-snapshot-server";

export const NEXT_BOOK_REAL_FAMILIES = false;

export const BOOK1_RECORD_UNAVAILABLE = "The Book 1 starting record is unavailable.";
export const SCOPE_MISMATCH = "The snapshot scope does not match its capture.";

export function plannerScope(f: Pick<FrozenNextBookSnapshot, "revision" | "reason">): NextBookSnapshot["scope"] {
  if (f.revision > 1) return "later-book";
  return f.reason === "day7_scanned" ? "day7" : "backstop";
}

export function plannerSnapshot(f: FrozenNextBookSnapshot): NextBookSnapshot | null {
  const issuedSkills = nextBookIssuedSkills(f.sources);
  if (!issuedSkills) return null;
  return { id: f.id, workbookId: f.sourceWorkbookId, cutoff: f.frozenAt, scope: plannerScope(f), issuedSkills };
}

export function snapshotPlanner(plan: typeof planNextBookFromSnapshot = planNextBookFromSnapshot): NextBookPlanner {
  return {
    async plan({ frozen }) {
      const snapshot = plannerSnapshot(frozen);
      if (!snapshot) return { ok: false, reason: BOOK1_RECORD_UNAVAILABLE };
      if (frozen.scope.request !== snapshot.scope) return { ok: false, reason: SCOPE_MISMATCH };
      const answer = plan({ sources: frozen.sources, snapshot });
      if (!answer.ok) return { ok: false, reason: answer.reason };
      return {
        ok: true, planHash: answer.planHash, planningInput: answer.planningInput, plan: answer.plan,
        consumed: answer.consumed.map(c => ({ key: c.key, version: c.effectiveVersion, firstVersion: c.firstVersion,
          ...(c.correctionIds ? { correctionIds: c.correctionIds } : {}) })),
        held: answer.held,
      };
    },
  };
}

export function nextBookPlanner(): NextBookPlanner | null {
  return snapshotPlanner();
}

export function nextBookWiring(planner = nextBookPlanner()): NextBookServerOptions | null {
  return planner ? { planner, testOnly: !NEXT_BOOK_REAL_FAMILIES } : null;
}
