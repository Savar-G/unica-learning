import "server-only";

import { sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { ApprovedBookKeys } from "./approved-request";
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

interface SessionIdentity {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null }; error: unknown }> };
}

interface PublisherOperator {
  session: SessionIdentity & {
    rpc(name: "is_admin"): PromiseLike<{ data: boolean | null; error: unknown }>;
  };
  matchesDesignatedActor(actor: string): boolean;
}

async function verifiedActor(session?: SessionIdentity) {
  const { data, error } = await (session ?? await sessionClient()).auth.getUser();
  const actor = data.user?.id;
  return !error && isUuid(actor) ? actor : null;
}

/** A trusted operator verifies this session before reading decisions or reserving a book. */
export async function verifiedFirstBookPublisherActor(operator: PublisherOperator): Promise<string | null> {
  const actor = await verifiedActor(operator.session);
  if (!actor || !operator.matchesDesignatedActor(actor)) return null;
  const { data, error } = await operator.session.rpc("is_admin");
  return !error && data === true ? actor : null;
}

async function firstBookTransaction(
  db: FirstBookConnection,
  run: (db: FirstBookConnection) => Promise<boolean>,
  idleTimeout: "15s" | "60s" = "15s",
) {
  await db.query("begin isolation level read committed");
  try {
    await db.query(`set local lock_timeout = '5s'; set local statement_timeout = '15s'; set local idle_in_transaction_session_timeout = '${idleTimeout}'`);
    const done = await run(db);
    await db.query(done ? "commit" : "rollback");
    return done;
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  }
}

function matchesSaved(candidate: NonNullable<Awaited<ReturnType<typeof prepareFirstBookIssueBinding>>>, saved: SavedFirstBook) {
  const inputPath = `${candidate.parent_id}/${candidate.workbook_id}/${candidate.input_hash}.json`;
  return candidate.parent_id === saved.parentId && candidate.workbook_id === saved.workbookId
    && candidate.input_hash === saved.inputHash && candidate.input_digest === saved.inputDigest
    && inputPath === saved.inputPath && canonicalJson(candidate.approval) === canonicalJson(saved.approval);
}

/** The structural subset of pg.Pool used to check out and release the dedicated login. */
interface PublisherPool {
  connect(): Promise<FirstBookConnection & { release(destroy?: boolean): void }>;
}

interface PublisherEvidence {
  plan: PlanHead;
  issue: IssueHead;
  freeze: FreezeHead;
  grants: { id: string; actor: string; scope: object }[];
}

function publisherRecords(db: FirstBookConnection, evidence: PublisherEvidence): FirstBookAuthorityRecords {
  return {
    plan: async id => evidence.plan.record.id === id ? evidence.plan : null,
    issue: async keys => evidence.issue.approvalId === keys.approvalId
      && evidence.issue.childId === keys.childId && evidence.issue.requestKey === keys.requestKey ? evidence.issue : null,
    async freeze(id, version) {
      if (id !== evidence.freeze.release_id) return null;
      // Postgres timestamps retain microseconds. A JS Date would round both versions.
      return await yes(db, "select $1::timestamptz <= $2::timestamptz as ok",
        [evidence.freeze.level_version, version]) ? evidence.freeze : null;
    },
    hasGrant: async (ref, actor, scope) => evidence.grants.some(grant => grant.id === ref && grant.actor === actor
      && canonicalJson(grant.scope) === canonicalJson(scope)),
  };
}

/** Supply a pg pool authenticated as workbook_first_book_publisher to the same primary
 * as the job's bank and reservation adapters. Wire this port into bindFirstBook.
 */
export function firstBookPublisher(
  deps: Preparation & { pool: PublisherPool },
  grantRef: string,
  operator?: PublisherOperator,
): FirstBookBinding {
  return async (keys, saved) => {
    if (!isUuid(keys.childId) || !REQUEST_KEY.test(keys.requestKey) || !keys.approvalId.trim() || !grantRef.trim()) return false;
    const actor = operator ? await verifiedFirstBookPublisherActor(operator) : await verifiedActor();
    if (!actor) return false;

    const db = await deps.pool.connect();
    let discard = true;
    try {
      const result = await firstBookTransaction(db, async connection => {
        // Reject an accidental owner or replica connection before opening the scoped records.
        if (!await yes(connection, `select session_user = 'workbook_first_book_publisher'
          and current_user = session_user and not pg_catalog.pg_is_in_recovery()
          and pg_catalog.current_setting('transaction_read_only') = 'off' as ok`, [])) return false;
        const scope = [keys.childId, keys.requestKey, keys.approvalId, actor, grantRef, saved];
        const { rows: [row] } = await connection.query<{ evidence: PublisherEvidence | null }>(
          "select workbook_ops.open_first_book_for_publisher($1,$2,$3,$4,$5,$6) as evidence", scope);
        if (!row?.evidence) return false;
        const candidate = await prepareFirstBookIssueBinding({ ...deps, records: publisherRecords(connection, row.evidence) }, keys);
        return !!candidate && matchesSaved(candidate, saved) && await yes(connection,
          "select workbook_ops.bind_first_book_for_publisher($1,$2,$3,$4,$5,$6,$7) as ok", [...scope, candidate]);
      }, "60s");
      discard = false;
      return result;
    } finally {
      db.release(discard);
    }
  };
}

/** Owner-side operations. There is no default connection, public handler or service-role RPC.
 * The bank and reservation read adapters must use the same primary as the connection. The
 * family, bank and authority locks stay held while those reads and the immutable object read run.
 */
export function firstBookOperations(deps: Preparation & {
  withConnection(run: (db: FirstBookConnection) => Promise<boolean>): Promise<boolean>;
}) {
  const transaction = (run: (db: FirstBookConnection) => Promise<boolean>) =>
    deps.withConnection(db => firstBookTransaction(db, run));

  async function bind(keys: ApprovedBookKeys, grantRef: string): Promise<boolean> {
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
      return yes(db, "select workbook_ops.bind_first_book_issue($1,$2,$3) as ok", [candidate, actor, grantRef]);
    });
  }

  return {
    bind,
    /** Withdraw or supersede a grant. A successor to a withdrawn decision uses a fresh request. */
    async revoke(targetRef: string, grantRef: string): Promise<boolean> {
      if (!targetRef.trim() || !grantRef.trim()) return false;
      const actor = await verifiedActor();
      if (!actor) return false;
      return transaction(db => yes(db, "select workbook_ops.revoke_first_book_grant($1,$2,$3) as ok", [targetRef, actor, grantRef]));
    },
  };
}
