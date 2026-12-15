import "server-only";

import { findUnknownKeysDeep } from "@/lib/input-validation";
import { isUuid } from "@/lib/workbook-content";
import { INPUTS_HASH } from "@/lib/workbook-v2-bank/sheet-inputs";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { SupplementalOwnerApproval } from "./approved-composition";
import { readApprovedBook, sameApproval, type ApprovedBookKeys, type ApprovedBookSource } from "./approved-request";
import { firstBookDecisionSource, type FirstBookDecisionStore } from "./first-book-decisions-server";
import { allocationOf, REQUEST_KEY } from "./input";
import { historyScope } from "./printed-history";
import type { FrozenReleasePin, V2PublishStore, V2Storage } from "./types";

type Plan = NonNullable<Awaited<ReturnType<ApprovedBookSource["approval"]>>>;
type Issue = NonNullable<Awaited<ReturnType<FirstBookDecisionStore["issue"]>>>;
type GrantScope =
  | ({ action: "approve-plan" | "authorize-issue"; approvalDigest: string } & ApprovedBookKeys)
  | { action: "approve-supplement"; levelId: string; sheetId: string }
  | { action: "freeze"; release: FrozenReleasePin; levelId: string; levelVersion: string };

/** Private current records and grants. Authorized operations capture verified Auth UUIDs.
 * Decision IDs fix their actor, content and grant reference. Replacement uses a new decision ID.
 */
export interface FirstBookAuthorityRecords {
  plan(id: string): Promise<{ record: Plan; grantId: string; withdrawnAt: string | null } | null>;
  /** Look up the current head for the entire tuple, including withdrawal, without filtering by digest. */
  issue(keys: ApprovedBookKeys): Promise<(Issue & { grantId: string }) | null>;
  /** Read the fence's freeze record joined to the exact release at this checked level version.
   * Storage compares the freeze and live timestamps at database precision (freeze <= live).
   */
  freeze(releaseId: string, checkedLevelVersion: string): Promise<{
    release_id: string;
    gate_id: string;
    frozen_by: string;
    level_version: string;
    owners: Readonly<Record<string, SupplementalOwnerApproval & { grantId: string }>>;
    withdrawn_at: string | null;
  } | null>;
  /** The exact grant ID, verified actor and action/scope must match one active grant. The gate ID is the freeze grant. */
  hasGrant(grantId: string, accountId: string, scope: GrantScope): Promise<boolean>;
}

const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const ownerFields = {
  sheetId: true, revision: true, decisionId: true, approvedBy: true, inputsHash: true, frozenSheetHash: true,
} satisfies Record<keyof SupplementalOwnerApproval, true>;

/** Read in one consistent database scope. This decision can precede reservation and conveys no allocation authority. */
export async function readFirstBookApproval(bank: BankStore, keys: ApprovedBookKeys, records?: FirstBookAuthorityRecords) {
  if (!records || !nonempty(keys.approvalId) || !isUuid(keys.childId)
    || !nonempty(keys.requestKey) || !REQUEST_KEY.test(keys.requestKey)) return null;
  const plan = await records.plan(keys.approvalId);
  if (!plan || plan.withdrawnAt !== null || plan.record.id !== keys.approvalId || !isUuid(plan.record.approvedBy)
    || !nonempty(plan.grantId)) return null;
  const approvalDigest = sha256(canonicalJson(plan.record));
  const planGrantId = plan.grantId;
  const planScope = { ...keys, action: "approve-plan", approvalDigest } as const;
  if (await records.hasGrant(planGrantId, plan.record.approvedBy, planScope) !== true) return null;
  const issue = await records.issue(keys);
  if (!issue || !nonempty(issue.grantId)) return null;
  let checkedLevelVersion: string | undefined;
  let freeze: Awaited<ReturnType<FirstBookAuthorityRecords["freeze"]>> = null;
  const source = firstBookDecisionSource(bank, async id => {
    if (id !== keys.approvalId) return null;
    const current = await records.plan(id);
    if (!current || current.withdrawnAt !== null || current.grantId !== planGrantId
      || sha256(canonicalJson(current.record)) !== approvalDigest
      || await records.hasGrant(planGrantId, current.record.approvedBy, planScope) !== true) return null;
    return current.record;
  }, {
    issue: async () => issue,
    canAuthorizeIssue: (accountId, target, digest) =>
      records.hasGrant(issue.grantId, accountId, { ...target, action: "authorize-issue", approvalDigest: digest }),
    async owners({ meta }) {
      const releaseId = meta.id;
      const { level, version } = await bank.readLevel(meta.level_id);
      if (level?.id !== meta.level_id || level.status === "retired" || !nonempty(version)) return null;
      freeze = await records.freeze(releaseId, version);
      if (!freeze || freeze.release_id !== releaseId || freeze.withdrawn_at !== null || !isUuid(freeze.frozen_by)
        || !nonempty(freeze.gate_id) || !nonempty(freeze.level_version)) return null;
      const release = { id: meta.id, name: meta.name, version: meta.version, contentHash: meta.content_hash, manifestHash: meta.manifest_hash };
      if (await records.hasGrant(freeze.gate_id, freeze.frozen_by, {
        action: "freeze", release, levelId: meta.level_id, levelVersion: freeze.level_version,
      }) !== true) return null;
      checkedLevelVersion = version;
      return Object.entries(freeze.owners).flatMap(([sheetId, { grantId, ...owner }]) =>
        sheetId === owner.sheetId && nonempty(grantId) && !findUnknownKeysDeep(owner, ownerFields).length
          ? [{ ...owner, releaseId, levelId: meta.level_id, status: "approved" }]
          : []);
    },
    async canApproveSupplement(accountId, levelId, sheetId) {
      const owner = freeze?.owners[sheetId];
      return !!owner && owner.approvedBy === accountId && nonempty(owner.grantId)
        && await records.hasGrant(owner.grantId, accountId, { action: "approve-supplement", levelId, sheetId }) === true;
    },
  });
  const result = await readApprovedBook(source, keys);
  if (!result.ok || !checkedLevelVersion || result.binding.digest !== approvalDigest) return null;
  // The private job can reuse the checked reader. It must read the current records
  // again to reserve, and the binder still revalidates the saved reservation under lock.
  return { ...result, source, checkedLevelVersion, planGrantId, issueGrantId: issue.grantId };
}

