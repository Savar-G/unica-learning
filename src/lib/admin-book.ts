import { STAGES, type Stage } from "@/lib/admin-production";
import type { OpenWorkbookStatus } from "@/lib/workbook-content";

export function workbookStage(status: OpenWorkbookStatus, delivered: boolean): Stage {
  if (status === "draft") return "review";
  if (status === "shipped") return delivered ? "delivered" : "shipped";
  return status;
}

export type StepState = "done" | "now" | "later";

export function stageTrack(stage: Stage): { stage: Stage; state: StepState }[] {
  const at = STAGES.indexOf(stage);
  return STAGES.map((s, i) => ({ stage: s, state: i < at || (stage === "delivered" && i === at) ? "done" : i === at ? "now" : "later" }));
}

export type PrintStep = "approve" | "print" | "ship" | "deliver";

export function printSteps(status: OpenWorkbookStatus, delivered: boolean): { step: PrintStep; state: StepState }[] {
  const next: PrintStep | null = status === "draft" ? "approve" : status === "approved" ? "print" : status === "printed" ? "ship" : delivered ? null : "deliver";
  const order: PrintStep[] = ["approve", "print", "ship", "deliver"];
  const at = next === null ? order.length : order.indexOf(next);
  return order.map((step, i) => ({ step, state: i < at ? "done" : i === at ? "now" : "later" }));
}
