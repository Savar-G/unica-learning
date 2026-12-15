import { readSnapshot, type SnapshotRead } from "@/lib/workbook-v2-bank/snapshot-read";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import type { SupplementalOwnerApproval } from "./approved-composition";
import type { ApprovedBookSource } from "./approved-request";

export type CheckedRelease = Pick<Extract<SnapshotRead, { ok: true }>, "meta" | "snapshot">;

interface ApprovedBookDecisions extends Pick<ApprovedBookSource, "approval" | "issue"> {
  /** Reads current decisions by authenticated owners that were bound to this stored release. */
  owners(release: CheckedRelease): Promise<readonly SupplementalOwnerApproval[] | null>;
}

/** Read the actual stored items and verify both release hashes before consulting its owner decisions. */
export function approvedBookSource(bank: BankStore, decisions: ApprovedBookDecisions): ApprovedBookSource {
  return {
    approval: id => decisions.approval(id),
    issue: (keys, digest) => decisions.issue(keys, digest),
    async release(id) {
      const read = await readSnapshot(bank, id);
      if (!read.ok || read.meta.id !== id || read.meta.scope === "test") return null;
      const { meta, snapshot } = read;
      const ownerApprovals = await decisions.owners({ meta, snapshot });
      if (ownerApprovals === null) return null;
      return {
        id, name: meta.name, version: meta.version, contentHash: meta.content_hash, manifestHash: meta.manifest_hash,
        scope: "full", snapshot, ownerApprovals,
      };
    },
  };
}
