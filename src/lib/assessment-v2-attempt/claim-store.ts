// Storage of an Assessment v2 claim (UNI-318): the attempt, the parent's children, and whether a child already has a
// v2 book. The link of an attempt to a parent is guarded on `parent_id is null`, so two parents can never both claim
// it. The memory store models the database's foreign keys: deleting a child or a parent removes its claimed attempts
// and their answers (migration 20261204171000_assessment_v2_attempts).
import { randomUUID } from "node:crypto";
import type { ChildGoals } from "@/lib/child-goals";
import type { CurriculumId } from "@/lib/signup";
import type { MemoryAssessmentV2Store } from "./memory-store";
import type { AssessmentV2Db } from "./supabase-store";
import type { AttemptV2Row, RegionCountry, AssessmentV2Store } from "./types";

/** The region and goal answers a claim saves on the child. */
export interface ClaimChildProfile { province: CurriculumId; country: RegionCountry; subdivision: string; goals: ChildGoals }
export interface ClaimLink { parentId: string; childId: string; claimedAt: string; reportOnly: boolean }

export interface ClaimV2Store {
  readAttempt(id: string): Promise<AttemptV2Row | null>;
  expireAttempt(id: string): Promise<void>;
  ownsChild(parentId: string, childId: string): Promise<boolean>;
  countChildren(parentId: string): Promise<number>;
  insertChild(parentId: string, child: { firstName: string; grade: number } & ClaimChildProfile): Promise<string>;
  updateChild(parentId: string, childId: string, profile: ClaimChildProfile): Promise<void>;
  hasV2Book(parentId: string, childId: string): Promise<boolean>;
  deleteChild(parentId: string, childId: string): Promise<void>;
  /** Links an attempt no parent has claimed; false when a parent already has it. */
  linkAttempt(attemptId: string, link: ClaimLink): Promise<boolean>;
}

const profileColumns = (p: ClaimChildProfile) => ({
  province: p.province, country: p.country, subdivision: p.subdivision,
  learning_goal: p.goals.goal, math_feeling: p.goals.feeling, math_help: p.goals.help,
});

export interface MemoryClaimChild { id: string; parent_id: string; first_name: string; grade: number; province: string; country: string | null; subdivision: string | null; learning_goal: string | null; math_feeling: string | null; math_help: string | null }

export interface MemoryClaimV2Store extends ClaimV2Store {
  children: Map<string, MemoryClaimChild>;
  /** Ids of children with a v2 workbook. */
  v2Books: Set<string>;
  /** Family deletion: the parent's children, their attempts and answers go (the foreign keys cascade). */
  deleteParent(parentId: string): void;
}

export function memoryClaimV2Store(attempts: MemoryAssessmentV2Store, { uuid = randomUUID }: { uuid?: () => string } = {}): MemoryClaimV2Store {
  const children = new Map<string, MemoryClaimChild>();
  const v2Books = new Set<string>();
  const dropAttempts = (match: (row: AttemptV2Row) => boolean) => {
    for (const [id, row] of attempts.attempts) if (match(row)) { attempts.attempts.delete(id); attempts.answers.delete(id); }
  };
  const owned = (parentId: string, childId: string) => children.get(childId)?.parent_id === parentId;
  return {
    children,
    v2Books,
    readAttempt: async (id) => (await attempts.readAttempt(id))?.attempt ?? null,
    expireAttempt: (id) => attempts.expireAttempt(id),
    ownsChild: async (parentId, childId) => owned(parentId, childId),
    countChildren: async (parentId) => [...children.values()].filter((c) => c.parent_id === parentId).length,
    async insertChild(parentId, child) {
      const id = uuid();
      children.set(id, { id, parent_id: parentId, first_name: child.firstName, grade: child.grade, ...profileColumns(child) });
      return id;
    },
    async updateChild(parentId, childId, profile) {
      const child = children.get(childId);
      if (child?.parent_id === parentId) children.set(childId, { ...child, ...profileColumns(profile) });
    },
    hasV2Book: async (parentId, childId) => owned(parentId, childId) && v2Books.has(childId),
    async deleteChild(parentId, childId) {
      if (!owned(parentId, childId)) return;
      children.delete(childId);
      v2Books.delete(childId);
      dropAttempts((row) => row.childId === childId);
    },
    async linkAttempt(attemptId, link) {
      const row = attempts.attempts.get(attemptId);
      if (!row || row.parentId !== null) return false;
      attempts.attempts.set(attemptId, { ...row, ...link });
      return true;
    },
    deleteParent(parentId) {
      for (const child of [...children.values()]) if (child.parent_id === parentId) { children.delete(child.id); v2Books.delete(child.id); }
      dropAttempts((row) => row.parentId === parentId);
    },
  };
}

const fail = (what: string, error: { message: string }): never => {
  throw new Error(`assessment v2 claim ${what}: ${error.message}`);
};

/** The claim store in Supabase. Pass a client with the secret key; `attempts` reads and expires the attempt. */
export function supabaseClaimV2Store(db: AssessmentV2Db, attempts: AssessmentV2Store): ClaimV2Store {
  return {
    readAttempt: async (id) => (await attempts.readAttempt(id))?.attempt ?? null,
    expireAttempt: (id) => attempts.expireAttempt(id),
    async ownsChild(parentId, childId) {
      const { data, error } = await db.from("children").select("id").eq("id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) fail("read child", error);
      return !!data;
    },
    async countChildren(parentId) {
      const { data, error } = await db.from("children").select("id").eq("parent_id", parentId);
      if (error) fail("count children", error);
      return Array.isArray(data) ? data.length : 0;
    },
    async insertChild(parentId, child) {
      const { data, error } = await db.from("children").insert({ parent_id: parentId, first_name: child.firstName, grade: child.grade, ...profileColumns(child) }).select("id").single();
      if (error) fail("insert child", error);
      const id: unknown = (data as { id?: unknown } | null)?.id;
      if (typeof id !== "string") throw new Error("assessment v2 claim insert child: no id came back");
      return id;
    },
    async updateChild(parentId, childId, profile) {
      const { error } = await db.from("children").update(profileColumns(profile)).eq("id", childId).eq("parent_id", parentId);
      if (error) fail("update child", error);
    },
    async hasV2Book(parentId, childId) {
      const { data, error } = await db.from("workbooks").select("id").eq("parent_id", parentId).eq("child_id", childId).eq("generator", "v2").limit(1);
      if (error) fail("read books", error);
      return Array.isArray(data) && data.length > 0;
    },
    async deleteChild(parentId, childId) {
      const { error } = await db.from("children").delete().eq("id", childId).eq("parent_id", parentId);
      if (error) fail("delete child", error);
    },
    async linkAttempt(attemptId, link) {
      const { data, error } = await db.from("assessment_v2_attempts")
        .update({ parent_id: link.parentId, child_id: link.childId, claimed_at: link.claimedAt, report_only: link.reportOnly })
        .eq("id", attemptId).is("parent_id", null).select("id");
      if (error) fail("link attempt", error);
      return Array.isArray(data) && data.length > 0;
    },
  };
}
