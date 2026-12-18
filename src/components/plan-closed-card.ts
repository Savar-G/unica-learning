import type { ClosedPlan } from "@/lib/plan-access";

export const noteGivesCardReason = (closed: ClosedPlan | null | undefined, childName: string): boolean =>
  closed?.reason === "payment_failed" && (closed.child === null || closed.child === childName);
