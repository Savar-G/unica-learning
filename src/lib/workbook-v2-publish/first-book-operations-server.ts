import "server-only";

import { sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { sameApproval, type ApprovedBookKeys } from "./approved-request";
import { prepareFirstBookIssueBinding, type FirstBookAuthorityRecords } from "./first-book-authority-server";
import { REQUEST_KEY } from "./input";
import type { FirstBookBinding, SavedFirstBook } from "./job";

/** One checked-out connection to the primary database, held through commit. */
export interface FirstBookConnection {
  query<Row extends object>(sql: string, values?: unknown[]): Promise<{ rows: Row[] }>;
}

type Preparation = Omit<Parameters<typeof prepareFirstBookIssueBinding>[0], "records">;
type PlanHead = NonNullable<Awaited<ReturnType<FirstBookAuthorityRecords["plan"]>>>;
type IssueHead = NonNullable<Awaited<ReturnType<FirstBookAuthorityRecords["issue"]>>>;
type FreezeHead = NonNullable<Awaited<ReturnType<FirstBookAuthorityRecords["freeze"]>>>;
type GrantScope = Parameters<FirstBookAuthorityRecords["hasGrant"]>[2] | (ApprovedBookKeys & {
  action: "bind-issue"; approvalDigest: string; issueId: string;
});

async function yes(db: FirstBookConnection, sql: string, values: unknown[]) {
  return (await db.query<{ ok: boolean }>(sql, values)).rows[0]?.ok === true;
}

function grantMatches(db: FirstBookConnection, releaseId: string, ref: string, actor: string, scope: GrantScope) {
  return yes(db, "select workbook_ops.first_book_grant_matches($1,$2,$3,$4,$5,$6) as ok", [
    ref, actor, releaseId, "childId" in scope ? scope.childId : null, "requestKey" in scope ? scope.requestKey : null, scope,
  ]);
}

/** Private reader for the explicit decision before allocation, and again under the binding fence.
 * Its connection and release come from the trusted server. Binding supplies a locked connection.
 */
export function storedFirstBookAuthority(db: FirstBookConnection, releaseId: string): FirstBookAuthorityRecords {
  return {
    async plan(id) {
      const { rows: [row] } = await db.query<PlanHead & { digest: string }>(`
        select plan as record, plan_grant_id as "grantId", g.withdrawn_at::text as "withdrawnAt", approval_digest as digest
        from workbook_ops.first_book_request_decisions d
        join workbook_ops.first_book_grants g on g.id = d.plan_grant_id
        where d.approval_id = $1 and d.release_id = $2`, [id, releaseId]);
      return row && sha256(canonicalJson(row.record)) === row.digest ? row : null;
    },
    async issue({ approvalId, childId, requestKey }) {
      const { rows: [row] } = await db.query<IssueHead>(`
        select approval_id as "approvalId", d.child_id as "childId", d.request_key as "requestKey",
          issue_id as id, issue_actor as "authorizedBy", approval_digest as "approvalDigest",
          issue_grant_id as "grantId",
          case when g.withdrawn_at is null then 'authorized' else 'withdrawn' end as status
        from workbook_ops.first_book_request_decisions d
        join workbook_ops.first_book_grants g on g.id = d.issue_grant_id
        where d.approval_id = $1 and d.child_id = $2 and d.request_key = $3 and d.release_id = $4`,
      [approvalId, childId, requestKey, releaseId]);
      return row ?? null;
    },
    async freeze(id, version) {
      if (id !== releaseId) return null;
      const { rows: [row] } = await db.query<FreezeHead>(`
        select release_id, gate_id, frozen_by, owners, withdrawn_at::text,
          to_char(level_version at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as level_version
        from workbook_ops.first_book_freeze_authority
        where release_id = $1 and level_version <= $2::timestamptz`, [id, version]);
      return row ?? null;
    },
    hasGrant: (ref, actor, scope) => grantMatches(db, releaseId, ref, actor, scope),
  };
}

async function verifiedActor() {
  const session = await sessionClient();
  const { data, error } = await session.auth.getUser();
  const actor = data.user?.id;
  return !error && isUuid(actor) ? actor : null;
}

/** Private operations. There is no default connection, public handler or service-role RPC.
 * The bank and reservation read adapters must use the same primary as the connection. The
 * family, bank and authority locks stay held while those reads and the immutable object read run.
 */
export function firstBookOperations(deps: Preparation & {
  withConnection(run: (db: FirstBookConnection) => Promise<boolean>): Promise<boolean>;
}) {
  const transaction = (run: (db: FirstBookConnection) => Promise<boolean>) => deps.withConnection(async db => {
    await db.query("begin isolation level read committed");
    try {
      await db.query("set local lock_timeout = '5s'; set local statement_timeout = '15s'; set local idle_in_transaction_session_timeout = '15s'");
      const done = await run(db);
      await db.query(done ? "commit" : "rollback");
      return done;
    } catch (error) {
      await db.query("rollback").catch(() => {});
      throw error;
    }
  });

  async function bind(keys: ApprovedBookKeys, grantRef: string, saved?: SavedFirstBook): Promise<boolean> {
    if (!isUuid(keys.childId) || !REQUEST_KEY.test(keys.requestKey) || !keys.approvalId.trim() || !grantRef.trim()) return false;
    const actor = await verifiedActor();
    if (!actor) return false;
    return transaction(async db => {
      const { rows: [d] } = await db.query<{ release: string; digest: string; issue: string }>(`
        select release_id as release, approval_digest as digest, issue_id as issue
        from workbook_ops.first_book_request_decisions
        where child_id = $1 and request_key = $2 and approval_id = $3`, [keys.childId, keys.requestKey, keys.approvalId]);
      if (!d || !await yes(db, "select workbook_ops.lock_first_book_scope($1,$2,$3) as ok", [d.release, keys.childId, keys.requestKey])
        || !await grantMatches(db, d.release, grantRef, actor, {
          approvalId: keys.approvalId, childId: keys.childId, requestKey: keys.requestKey,
          action: "bind-issue", approvalDigest: d.digest, issueId: d.issue,
        })) return false;
      const candidate = await prepareFirstBookIssueBinding({ ...deps, records: storedFirstBookAuthority(db, d.release) }, keys);
      if (!candidate) return false;
      if (saved) {
        const inputPath = `${candidate.parent_id}/${candidate.workbook_id}/${candidate.input_hash}.json`;
        if (candidate.parent_id !== saved.parentId || candidate.workbook_id !== saved.workbookId
          || candidate.input_hash !== saved.inputHash || candidate.input_digest !== saved.inputDigest
          || inputPath !== saved.inputPath || !sameApproval(candidate.approval, saved.approval)) return false;
        // The child lock also serializes the missing-head case. An existing head is only
        // acknowledged for the same exact binding and grant, without attempting another insert.
        const { rows: [head] } = await db.query<{ ok: boolean }>(`
          select case when a.id is not null
            and h is not distinct from jsonb_populate_record(null::workbook_ops.first_book_issue_authority, $1)
          then workbook_ops.current_first_book_authority(a, jsonb_build_object(
            'bankSnapshotId', a.allocation->>'snapshotId', 'bankSnapshotHash', a.allocation->>'snapshotHash'
          )) and workbook_ops.lock_v2_allocation(a.id) is null
          else false end as ok
          from workbook_ops.first_book_issue_authority h
          left join public.workbook_v2_allocations a on a.child_id = h.child_id and a.parent_id = h.parent_id
            and a.request_key = h.request_key and a.workbook_id = h.workbook_id and a.input_hash = h.input_hash
          where h.child_id = $2 and h.request_key = $3`, [
          { ...candidate, binding_actor: actor, binding_grant_id: grantRef }, keys.childId, keys.requestKey,
        ]);
        if (head) return head.ok === true;
      }
      return yes(db, "select workbook_ops.bind_first_book_issue($1,$2,$3) as ok", [candidate, actor, grantRef]);
    });
  }

  return {
    bind: (keys: ApprovedBookKeys, grantRef: string) => bind(keys, grantRef),
    forPublish: (grantRef: string): FirstBookBinding => (keys, saved) => bind(keys, grantRef, saved),
    /** Withdraw or supersede a grant. A successor to a withdrawn decision uses a fresh request. */
    async revoke(targetRef: string, grantRef: string): Promise<boolean> {
      if (!targetRef.trim() || !grantRef.trim()) return false;
      const actor = await verifiedActor();
      if (!actor) return false;
      return transaction(db => yes(db, "select workbook_ops.revoke_first_book_grant($1,$2,$3) as ok", [targetRef, actor, grantRef]));
    },
  };
}
