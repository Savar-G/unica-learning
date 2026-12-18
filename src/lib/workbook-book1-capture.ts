import "server-only";
import { createHash } from "node:crypto";
import { captureBook1Baseline, type Book1CaptureDeps, type StoredBook1Baseline } from "./workbook-book1-store";

export interface Book1CaptureTarget { runId: string; draftId: string; revision: number; parentId: string; childId: string; actorId: string }

export interface Book1PendingStore {
  existing(draftId: string, revision: number): Promise<{ id: string; runId: string } | null>;
  due(limit: number): Promise<Book1CaptureTarget[]>;
  tried(target: Book1CaptureTarget): Promise<void>;
  pending(target: Book1CaptureTarget, reason: string): Promise<"saved" | "duplicate" | "baseline" | "refused">;
}

export type Book1SiteDeps = Omit<Book1CaptureDeps, "recovery" | "beforeSave"> & {
  build: string | null;
  activity?(draftId: string): Promise<boolean>;
};

export type Book1Settled =
  | { status: "saved" | "duplicate" | "existing"; baseline: StoredBook1Baseline }
  | { status: "retry"; reason: string }
  | { status: "pending" | "refused"; reason: string };

const RETRY = new Set(["unavailable", "conflict", "saved-baseline-unavailable", "deploy-build-unknown"]);

export function book1BaselineId(draftId: string, revision: number): string {
  const h = createHash("sha256").update(`workbook_book1_baselines:${draftId.toLowerCase()}:${revision}`, "utf8").digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function pendingReason(refusal: string): string {
  if (refusal === "planning-recovery-unavailable") return "planning-capture-missing";
  const r = refusal.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return r || "refused";
}

export async function settleBook1Baseline(deps: Book1SiteDeps, store: Book1PendingStore, t: Book1CaptureTarget,
  o: { recordPending: boolean }): Promise<Book1Settled> {
  const bound = await store.existing(t.draftId, t.revision);
  if (bound) {
    const scope = { parentId: t.parentId, childId: t.childId, runId: bound.runId, draftId: t.draftId };
    const baseline = await deps.repository.read(t.actorId, scope, bound.id);
    return baseline ? { status: "existing", baseline } : { status: "retry", reason: "existing-baseline-unreadable" };
  }
  const result = await captureBook1Baseline({ draft: deps.draft, frame: deps.frame, repository: deps.repository, curricula: deps.curricula,
    beforeSave: () => siteGate(deps, t) },
    { id: book1BaselineId(t.draftId, t.revision), actorId: t.actorId, parentId: t.parentId, childId: t.childId, runId: t.runId, revision: t.revision });
  if (result.status !== "refused") return result;
  if (RETRY.has(result.reason)) return { status: "retry", reason: result.reason };
  if (!o.recordPending) return { status: "refused", reason: result.reason };
  const reason = pendingReason(result.reason);
  const recorded = await store.pending(t, reason);
  if (recorded === "baseline") {
    return settleBook1Baseline(deps, store, t, { recordPending: false });
  }
  if (recorded === "refused") return { status: "retry", reason: "pending-refused" };
  return { status: "pending", reason };
}

async function siteGate(deps: Book1SiteDeps, t: Book1CaptureTarget): Promise<string | null> {
  if (await deps.activity?.(t.draftId)) return "activity-before-boundary";
  const framed = await deps.frame(t.runId);
  if (!deps.build) return "deploy-build-unknown";
  if (framed?.frame.versions.build !== deps.build) return "planned-on-another-build";
  return null;
}

export interface Book1ReconcileResult { due: number; saved: number; existing: number; pending: number; retry: number; failed: number }

export async function reconcileBook1Baselines(deps: Book1SiteDeps, store: Book1PendingStore,
  o: { limit: number; inTime?: () => boolean }): Promise<Book1ReconcileResult> {
  const due = await store.due(o.limit);
  const r: Book1ReconcileResult = { due: due.length, saved: 0, existing: 0, pending: 0, retry: 0, failed: 0 };
  for (const t of due) {
    if (o.inTime && !o.inTime()) break;
    try {
      await store.tried(t);
      const s = await settleBook1Baseline(deps, store, t, { recordPending: true });
      if (s.status === "saved" || s.status === "duplicate") r.saved++;
      else if (s.status === "existing") r.existing++;
      else if (s.status === "pending") r.pending++;
      else r.retry++;
    } catch {
      r.failed++;
    }
  }
  return r;
}
