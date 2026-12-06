// Storage of the placement report email and the email-link claim (UNI-345, D-349, docs/assessment-v2-claim.md): the
// pending claim a signed-out parent's report send records (assessment_v2_record_report_claim), the click of the emailed
// link (assessment_v2_claim_by_link), and the open rows family deletion drops. The memory store keeps the SQL's rules: a new send replaces the link, an address of a family being deleted
// takes no claim, any claim closes the row and erases its personal columns, the child is chosen inside the claim, and a
// refused click leaves no parent, no child and the link open.
import type { ChildGoals } from "@/lib/child-goals";
import type { CurriculumId } from "@/lib/signup";
import type { ClaimV2Request, ClaimV2Result, MemoryClaimV2Store } from "./claim-store";
import type { MemoryAssessmentV2Store } from "./memory-store";
import type { AssessmentV2Db } from "./supabase-store";
import type { RegionCountry } from "./types";

/** What the parent gave on the screens after the test, as the pending row keeps it. `email` is trimmed and lower case. */
export interface PendingProfile { email: string; firstName: string; province: CurriculumId; country: RegionCountry; subdivision: string; goals: ChildGoals }

export interface ReportSendLimits { maxSends: number; globalMax: number; windowMinutes: number }

export interface RecordReportClaimRequest extends PendingProfile {
  attemptId: string;
  now: string;
  linkTokenHash: string;
  linkExpiresAt: string;
  limits: ReportSendLimits;
}

const RECORD_ANSWERS = ["recorded", "not_found", "expired", "not_completed", "claimed", "rate_limited", "unavailable"] as const;
/** Only `recorded` wrote anything; the email goes only after it. `unavailable`: the address is a family's being deleted. */
export type RecordReportClaimResult = (typeof RECORD_ANSWERS)[number];

/** An open pending row: what the token view and the link page read. */
export interface OpenPendingClaim { attemptId: string; email: string; firstName: string; province: string; country: string; subdivision: string; linkExpiresAt: string }
/** A link's row: `open` is null once a claim closed it. */
export interface PendingLink { attemptId: string; linkExpiresAt: string; open: OpenPendingClaim | null }

export interface ClaimByLinkRequest {
  linkTokenHash: string;
  userId: string;
  userEmail: string;
  now: string;
  maxChildren: number;
  /** For a new account only. The child is chosen by the database under the parent's lock (one first-name match, else new). */
  parentName: string | null;
  familyCap: number;
}

export const CLAIM_BY_LINK_REFUSALS = [
  "unknown", "used", "link_expired", "email_mismatch", "name_required", "unavailable", "busy",
  "not_found", "expired", "not_completed", "already_claimed", "child_not_found", "too_many_children", "parent_not_found",
] as const;
export type ClaimByLinkRefusal = (typeof CLAIM_BY_LINK_REFUSALS)[number];
export type ClaimByLinkResult =
  | { status: "claimed" | "already_claimed_by_self"; attemptId: string; childId: string; reportOnly: boolean; createdParent: boolean }
  | { status: ClaimByLinkRefusal | "replace_user" };

/** The Auth user whose current email matches the open link. */
export type LinkRecipientRead =
  | { status: "recipient"; userId: string | null }
  | { status: "unknown" | "used" | "link_expired" | "unavailable" };

export interface ReportClaimStore {
  record(request: RecordReportClaimRequest): Promise<RecordReportClaimResult>;
  /** The open pending row of an attempt, or null (none, or closed). */
  openClaim(attemptId: string): Promise<OpenPendingClaim | null>;
  /** The row of a link token's hash, open or closed, or null when no row has it. */
  linkByHash(hash: string): Promise<PendingLink | null>;
  recipientByLink(hash: string, now: string): Promise<LinkRecipientRead>;
  /** Whether this Auth user id has a parent row (a family), as opposed to a half signup. */
  parentExists(userId: string): Promise<boolean>;
  claimByLink(request: ClaimByLinkRequest): Promise<ClaimByLinkResult>;
  /** Family deletion: deletes the open rows that hold this email; the number deleted. */
  dropForEmail(email: string): Promise<number>;
}

/** The answer of assessment_v2_record_report_claim, checked; anything else is a broken contract and throws. */
export function recordResultOf(value: unknown): RecordReportClaimResult {
  const found = RECORD_ANSWERS.find((answer) => answer === value);
  if (!found) throw new Error(`assessment v2 report claim: unexpected answer ${JSON.stringify(value)}`);
  return found;
}

