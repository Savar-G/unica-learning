// Where Workbook 1 starts, from a finished attempt (UNI-364, report v2 "Start commitment"). Once an attempt is both
// finished and claimed (a parent's own test finishing, or a finished test being claimed), the attempt service decides
// its start once through recordWorkbookStart: the first such attempt of a child writes it, and the attempt records
// whether it did in the same transaction. A rushed attempt decides nothing here; its start is written only by a finished
// retake or an accepted checkout (UNI-372, UNI-367). A failure never changes the test's answer: the attempt stays
// undecided and the next read of it, or its claim, tries again.
import { monitorProduct } from "@/lib/product-monitoring";
import { recordWorkbookStart, type RecordStartResult, type WorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start";
import type { StoredAttemptV2 } from "./types";

export interface AttemptStartDeps {
  store: WorkbookStartStore;
  /**
   * Whether the attempt was clearly rushed. Rushed detection is UNI-372; until it exists no attempt is rushed.
   */
  isRushed?: (stored: StoredAttemptV2) => boolean | Promise<boolean>;
}

/** No attempt is rushed until UNI-372 sets the rule. */
export const notRushed = (): boolean => false;

/** The start outcome, or null when the attempt is not finished and claimed. Errors are reported, never thrown. */
export async function settleAttemptStart(start: AttemptStartDeps | undefined, stored: StoredAttemptV2 | null): Promise<RecordStartResult | { status: "rushed" } | null> {
  const attempt = stored?.attempt;
  if (!start || !stored || !attempt || attempt.status !== "completed" || !attempt.childId || !attempt.result) return null;
  try {
    if (!attempt.retakeOf && await (start.isRushed ?? notRushed)(stored)) return { status: "rushed" };
    const done = await recordWorkbookStart(start.store, { id: attempt.id, result: attempt.result });
    // A start deferred because its level is not live yet (frozen for the placement test only, UNI-330) is expected, so it
    // is not reported; the attempt stays undecided and a later read writes the start once the level is live.
    if (done.status === "refused") monitorProduct("workbook.v2_start_failed", { step: "snapshot" });
    return done;
  } catch {
    monitorProduct("workbook.v2_start_failed", { step: "start" });
    return null;
  }
}

/**
 * A claim's start: the attempt is read again inside the same best-effort boundary, so a claim that committed is always
 * answered as claimed. A failed read is reported (step `read`) and the next read of the test tries again.
 */
export async function settleClaimedStart(start: AttemptStartDeps, read: () => Promise<StoredAttemptV2 | null>): Promise<RecordStartResult | { status: "rushed" } | null> {
  let stored: StoredAttemptV2 | null;
  try {
    stored = await read();
  } catch {
    monitorProduct("workbook.v2_start_failed", { step: "read" });
    return null;
  }
  return settleAttemptStart(start, stored);
}
