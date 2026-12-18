import { monitorProduct } from "@/lib/product-monitoring";
import { recordWorkbookStart, type RecordStartResult, type WorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start";
import type { StoredAttemptV2 } from "./types";

export interface AttemptStartDeps {
  store: WorkbookStartStore;
  isRushed: (stored: StoredAttemptV2) => boolean | Promise<boolean>;
}

export async function settleAttemptStart(start: AttemptStartDeps | undefined, stored: StoredAttemptV2 | null): Promise<RecordStartResult | { status: "rushed" } | null> {
  const attempt = stored?.attempt;
  if (!start || !stored || !attempt || attempt.status !== "completed" || !attempt.childId || !attempt.result) return null;
  try {
    if (!attempt.retakeOf && await start.isRushed(stored)) return { status: "rushed" };
    const done = await recordWorkbookStart(start.store, { id: attempt.id, result: attempt.result });
    if (done.status === "refused") monitorProduct("workbook.v2_start_failed", { step: "snapshot" });
    return done;
  } catch {
    monitorProduct("workbook.v2_start_failed", { step: "start" });
    return null;
  }
}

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
