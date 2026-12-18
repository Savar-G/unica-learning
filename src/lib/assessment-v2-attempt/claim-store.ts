import { randomUUID } from "node:crypto";
import type { ChildGoals } from "@/lib/child-goals";
import type { CurriculumId } from "@/lib/signup";
import type { MemoryAssessmentV2Store } from "./memory-store";
import type { AssessmentV2Db } from "./supabase-store";
import { claimChildChoiceOf, isClaimChildChoice, type ClaimChildChoice, type AttemptV2Row, type RegionCountry, type AssessmentV2Store } from "./types";

export interface ClaimChildProfile { province: CurriculumId; country: RegionCountry; subdivision: string; goals: ChildGoals }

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

const CLAIM_REFUSALS = ["family_only", "parent_not_found", "not_found", "expired", "not_completed", "already_claimed", "parent_name_required", "session_changed", "unavailable", "busy", "saved_child_unavailable"] as const;

export type ClaimV2Result =
  | { status: "choose_child"; children: ClaimChildChoice[] }
  | { status: "child_not_found" | "child_unavailable"; children?: ClaimChildChoice[] }
  | { status: "too_many_children"; children?: ClaimChildChoice[] }
  | { status: "claimed" | "already_claimed_by_self"; childId: string; reportOnly: boolean }
  | { status: "saved_for_other_child"; childId: string; firstName: string }
  | { status: (typeof CLAIM_REFUSALS)[number] };

export interface ClaimV2Store {
  readAttempt(id: string): Promise<AttemptV2Row | null>;
  expireAttempt(id: string, now: string): Promise<boolean>;
  claimAttempt(request: ClaimV2Request): Promise<ClaimV2Result>;
}

export interface MemoryClaimChild { id: string; parent_id: string; first_name: string; grade: number; created_at: string; province: string; country: string | null; subdivision: string | null; learning_goal: string | null; math_feeling: string | null; math_help: string | null }

export interface MemoryClaimV2Store extends ClaimV2Store {
  children: Map<string, MemoryClaimChild>;
  v2Books: Set<string>;
  deleting: Set<string>;
  deleteChild(parentId: string, childId: string): void;
  deleteParent(parentId: string): void;
}

const profileColumns = (p: ClaimChildProfile) => ({
  province: p.province, country: p.country, subdivision: p.subdivision,
  learning_goal: p.goals.goal, math_feeling: p.goals.feeling ?? null, math_help: p.goals.help ?? null,
});

export function memoryClaimV2Store(attempts: MemoryAssessmentV2Store, { uuid = randomUUID }: { uuid?: () => string } = {}): MemoryClaimV2Store {
  const children = new Map<string, MemoryClaimChild>();
  const v2Books = new Set<string>();
  const deleting = new Set<string>();
  const createdOnClaim = new Map<string, boolean>();
  const dropAttempts = (match: (row: AttemptV2Row) => boolean) => {
    for (const [id, row] of attempts.attempts) if (match(row)) { attempts.attempts.delete(id); attempts.answers.delete(id); }
  };
  return {
    children,
    v2Books,
    deleting,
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
        if (row.parentId !== parentId || !row.childId) return { status: "already_claimed" };
        if (deleting.has(row.childId)) return { status: "saved_child_unavailable" };
        const saved = children.get(row.childId);
        const other = "existingChildId" in child ? child.existingChildId !== row.childId
          : createNewChild && createdOnClaim.get(attemptId) === false;
        if (other && saved) return { status: "saved_for_other_child", childId: row.childId, firstName: saved.first_name };
        return { status: "already_claimed_by_self", childId: row.childId, reportOnly: row.reportOnly };
      }
      const family = [...children.values()].filter((c) => c.parent_id === parentId);
      const choices = () => family.map((c) => ({ ...claimChildChoiceOf(c), unavailable: deleting.has(c.id) }));
      let childId: string;
      let reportOnly = false;
      if ("existingChildId" in child) {
        const existing = children.get(child.existingChildId);
        if (existing?.parent_id !== parentId) return { status: "child_not_found", children: choices() };
        if (deleting.has(existing.id)) return { status: "child_unavailable", children: choices() };
        childId = existing.id;
        const columns = profileColumns(profile);
        children.set(childId, { ...existing, ...columns,
          math_feeling: columns.math_feeling ?? existing.math_feeling, math_help: columns.math_help ?? existing.math_help,
        });
        reportOnly = v2Books.has(childId);
      } else {
        if (family.length && !createNewChild) return { status: "choose_child", children: choices() };
        if (family.length >= maxChildren) return { status: "too_many_children", children: choices() };
        childId = uuid();
        children.set(childId, { id: childId, parent_id: parentId, first_name: child.firstName, grade: row.grade, created_at: now, ...profileColumns(profile) });
      }
      attempts.attempts.set(attemptId, { ...row, parentId, childId, claimedAt: now, reportOnly });
      createdOnClaim.set(attemptId, !("existingChildId" in child));
      return { status: "claimed", childId, reportOnly };
    },
    deleteChild(parentId, childId) {
      if (children.get(childId)?.parent_id !== parentId) return;
      children.delete(childId);
      v2Books.delete(childId);
      deleting.delete(childId);
      dropAttempts((row) => row.childId === childId);
    },
    deleteParent(parentId) {
      for (const child of [...children.values()]) if (child.parent_id === parentId) { children.delete(child.id); v2Books.delete(child.id); }
      dropAttempts((row) => row.parentId === parentId);
    },
  };
}

