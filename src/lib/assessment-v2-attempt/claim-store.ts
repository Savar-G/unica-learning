// Storage of an Assessment v2 claim (UNI-318): the attempt, and the claim itself as one atomic step
// (assessment_v2_save_report): under the parent's and the attempt's
// row locks it checks the attempt, saves or creates the child, and links the attempt. A claim that loses a race changes
// no child and creates none. The memory store keeps the same rules (each call runs to its end without an await) and
// models the database's foreign keys: deleting a child or a parent removes its claimed attempts and their answers.
import { randomUUID } from "node:crypto";
import type { ChildGoals } from "@/lib/child-goals";
import type { CurriculumId } from "@/lib/signup";
import type { MemoryAssessmentV2Store } from "./memory-store";
import type { AssessmentV2Db } from "./supabase-store";
import type { AttemptV2Row, RegionCountry, AssessmentV2Store } from "./types";

/** The region and goal answers a claim saves on the child. */
export interface ClaimChildProfile { province: CurriculumId; country: RegionCountry; subdivision: string; goals: ChildGoals }

/** One claim: who claims, for which child (one of theirs, or a new one by first name), and what it saves on the child. */
export interface ClaimV2Request {
  attemptId: string;
  parentId: string;
  email?: string;
  parentName?: string;
  createNewChild?: boolean;
  now: string;
  maxChildren: number;
  child: { existingChildId: string } | { firstName: string };
  profile: ClaimChildProfile;
}

const CLAIM_REFUSALS = ["family_only", "parent_not_found", "not_found", "expired", "not_completed", "already_claimed", "child_not_found", "too_many_children", "parent_name_required", "session_changed", "unavailable", "busy"] as const;
/** What the atomic claim did. Only `claimed` changed anything. */
export interface ClaimChildChoice { id: string; grade: number }

export type ClaimV2Result =
  | { status: "choose_child"; children: ClaimChildChoice[] }
  | { status: "claimed" | "already_claimed_by_self"; childId: string; reportOnly: boolean }
  | { status: (typeof CLAIM_REFUSALS)[number] };

export interface ClaimV2Store {
  readAttempt(id: string): Promise<AttemptV2Row | null>;
  /** Expires an attempt in progress still past its window at `now`; true when it did. */
  expireAttempt(id: string, now: string): Promise<boolean>;
  claimAttempt(request: ClaimV2Request): Promise<ClaimV2Result>;
}

export interface MemoryClaimChild { id: string; parent_id: string; first_name: string; grade: number; province: string; country: string | null; subdivision: string | null; learning_goal: string | null; math_feeling: string | null; math_help: string | null }

export interface MemoryClaimV2Store extends ClaimV2Store {
  children: Map<string, MemoryClaimChild>;
  /** Ids of children with a v2 workbook or a child_bank_state row. */
  v2Books: Set<string>;
  /** Child deletion: the child, its claimed attempts and their answers go (the foreign keys cascade). */
  deleteChild(parentId: string, childId: string): void;
  /** Family deletion: the parent's children, their attempts and answers go. */
  deleteParent(parentId: string): void;
}

const profileColumns = (p: ClaimChildProfile) => ({
  province: p.province, country: p.country, subdivision: p.subdivision,
  learning_goal: p.goals.goal, math_feeling: p.goals.feeling, math_help: p.goals.help,
});

