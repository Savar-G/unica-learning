import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { approvalForAllocation, hasPairsReference, sameApproval } from "./allocation-approval";
import type { SavedInput } from "./input";
import { readSavedInput } from "./replay";
import type { AllocationApprovalBinding, V2Storage } from "./types";

export class V2FileDownloadError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

export function matchesSavedApproval(saved: SavedInput, approval: AllocationApprovalBinding | undefined): boolean {
  const full = saved.approval;
  if (hasPairsReference(full)) return false;
  if (hasPairsReference(approval) && !Array.isArray(full?.composition?.pairs)) return false;
  return sameApproval(full, approval);
}

export function parseSavedBook(bytes: Uint8Array): SavedInput | string | null {
  try {
    return readSavedInput(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

const canonicalApproval = (a: AllocationApprovalBinding | undefined, b: AllocationApprovalBinding) =>
  canonicalJson(a) === canonicalJson(b);

/** One reader per request. Store only verified input and compare the current reservation on every read. */
export function savedApprovedInputReader(files: Pick<V2Storage, "get">) {
  const verified = new Map<string, { path: string; saved: SavedInput; approval: AllocationApprovalBinding | undefined }>();
  return async (path: string, digest: string, approval: AllocationApprovalBinding): Promise<SavedInput> => {
    const cached = verified.get(digest);
    if (cached && cached.path === path) {
      if (canonicalApproval(cached.approval, approval)) return cached.saved;
      throw new Error("composed workbook input: approval or pairs differ");
    }
    const bytes = await files.get(path).catch((error: unknown) => {
      if (!(error instanceof V2FileDownloadError) || !error.retryable) throw error;
      return files.get(path);
    }).catch(() => { throw new Error("composed workbook input: Storage read failed"); });
    if (bytes === null) throw new Error("composed workbook input: object missing");
    if (sha256(bytes) !== digest) throw new Error("composed workbook input: digest differs");
    const parsed = parseSavedBook(bytes);
    if (!parsed || typeof parsed === "string") throw new Error("composed workbook input: invalid format");
    const actual = parsed.approval;
    const comparison = hasPairsReference(approval) && Array.isArray(actual?.composition?.pairs)
      ? approvalForAllocation(actual) : actual;
    if (hasPairsReference(actual) || !canonicalApproval(comparison, approval)) {
      throw new Error("composed workbook input: approval or pairs differ");
    }
    verified.set(digest, { path, saved: parsed, approval: comparison });
    return parsed;
  };
}
