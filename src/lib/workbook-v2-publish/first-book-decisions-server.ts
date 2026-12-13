import "server-only";

import { isUuid } from "@/lib/workbook-content";
import { latestReviewOf } from "@/lib/workbook-v2-bank/reviews";
import { INPUTS_HASH, sheetInputsOf, snapshotSheetInputs } from "@/lib/workbook-v2-bank/sheet-inputs";
import { freezeSnapshot, hashOf } from "@/lib/workbook-v2-bank/snapshot-items";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import type { SupplementalOwnerApproval } from "./approved-composition";
import type { ApprovedBookKeys, ApprovedBookSource } from "./approved-request";
import { approvedBookSource, type CheckedRelease } from "./approved-source";

interface FrozenOwnerDecision extends SupplementalOwnerApproval {
  releaseId: string;
  levelId: string;
  status: "approved" | "withdrawn";
}

interface IssueDecision extends ApprovedBookKeys {
  id: string;
  authorizedBy: string;
  approvalDigest: string;
  status: "authorized" | "withdrawn";
}

/** Private read contract. The scope checks require explicit grants independent of admin membership. */
export interface FirstBookDecisionStore {
  /** Current heads (including withdrawals) joined to authenticated reviews and their separately authorized freeze. */
  owners(release: CheckedRelease): Promise<readonly FrozenOwnerDecision[] | null>;
  /** Current head for the entire request, including withdrawals, with the authenticated actor captured at decision time. */
  issue(keys: ApprovedBookKeys): Promise<IssueDecision | null>;
  canApproveSupplement(accountId: string, levelId: string, sheetId: string): Promise<boolean>;
  canAuthorizeIssue(accountId: string, keys: ApprovedBookKeys, approvalDigest: string): Promise<boolean>;
}

const nonempty = (value: unknown) => typeof value === "string" && value.trim().length > 0;

async function readOwners(bank: BankStore, store: FirstBookDecisionStore, { meta, snapshot }: CheckedRelease) {
  const decisions = await store.owners({ meta, snapshot });
  if (decisions === null) return null;
  if (!decisions.length || !Array.isArray(snapshot.sheets)) return [];
  const rows = await bank.readLevel(meta.level_id);
  if (rows.level?.id !== meta.level_id || rows.level.status === "retired") return [];
  const latest = latestReviewOf(await bank.readReviews(meta.level_id));
  const inputsOf = sheetInputsOf(rows);
  const frozenInputsOf = snapshotSheetInputs(snapshot);
  // A full freeze copies only the word problems, scenarios and region packs that a live sheet draws on (UNI-404), so the
  // pages of a frozen sheet with a story row hash as the working copy does with the unused ones left out.
  const working = freezeSnapshot(rows, String(snapshot.id));
  const freezeInputsOf = working ? snapshotSheetInputs(working) : () => null;
  const approvals: SupplementalOwnerApproval[] = [];

  for (const { levelId, releaseId, status, sheetId, revision, decisionId, approvedBy, inputsHash, frozenSheetHash } of decisions) {
    if (releaseId !== meta.id || levelId !== meta.level_id || status !== "approved"
      || decisions.filter(row => row.sheetId === sheetId).length !== 1
      || !isUuid(approvedBy) || !Number.isSafeInteger(decisionId) || decisionId < 1
      || !Number.isSafeInteger(revision) || revision < 1
      || typeof inputsHash !== "string" || !INPUTS_HASH.test(inputsHash)) continue;
    const live = rows.sheets.find(sheet => sheet.sheet_id === sheetId && sheet.status !== "retired");
    if (live?.level_id !== levelId || live.revision !== revision) continue;
    const review = latest({ kind: "sheet", key: sheetId, revision });
    if (review?.id !== decisionId || review.level_id !== levelId || review.decision !== "approved"
      || review.inputs_hash !== inputsHash || inputsOf(sheetId) !== inputsHash) continue;
    const frozen = snapshot.sheets.find(sheet => isRecord(sheet) && sheet.id === sheetId);
    if (!isRecord(frozen) || !isRecord(frozen.front) || !Array.isArray(frozen.front.supplementalFaces)
      || !frozen.front.supplementalFaces.length || hashOf(frozen) !== frozenSheetHash
      || (frozenInputsOf(sheetId) !== inputsHash && frozenInputsOf(sheetId) !== freezeInputsOf(sheetId))) continue;
    if (await store.canApproveSupplement(approvedBy, levelId, sheetId) !== true) continue;
    approvals.push({ sheetId, revision, decisionId, approvedBy, inputsHash, frozenSheetHash });
  }
  return approvals;
}

/** A trusted caller also supplies its authorized plan reader. With no authority store, issue and owner reads deny. */
export function firstBookDecisionSource(
  bank: BankStore,
  approval: ApprovedBookSource["approval"],
  store?: FirstBookDecisionStore,
): ApprovedBookSource {
  return approvedBookSource(bank, {
    approval,
    owners: release => store ? readOwners(bank, store, release) : Promise.resolve([]),
    async issue(keys, approvalDigest) {
      if (!store || !nonempty(keys.approvalId) || !isUuid(keys.childId) || !nonempty(keys.requestKey)
        || typeof approvalDigest !== "string" || !INPUTS_HASH.test(approvalDigest)) return null;
      const row = await store.issue(keys);
      if (!row || row.status !== "authorized" || !nonempty(row.id) || !isUuid(row.authorizedBy)
        || row.approvalId !== keys.approvalId || row.childId !== keys.childId
        || row.requestKey !== keys.requestKey || row.approvalDigest !== approvalDigest
        || await store.canAuthorizeIssue(row.authorizedBy, keys, approvalDigest) !== true) return null;
      return { id: row.id, authorizedBy: row.authorizedBy, approvalDigest };
    },
  });
}