export function memoryClaimV2Store(attempts: MemoryAssessmentV2Store, { uuid = randomUUID }: { uuid?: () => string } = {}): MemoryClaimV2Store {
  const children = new Map<string, MemoryClaimChild>();
  const v2Books = new Set<string>();
  const dropAttempts = (match: (row: AttemptV2Row) => boolean) => {
    for (const [id, row] of attempts.attempts) if (match(row)) { attempts.attempts.delete(id); attempts.answers.delete(id); }
  };
  return {
    children,
    v2Books,
    readAttempt: async (id) => (await attempts.readAttempt(id))?.attempt ?? null,
    expireAttempt: (id, now) => attempts.expireAttempt(id, now),
    async claimAttempt({ attemptId, parentId, now, maxChildren, child, profile, createNewChild }) {
      const row = attempts.attempts.get(attemptId);
      if (!row) return { status: "not_found" };
      if (row.status === "in_progress" && Date.parse(row.resumeUntil) < Date.parse(now)) {
        attempts.attempts.set(attemptId, { ...row, status: "expired" });
        return { status: "expired" };
      }
      if (row.status === "expired") return { status: "expired" };
      if (row.status !== "completed") return { status: "not_completed" };
      if (row.parentId !== null) {
        return row.parentId === parentId && row.childId ? { status: "already_claimed_by_self", childId: row.childId, reportOnly: row.reportOnly } : { status: "already_claimed" };
      }
      const family = [...children.values()].filter((c) => c.parent_id === parentId);
      const firstName = "firstName" in child ? child.firstName : null;
      const matches = firstName === null ? [] : family.filter((c) => c.first_name.trim().toLowerCase() === firstName.trim().toLowerCase());
      if (matches.length > 1 && !createNewChild) {
        return { status: "choose_child", children: matches.map(({ id, grade }) => ({ id, grade })) };
      }
      const existingId = "existingChildId" in child ? child.existingChildId : matches.length === 1 ? matches[0].id : null;
      let childId: string;
      let reportOnly = false;
      if (existingId) {
        const existing = children.get(existingId);
        if (existing?.parent_id !== parentId) return { status: "child_not_found" };
        childId = existing.id;
        children.set(childId, { ...existing, ...profileColumns(profile) });
        reportOnly = v2Books.has(childId);
      } else {
        if (family.length >= maxChildren) return { status: "too_many_children" };
        childId = uuid();
        children.set(childId, { id: childId, parent_id: parentId, first_name: firstName ?? "", grade: row.grade, ...profileColumns(profile) });
      }
      attempts.attempts.set(attemptId, { ...row, parentId, childId, claimedAt: now, reportOnly });
      return { status: "claimed", childId, reportOnly };
    },
    deleteChild(parentId, childId) {
      if (children.get(childId)?.parent_id !== parentId) return;
      children.delete(childId);
      v2Books.delete(childId);
      dropAttempts((row) => row.childId === childId);
    },
    deleteParent(parentId) {
      for (const child of [...children.values()]) if (child.parent_id === parentId) { children.delete(child.id); v2Books.delete(child.id); }
      dropAttempts((row) => row.parentId === parentId);
    },
  };
}

/** The answer of assessment_v2_claim_attempt, checked; anything else is a broken contract and throws. */
export function claimResultOf(value: unknown): ClaimV2Result {
  const rec = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const { status, childId, reportOnly } = rec;
  if ((status === "claimed" || status === "already_claimed_by_self") && typeof childId === "string" && typeof reportOnly === "boolean") return { status, childId, reportOnly };
  if (status === "choose_child" && Array.isArray(rec.children)) {
    const children: ClaimChildChoice[] = [];
    for (const value of rec.children) {
      if (!value || typeof value.id !== "string" || !Number.isInteger(value.grade)) throw new Error("Invalid assessment v2 child choice");
      children.push({ id: value.id, grade: value.grade });
    }
    if (children.length > 1) return { status, children };
  }
  const refusal = CLAIM_REFUSALS.find((s) => s === status);
  if (refusal) return { status: refusal };
  throw new Error(`assessment v2 claim: unexpected answer ${JSON.stringify(value)}`);
}

/** The claim store in Supabase. Pass a client with the secret key; `attempts` reads and expires the attempt. */
export function supabaseClaimV2Store(db: AssessmentV2Db, attempts: AssessmentV2Store): ClaimV2Store {
  return {
    readAttempt: async (id) => (await attempts.readAttempt(id))?.attempt ?? null,
    expireAttempt: (id, now) => attempts.expireAttempt(id, now),
    async claimAttempt({ attemptId, parentId, email, parentName, createNewChild, now, maxChildren, child, profile }) {
      const { data, error } = await db.rpc("assessment_v2_save_report", {
        p_email: email ?? null, p_parent_name: parentName ?? null, p_create_new_child: createNewChild ?? false,
        p_attempt_id: attemptId, p_parent_id: parentId, p_now: now, p_max_children: maxChildren,
        p_existing_child_id: "existingChildId" in child ? child.existingChildId : null,
        p_first_name: "firstName" in child ? child.firstName : null,
        p_province: profile.province, p_country: profile.country, p_subdivision: profile.subdivision,
        p_goal: profile.goals.goal, p_feeling: profile.goals.feeling, p_help: profile.goals.help,
      });
      if (error) throw new Error(`assessment v2 claim: ${error.message}`);
      return claimResultOf(data);
    },
  };
}