/** The answer of assessment_v2_claim_by_link, checked; anything else is a broken contract and throws. */
export function claimByLinkResultOf(value: unknown): ClaimByLinkResult {
  const rec = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const { status, attemptId, childId, reportOnly, createdParent } = rec;
  if ((status === "claimed" || status === "already_claimed_by_self") && typeof attemptId === "string" && typeof childId === "string"
    && typeof reportOnly === "boolean" && typeof createdParent === "boolean") return { status, attemptId, childId, reportOnly, createdParent };
  if (status === "replace_user") return { status };
  const refusal = CLAIM_BY_LINK_REFUSALS.find((s) => s === status);
  if (refusal) return { status: refusal };
  throw new Error(`assessment v2 claim by link: unexpected answer ${JSON.stringify(value)}`);
}

interface MemoryPendingRow {
  attemptId: string;
  linkTokenHash: string;
  linkExpiresAt: string;
  sendCount: number;
  closedAt: string | null;
  profile: PendingProfile | null;
}
export interface MemoryParent { id: string; name: string; email: string; createdAt: string }

export interface MemoryReportClaimStore extends ReportClaimStore {
  pending: Map<string, MemoryPendingRow>;
  sends: string[];
  parents: Map<string, MemoryParent>;
  /** Parent ids with a family deletion request (the deletion fence). */
  deletions: Set<string>;
  /** Current Auth addresses by user id. The deletion fence also reads the parent rows. */
  authEmails: Map<string, string>;
  unconfirmed: Set<string>;
  /** The signed-in claim (UNI-318) as the database runs it now: a claim also closes the attempt's pending row. */
  claimStore: MemoryClaimV2Store;
}

const openOf = (row: MemoryPendingRow): OpenPendingClaim | null => (row.profile ? {
  attemptId: row.attemptId, email: row.profile.email, firstName: row.profile.firstName, province: row.profile.province,
  country: row.profile.country, subdivision: row.profile.subdivision, linkExpiresAt: row.linkExpiresAt,
} : null);