/** Derive a candidate for the installed commit fence from one locked transaction's reads.
 * A separate authorized operation owns insertion. This reader cannot reserve, repair files or write authority.
 */
export async function prepareFirstBookIssueBinding(
  deps: {
    bank: BankStore;
    records?: FirstBookAuthorityRecords;
    store: Pick<V2PublishStore, "family" | "findAllocation" | "history">;
    files: Pick<V2Storage, "get">;
  },
  keys: ApprovedBookKeys,
) {
  const current = await readFirstBookApproval(deps.bank, keys, deps.records);
  if (!current) return null;
  const { request, binding } = current;
  const family = await deps.store.family(keys.childId);
  if (family.status !== "test" || !isUuid(family.parentId)) return null;
  const active = await deps.store.findAllocation(keys.requestKey, keys.childId, family.parentId);
  if (!active || active.workbookNumber !== 1 || active.childId !== keys.childId || active.requestKey !== keys.requestKey
    || active.parentId !== family.parentId || !isUuid(active.workbookId) || !INPUTS_HASH.test(active.inputHash)) return null;
  const { allocation } = active;
  const { approval, inputDigest } = allocation;
  if (!approval || !sameApproval(approval, binding) || !inputDigest || !INPUTS_HASH.test(inputDigest)
    || !allocation.historyVersion || active.inputPath !== `${active.parentId}/${active.workbookId}/${active.inputHash}.json`) return null;

  const bytes = await deps.files.get(active.inputPath);
  if (!bytes || sha256(bytes) !== inputDigest) return null;
  const familyRegion = allocation.regionFromFamily ? allocation.book.region : undefined;
  const scope = historyScope(request, familyRegion, allocation.historyFormat === undefined, binding.composition);
  if (Array.isArray(scope)) return null;
  const issued = await deps.store.history(active.childId, active.parentId, scope);
  if (issued.version !== allocation.historyVersion) return null;
  const planned = allocationOf(request, {
    workbookId: active.workbookId, qrTokens: allocation.qrTokens, allocatedAt: active.allocatedAt, parentId: active.parentId,
    history: issued.history, historyVersion: issued.version, familyRegion, approval: binding, previousApproval: approval,
  });
  if (!planned.ok || planned.candidate.inputHash !== active.inputHash || sha256(planned.input) !== inputDigest
    || canonicalJson(planned.candidate.allocation) !== canonicalJson(allocation)) return null;

  // A future authorized writer must use the same locked read scope through insert, then keep withdrawal terminal.
  return {
    child_id: active.childId, parent_id: active.parentId, request_key: active.requestKey, workbook_id: active.workbookId,
    input_hash: active.inputHash, input_digest: inputDigest, checked_level_version: current.checkedLevelVersion,
    plan_actor: binding.approvedBy, plan_grant_id: current.planGrantId,
    issue_actor: binding.issue.authorizedBy, issue_grant_id: current.issueGrantId,
    approval,
  };
}