function claimResultOf(value: unknown): ClaimV2Result {
  const rec = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const { status, childId, reportOnly } = rec;
  if ((status === "claimed" || status === "already_claimed_by_self") && typeof childId === "string" && typeof reportOnly === "boolean") return { status, childId, reportOnly };
  if (status === "saved_for_other_child" && typeof childId === "string" && typeof rec.firstName === "string") return { status, childId, firstName: rec.firstName.trim() };
  if (status === "choose_child" || status === "child_not_found" || status === "child_unavailable" || status === "too_many_children") {
    const { children } = rec;
    if (Array.isArray(children) && children.every(isClaimChildChoice)) return { status, children };
    if (status !== "choose_child" && children === undefined) return { status };
  }
  const refusal = CLAIM_REFUSALS.find((s) => s === status);
  if (refusal) return { status: refusal };
  throw new Error(`assessment v2 claim: unexpected answer ${JSON.stringify(value)}`);
}

export type FinishReportFamily = (parentId: string, save: (finishClaim: string | null) => Promise<ClaimV2Result>) => Promise<ClaimV2Result>;

export function supabaseClaimV2Store(db: AssessmentV2Db, attempts: AssessmentV2Store, finishFamily: FinishReportFamily): ClaimV2Store {
  return {
    readAttempt: async (id) => (await attempts.readAttempt(id))?.attempt ?? null,
    expireAttempt: (id, now) => attempts.expireAttempt(id, now),
    async claimAttempt({ attemptId, parentId, email, parentName, createNewChild, now, maxChildren, child, profile }) {
      const save = async (finishClaim: string | null) => db.rpc("assessment_v2_save_report", {
        p_email: email ?? null, p_parent_name: parentName ?? null, p_create_new_child: createNewChild ?? false,
        p_finish_claim: finishClaim,
        p_attempt_id: attemptId, p_parent_id: parentId, p_now: now, p_max_children: maxChildren,
        p_existing_child_id: "existingChildId" in child ? child.existingChildId : null,
        p_first_name: "firstName" in child ? child.firstName : null,
        p_province: profile.province, p_country: profile.country, p_subdivision: profile.subdivision,
        p_goal: profile.goals.goal, p_feeling: profile.goals.feeling ?? null, p_help: profile.goals.help ?? null,
      });
      const resultOf = ({ data, error }: Awaited<ReturnType<typeof save>>): ClaimV2Result => {
        if (error?.code === "55000" && error.message === "child_unavailable") return { status: "child_unavailable" };
        if (error) throw new Error(`assessment v2 claim: ${error.message}`);
        return claimResultOf(data);
      };
      const result = await save(null);
      const data = result.data;
      if (data && typeof data === "object" && !Array.isArray(data) && data.status === "finish_required") {
        return finishFamily(parentId, async (finishClaim) => resultOf(await save(finishClaim)));
      }
      return resultOf(result);
    },
  };
}