/** The store in memory, over the attempt and claim stores of the tests. `clock` is the database's now() for the family cap. */
export function memoryReportClaimStore(attempts: MemoryAssessmentV2Store, claims: MemoryClaimV2Store, { clock = () => Date.now(), beforeRecord }: { clock?: () => number; beforeRecord?: () => Promise<void> } = {}): MemoryReportClaimStore {
  const pending = new Map<string, MemoryPendingRow>();
  const sends: string[] = [];
  const parents = new Map<string, MemoryParent>();
  const deletions = new Set<string>();
  const authEmails = new Map<string, string>();
  const unconfirmed = new Set<string>();
  let reportLock = Promise.resolve();
  const withReportLock = async <T>(run: () => Promise<T> | T): Promise<T> => {
    const previous = reportLock;
    let release = () => {};
    reportLock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await run(); } finally { release(); }
  };
  /** The deletion fence by address: a parent row or an Auth user with this address whose family is being deleted. */
  const deleting = (email: string) => [...parents.values()].some((p) => p.email === email && deletions.has(p.id))
    || [...authEmails].some(([id, address]) => address.toLowerCase() === email && deletions.has(id));
  const close = (attemptId: string, now: string) => {
    const row = pending.get(attemptId);
    if (row && row.closedAt === null) pending.set(attemptId, { ...row, closedAt: now, profile: null });
  };
  const claim = async (request: ClaimV2Request): Promise<ClaimV2Result> => {
    if (!parents.has(request.parentId)) return { status: "parent_not_found" };
    const result = await claims.claimAttempt(request);
    if (result.status === "claimed") close(request.attemptId, request.now);
    return result;
  };
  const claimStore: MemoryClaimV2Store = { ...claims, claimAttempt: claim };
  return {
    pending, sends, parents, deletions, authEmails, unconfirmed, claimStore,
    async record({ attemptId, now, linkTokenHash, linkExpiresAt, limits, ...profile }) {
      return withReportLock(async () => {
        const attempt = attempts.attempts.get(attemptId);
        if (!attempt) return "not_found";
        if (attempt.status === "in_progress" && Date.parse(attempt.resumeUntil) < Date.parse(now)) {
          attempts.attempts.set(attemptId, { ...attempt, status: "expired" });
          return "expired";
        }
        if (attempt.status === "expired") return "expired";
        if (attempt.status !== "completed") return "not_completed";
        if (attempt.parentId !== null) return "claimed";
        if (Date.parse(linkExpiresAt) <= Date.parse(now)) return "expired";
        if (deleting(profile.email.trim().toLowerCase())) return "unavailable";
        const row = pending.get(attemptId);
        if ((row?.sendCount ?? 0) >= limits.maxSends) return "rate_limited";
        const since = Date.parse(now) - Math.max(limits.windowMinutes, 1) * 60_000;
        const recent = sends.filter((at) => Date.parse(at) >= since);
        if (recent.length >= limits.globalMax) return "rate_limited";
        // Only an admitted send prunes: a refusal writes nothing.
        if (beforeRecord) await beforeRecord();
        sends.splice(0, sends.length, ...recent, now);
        pending.set(attemptId, { attemptId, linkTokenHash, linkExpiresAt, sendCount: (row?.sendCount ?? 0) + 1, closedAt: null, profile: { ...profile } });
        return "recorded";
      });
    },
    async openClaim(attemptId) {
      const row = pending.get(attemptId);
      return row ? openOf(row) : null;
    },
    async linkByHash(hash) {
      const row = [...pending.values()].find((r) => r.linkTokenHash === hash);
      return row ? { attemptId: row.attemptId, linkExpiresAt: row.linkExpiresAt, open: openOf(row) } : null;
    },
    async recipientByLink(hash, now) {
      const row = [...pending.values()].find((r) => r.linkTokenHash === hash);
      if (!row) return { status: "unknown" };
      if (!row.profile) return { status: "used" };
      if (Date.parse(row.linkExpiresAt) <= Date.parse(now)) return { status: "link_expired" };
      const ids = [...authEmails].filter(([, email]) => email.toLowerCase() === row.profile?.email).map(([id]) => id);
      if (ids.length > 1) return { status: "unavailable" };
      const [id] = ids;
      return { status: "recipient", userId: id ?? null };
    },
    async parentExists(userId) {
      return parents.has(userId);
    },
    async claimByLink({ linkTokenHash, userId, now, maxChildren, parentName, familyCap }) {
      const row = [...pending.values()].find((r) => r.linkTokenHash === linkTokenHash);
      if (!row) return { status: "unknown" };
      if (row.closedAt !== null || !row.profile) return { status: "used" };
      if (Date.parse(row.linkExpiresAt) <= Date.parse(now)) return { status: "link_expired" };
      if (row.profile.email !== authEmails.get(userId)?.trim().toLowerCase()) return { status: "email_mismatch" };
      let createdParent = false;
      if (!parents.has(userId)) {
        const name = parentName?.trim() ?? "";
        if (name.length < 2 || name.length > 120) return { status: "name_required" };
        if (deletions.has(userId)) return { status: "unavailable" };
        const since = clock() - 10 * 60_000;
        if ([...parents.values()].filter((p) => Date.parse(p.createdAt) > since).length >= familyCap) return { status: "busy" };
        if (unconfirmed.has(userId)) {
          authEmails.delete(userId);
          unconfirmed.delete(userId);
          return { status: "replace_user" };
        }
        parents.set(userId, { id: userId, name, email: row.profile.email, createdAt: new Date(clock()).toISOString() });
        createdParent = true;
      }
      const { profile } = row;
      if (deletions.has(userId)) {
        if (createdParent) parents.delete(userId);
        return { status: "unavailable" };
      }
      // Savar's decision 3, inside the claim: exactly one child of the saved first name (trimmed, any case), else a new one.
      const key = profile.firstName.trim().toLowerCase();
      const same = [...claims.children.values()].filter((c) => c.parent_id === userId && c.first_name.trim().toLowerCase() === key);
      const child = same.length === 1 ? { existingChildId: same[0].id } : { firstName: profile.firstName };
      const result = await claim({ attemptId: row.attemptId, parentId: userId, now, maxChildren, child, profile: { province: profile.province, country: profile.country, subdivision: profile.subdivision, goals: profile.goals } });
      if (result.status === "claimed" || result.status === "already_claimed_by_self") {
        close(row.attemptId, now);
        return { ...result, attemptId: row.attemptId, createdParent };
      }
      // The subtransaction's rollback: the parent row made by this click goes again.
      if (createdParent) parents.delete(userId);
      return { status: result.status };
    },
    async dropForEmail(email) {
      return withReportLock(() => {
        const target = email.trim().toLowerCase();
        let dropped = 0;
        for (const [id, row] of pending) if (row.closedAt === null && row.profile?.email === target) { pending.delete(id); dropped += 1; }
        return dropped;
      });
    },
  };
}

