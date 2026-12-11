import { isUuid } from "@/lib/workbook-content";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { compileApprovedComposition, type ApprovedComposition, type SupplementalOwnerApproval } from "./approved-composition";
import type { ApprovalBinding, FrozenReleasePin, PublishRequest } from "./types";

export const APPROVAL_MISMATCH = "the approved plan does not match this workbook request";
export const APPROVED_INPUT_UNAVAILABLE = "the pinned approved workbook input is unavailable";
export const ISSUE_AUTHORITY_REQUIRED = "this approved plan has no current authority to issue";
export const FIRST_BOOK_ONLY = "an approved first-book plan requires workbook number 1";
export const UNTRUSTED_ISSUANCE_FIELDS = "an ordinary book request cannot supply approval or question pins";

export function hasIssuanceFields(request: unknown): boolean {
  if (!isRecord(request)) return false;
  return Object.hasOwn(request, "approval") || Object.hasOwn(request, "issue") || Object.hasOwn(request, "compositionHash") || Object.hasOwn(request, "pins")
    || (Array.isArray(request.sheets) && request.sheets.some((sheet) => isRecord(sheet) && Object.hasOwn(sheet, "pins")));
}

/** This repository port is supplied by the trusted caller, never from the publish HTTP body. */
export interface ApprovedBookSource {
  /** Returns only an authorized approval for the named plan, or null if it is absent or withdrawn. */
  approval(id: string): Promise<{
    id: string;
    approvedBy: string;
    release: FrozenReleasePin;
    plan: Omit<PublishRequest, "snapshot" | "volume">;
    exact?: { digest: string; faces: ApprovedComposition };
  } | null>;
  /** Returns a separate, current issue decision by an authenticated issuer for these exact approved bytes. */
  issue(keys: ApprovedBookKeys, approvalDigest: string): Promise<{
    id: string;
    authorizedBy: string;
    approvalDigest: string;
  } | null>;
  /** Loads one stored release, checks its manifest and snapshot, and returns the current approved owner records on that release. */
  release(id: string): Promise<(FrozenReleasePin & { scope: "full" | "test"; snapshot: unknown; ownerApprovals?: readonly SupplementalOwnerApproval[] }) | null>;
}

/** Seal the ordered proof to the selected child, request and frozen release before allocation. */
export function exactApprovalDigest(plan: Omit<PublishRequest, "snapshot" | "volume">, release: FrozenReleasePin, faces: ApprovedComposition): string {
  return sha256(canonicalJson({ plan, release, faces }));
}

export interface ApprovedBookKeys {
  approvalId: string;
  childId: string;
  requestKey: string;
}

const digest = /^[0-9a-f]{64}$/;

export async function readApprovedBook(source: ApprovedBookSource, keys: ApprovedBookKeys, expected?: ApprovalBinding): Promise<
  { ok: true; request: PublishRequest; binding: ApprovalBinding } | { ok: false; problem: string }
> {
  if (!isUuid(keys.childId) || typeof keys.approvalId !== "string" || !keys.approvalId.trim()) {
    return { ok: false, problem: APPROVAL_MISMATCH };
  }
  const loaded = await source.approval(keys.approvalId);
  if (!loaded) return { ok: false, problem: APPROVED_INPUT_UNAVAILABLE };
  const copied = plainCopy("The approved plan", loaded);
  if (!copied.ok || !isRecord(copied.value) || !isRecord(copied.value.plan) || !isRecord(copied.value.release)) {
    return { ok: false, problem: APPROVAL_MISMATCH };
  }
  const approval = copied.value as unknown as typeof loaded;
  const { id, approvedBy, release, plan, exact } = approval;
  if (id !== keys.approvalId || !isUuid(approvedBy)
    || plan.childId !== keys.childId || plan.requestKey !== keys.requestKey
    || Object.hasOwn(plan, "snapshot") || Object.hasOwn(plan, "volume") || Object.hasOwn(plan, "position")
    || !Array.isArray(plan.sheets) || plan.sheets.some(sheet => !isRecord(sheet) || sheet.attempt !== 1)
    || hasIssuanceFields(plan)) {
    return { ok: false, problem: APPROVAL_MISMATCH };
  }
  const { id: releaseId, name, version, contentHash, manifestHash } = release;
  if (typeof releaseId !== "string" || !releaseId || typeof name !== "string" || !name
    || !Number.isSafeInteger(version) || version < 1
    || typeof contentHash !== "string" || !digest.test(contentHash) || typeof manifestHash !== "string" || !digest.test(manifestHash)) {
    return { ok: false, problem: APPROVED_INPUT_UNAVAILABLE };
  }
  const approvalDigest = sha256(canonicalJson(copied.value));
  if (expected && approvalDigest !== expected.digest) return { ok: false, problem: APPROVAL_MISMATCH };
  const issue = await source.issue(keys, approvalDigest);
  if (!issue || typeof issue.id !== "string" || !issue.id.trim()
    || !isUuid(issue.authorizedBy) || issue.approvalDigest !== approvalDigest) {
    return { ok: false, problem: ISSUE_AUTHORITY_REQUIRED };
  }
  const binding: ApprovalBinding = {
    id, approvedBy, release: { id: releaseId, name, version, contentHash, manifestHash },
    digest: approvalDigest, issue: { id: issue.id, authorizedBy: issue.authorizedBy },
  };

  const frozen = await source.release(releaseId);
  if (!frozen || frozen.scope !== "full" || frozen.id !== releaseId || frozen.name !== name
    || frozen.version !== version || frozen.contentHash !== contentHash || frozen.manifestHash !== manifestHash) {
    return { ok: false, problem: APPROVED_INPUT_UNAVAILABLE };
  }
  const content = plainCopy("The approved release", frozen.snapshot);
  if (!content.ok || !isRecord(content.value) || content.value.id !== name || sha256(canonicalJson(content.value)) !== contentHash) {
    return { ok: false, problem: APPROVED_INPUT_UNAVAILABLE };
  }
  const request = { ...plan, snapshot: content.value };
  if (exact !== undefined) {
    if (!isRecord(exact) || !isRecord(exact.faces) || exactApprovalDigest(plan, binding.release, exact.faces) !== exact.digest) {
      return { ok: false, problem: "the approved exact face order or question pins changed" };
    }
    const compiled = compileApprovedComposition(request, contentHash, exact.faces, frozen.ownerApprovals ?? []);
    if (!compiled.ok) return compiled;
    binding.composition = compiled.composition;
    if (expected && !sameApproval(binding, expected)) return { ok: false, problem: APPROVAL_MISMATCH };
    return { ok: true, request: compiled.request, binding };
  }
  if (expected && !sameApproval(binding, expected)) return { ok: false, problem: APPROVAL_MISMATCH };
  return { ok: true, request, binding };
}

export const sameApproval = (left: ApprovalBinding | undefined, right: ApprovalBinding | undefined): boolean =>
  canonicalJson(left ?? null) === canonicalJson(right ?? null);
