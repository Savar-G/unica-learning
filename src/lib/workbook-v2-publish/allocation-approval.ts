import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { AllocationApprovalBinding, ApprovalBinding, ReferencedApprovalBinding } from "./types";

export function hasPairsReference(approval: AllocationApprovalBinding | undefined): approval is ReferencedApprovalBinding {
  const composition = approval?.composition;
  return !!composition && typeof composition === "object" && "pairsSha256" in composition;
}

export function approvalForAllocation(
  approval: ApprovalBinding | undefined,
  previous?: AllocationApprovalBinding,
): AllocationApprovalBinding | undefined {
  if (!approval?.composition || (previous?.composition && !hasPairsReference(previous))) return approval;
  const { pairs, ...composition } = approval.composition;
  return { ...approval, composition: { ...composition, pairsSha256: sha256(canonicalJson(pairs)) } };
}

/** Read either reservation format against the full approval. Allocation retries compare their stored representation exactly. */
export function sameApproval(left: AllocationApprovalBinding | undefined, right: AllocationApprovalBinding | undefined): boolean {
  if (hasPairsReference(left) && !hasPairsReference(right)) right = approvalForAllocation(right);
  if (hasPairsReference(right) && !hasPairsReference(left)) left = approvalForAllocation(left);
  return canonicalJson(left ?? null) === canonicalJson(right ?? null);
}
