// The store behind a signed-in parent's v2 test (UNI-319): the attempt store, plus the child lookup and the start itself
// as one atomic step (assessment_v2_start_owned_attempt, migration 20261204183500_assessment_v2_atomic_ops): under the
// child's row lock it expires the child's open attempts past their window, resumes the open one, or inserts an attempt
// the family owns from the start (no claim step), report-only when the child has a v2 workbook or bank state. Two starts
// at once give one attempt. Supabase reads use the secret key, filter by the parent from the verified session, and check
// rows as unknown, like supabase-store.ts.
import "server-only";
import { randomUUID } from "node:crypto";
import { toJson } from "@/lib/database";
import { memoryAssessmentV2Store, type MemoryAssessmentV2Store } from "./memory-store";
import { supabaseAssessmentV2Store, type AssessmentV2Db } from "./supabase-store";
import type { AssessmentV2Store, NewAttemptV2 } from "./types";

export interface ParentChildV2 { id: string; grade: number }
/** A start of the family's attempt for the child; `startedAt` is the start's clock. */
export interface OwnedStartV2 extends NewAttemptV2 { parentId: string; childId: string }
export type OwnedStartResultV2 = { status: "created" | "resumed"; attemptId: string; reportOnly: boolean } | { status: "not_found" };
/** An attempt of the child still marked in progress (its window may have passed). */
export interface OpenAttemptV2 { id: string; reportOnly: boolean }

export interface ParentStartV2Store extends AssessmentV2Store {
  /** The child when it belongs to the parent; null otherwise. */
  child(parentId: string, childId: string): Promise<ParentChildV2 | null>;
  /** The family's attempts of the child still marked in progress, newest first. A read only: nothing expires here. */
  openAttempts(parentId: string, childId: string): Promise<OpenAttemptV2[]>;
  startOwnedAttempt(start: OwnedStartV2): Promise<OwnedStartResultV2>;
}

export interface MemoryParentStartV2Store extends ParentStartV2Store, MemoryAssessmentV2Store {
  children: { id: string; parentId: string; grade: number }[];
  workbooks: { parentId: string; childId: string; generator: string }[];
  bankStates: { parentId: string; childId: string }[];
}

export function memoryParentStartV2Store(options: { uuid?: () => string } = {}): MemoryParentStartV2Store {
  const base = memoryAssessmentV2Store(options);
  const children: MemoryParentStartV2Store["children"] = [];
  const workbooks: MemoryParentStartV2Store["workbooks"] = [];
  const bankStates: MemoryParentStartV2Store["bankStates"] = [];
  const owns = (parentId: string, childId: string) => (row: { parentId: string | null; childId: string | null }) => row.parentId === parentId && row.childId === childId;
  return {
    ...base,
    children,
    workbooks,
    bankStates,
    async child(parentId, childId) {
      const row = children.find((c) => c.id === childId && c.parentId === parentId);
      return row ? { id: row.id, grade: row.grade } : null;
    },
    async openAttempts(parentId, childId) {
      return [...base.attempts.values()].filter(owns(parentId, childId)).filter((a) => a.status === "in_progress")
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((a) => ({ id: a.id, reportOnly: a.reportOnly }));
    },
    // Runs to its end without an await, as the SQL function's one transaction.
    async startOwnedAttempt(start) {
      const { parentId, childId, ...attempt } = start;
      if (!children.some((c) => c.id === childId && c.parentId === parentId)) return { status: "not_found" };
      const mine = () => [...base.attempts.values()].filter(owns(parentId, childId)).filter((a) => a.status === "in_progress");
      for (const row of mine()) if (Date.parse(row.resumeUntil) < Date.parse(start.startedAt)) base.attempts.set(row.id, { ...row, status: "expired" });
      const open = mine().sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      if (open) return { status: "resumed", attemptId: open.id, reportOnly: open.reportOnly };
      const reportOnly = workbooks.some((w) => owns(parentId, childId)(w) && w.generator === "v2") || bankStates.some(owns(parentId, childId));
      const id = (options.uuid ?? randomUUID)();
      base.attempts.set(id, {
        ...structuredClone(attempt), id, status: "in_progress", lastAnswerAt: null, completedAt: null, result: null, flags: null, facts: null,
        parentId, childId, claimedAt: start.startedAt, reportOnly,
      });
      base.answers.set(id, []);
      return { status: "created", attemptId: id, reportOnly };
    },
  };
}

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const fail = (what: string, error: { message: string }): never => {
  throw new Error(`assessment v2 ${what}: ${error.message}`);
};

/** The answer of assessment_v2_start_owned_attempt, checked; anything else is a broken contract and throws. */
export function ownedStartResultOf(value: unknown): OwnedStartResultV2 {
  if (isRec(value) && value.status === "not_found") return { status: "not_found" };
  if (isRec(value) && (value.status === "created" || value.status === "resumed") && typeof value.attemptId === "string" && typeof value.reportOnly === "boolean") {
    return { status: value.status, attemptId: value.attemptId, reportOnly: value.reportOnly };
  }
  throw new Error(`assessment v2 start owned attempt: unexpected answer ${JSON.stringify(value)}`);
}

export function supabaseParentStartV2Store(db: AssessmentV2Db): ParentStartV2Store {
  return {
    ...supabaseAssessmentV2Store(db),
    async child(parentId, childId) {
      const { data, error } = await db.from("children").select("id, grade").eq("id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) fail("read child", error);
      if (!isRec(data)) return null;
      if (typeof data.id !== "string" || typeof data.grade !== "number") throw new Error("assessment v2 child row is malformed");
      return { id: data.id, grade: data.grade };
    },
    async openAttempts(parentId, childId) {
      const { data, error } = await db.from("assessment_v2_attempts").select("id, report_only").eq("parent_id", parentId).eq("child_id", childId)
        .eq("status", "in_progress").order("started_at", { ascending: false });
      if (error) fail("read open attempts", error);
      const rows: unknown[] = Array.isArray(data) ? data : [];
      return rows.map((row) => {
        if (!isRec(row) || typeof row.id !== "string" || typeof row.report_only !== "boolean") throw new Error("assessment v2 open attempt row is malformed");
        return { id: row.id, reportOnly: row.report_only };
      });
    },
    async startOwnedAttempt(start) {
      const { data, error } = await db.rpc("assessment_v2_start_owned_attempt", {
        p_parent_id: start.parentId, p_child_id: start.childId, p_now: start.startedAt, p_access_token_hash: start.accessTokenHash,
        p_grade: start.grade, p_seed: start.seed, p_rules_version: start.rulesVersion, p_rules: toJson(start.rules),
        p_ladder_versions: toJson(start.ladderVersions), p_resume_until: start.resumeUntil,
      });
      if (error) fail("start owned attempt", error);
      return ownedStartResultOf(data);
    },
  };
}