/** The store in Supabase. Pass a client with the secret key. */
export function supabaseReportClaimStore(db: AssessmentV2Db): ReportClaimStore {
  const openRow = (row: Record<string, unknown>): OpenPendingClaim | null => {
    if (row.closed_at !== null || typeof row.email !== "string" || typeof row.first_name !== "string") return null;
    return {
      attemptId: String(row.attempt_id), email: row.email, firstName: row.first_name, province: String(row.province),
      country: String(row.country), subdivision: String(row.subdivision), linkExpiresAt: String(row.link_expires_at),
    };
  };
  const COLUMNS = "attempt_id, link_expires_at, closed_at, email, first_name, province, country, subdivision";
  return {
    async record({ attemptId, now, linkTokenHash, linkExpiresAt, limits, email, firstName, province, country, subdivision, goals }) {
      const { data, error } = await db.rpc("assessment_v2_record_report_claim", {
        p_attempt_id: attemptId, p_now: now, p_email: email, p_first_name: firstName, p_province: province, p_country: country,
        p_subdivision: subdivision, p_goal: goals.goal, p_feeling: goals.feeling, p_help: goals.help,
        p_link_token_hash: linkTokenHash, p_link_expires_at: linkExpiresAt,
        p_max_sends: limits.maxSends, p_global_max: limits.globalMax, p_window_minutes: limits.windowMinutes,
      });
      if (error) throw new Error(`assessment v2 report claim: ${error.message}`);
      return recordResultOf(data);
    },
    async openClaim(attemptId) {
      const { data, error } = await db.from("assessment_v2_pending_claims").select(COLUMNS).eq("attempt_id", attemptId).maybeSingle();
      if (error) throw new Error(`assessment v2 pending claim read: ${error.message}`);
      return data ? openRow(data as Record<string, unknown>) : null;
    },
    async linkByHash(hash) {
      const { data, error } = await db.from("assessment_v2_pending_claims").select(COLUMNS).eq("link_token_hash", hash).maybeSingle();
      if (error) throw new Error(`assessment v2 pending claim read: ${error.message}`);
      if (!data) return null;
      const row = data as Record<string, unknown>;
      return { attemptId: String(row.attempt_id), linkExpiresAt: String(row.link_expires_at), open: openRow(row) };
    },
    async recipientByLink(hash, now) {
      const { data, error } = await db.rpc("assessment_v2_claim_by_link", {
        p_link_token_hash: hash, p_user_id: null, p_user_email: "", p_now: now, p_max_children: 0,
      });
      if (error) throw new Error(`assessment v2 link recipient read (${error.code})`);
      if (data && typeof data === "object" && "status" in data) {
        const { status } = data;
        if (status === "unknown" || status === "used" || status === "link_expired" || status === "unavailable") return { status };
        if (status === "recipient" && "userId" in data && (data.userId === null || typeof data.userId === "string")) {
          return { status, userId: data.userId };
        }
      }
      throw new Error("assessment v2 link recipient read: unexpected answer");
    },
    async parentExists(userId) {
      const { data, error } = await db.from("parents").select("id").eq("id", userId).maybeSingle();
      if (error) throw new Error(`assessment v2 parent read: ${error.message}`);
      return data !== null;
    },
    async claimByLink({ linkTokenHash, userId, userEmail, now, maxChildren, parentName, familyCap }) {
      // No p_existing_child_id: the function chooses the child under the parent's lock (migration 20261205231531).
      const { data, error } = await db.rpc("assessment_v2_claim_by_link", {
        p_link_token_hash: linkTokenHash, p_user_id: userId, p_user_email: userEmail, p_now: now, p_max_children: maxChildren,
        ...(parentName ? { p_parent_name: parentName } : {}), p_family_cap: familyCap,
      });
      // The family write fence (55000 family_unavailable): a family being deleted, answered as the function now answers it.
      if (error?.code === "55000") return { status: "unavailable" };
      if (error) throw new Error(`assessment v2 claim by link: ${error.message}`);
      return claimByLinkResultOf(data);
    },
    async dropForEmail(email) {
      const { data, error } = await db.rpc("assessment_v2_drop_pending_claims_for_email", { p_email: email });
      if (error) throw new Error(`assessment v2 drop pending claims: ${error.message}`);
      return typeof data === "number" ? data : 0;
    },
  };
}
