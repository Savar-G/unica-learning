// The store behind a signed-in parent's v2 test (UNI-319): the attempt store, plus the child lookup, the family's open
// v2 attempts for a child, whether the child already has a v2 workbook, and an insert of an attempt the family owns
// from the start (no claim step). Supabase reads use the secret key, filter by the parent from the verified session,
// and check rows as unknown, like supabase-store.ts.
import "server-only";
import { memoryAssessmentV2Store, type MemoryAssessmentV2Store } from "./memory-store";
import { supabaseAssessmentV2Store, type AssessmentV2Db } from "./supabase-store";
import type { AssessmentV2Store, NewAttemptV2 } from "./types";

export interface ParentChildV2 { id: string; grade: number }
/** An open (in progress) attempt of the family for a child, newest first. */
export interface OpenAttemptV2 { id: string; reportOnly: boolean }
export interface OwnedAttemptV2 extends NewAttemptV2 { parentId: string; childId: string; claimedAt: string; reportOnly: boolean }

export interface ParentStartV2Store extends AssessmentV2Store {
  /** The child when it belongs to the parent; null otherwise. */
  child(parentId: string, childId: string): Promise<ParentChildV2 | null>;
  /** The family's in-progress v2 attempts for the child, newest start first. */
  openAttempts(parentId: string, childId: string): Promise<OpenAttemptV2[]>;
  /** True when the child has a v2 workbook (workbooks.generator = 'v2') or any child_bank_state row. */
  hasV2Book(parentId: string, childId: string): Promise<boolean>;
  insertOwnedAttempt(row: OwnedAttemptV2): Promise<string>;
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
    async hasV2Book(parentId, childId) {
      return workbooks.some((w) => owns(parentId, childId)(w) && w.generator === "v2") || bankStates.some(owns(parentId, childId));
    },
    async insertOwnedAttempt(row) {
      const { parentId, childId, claimedAt, reportOnly, ...attempt } = row;
      const id = await base.insertAttempt(attempt);
      const stored = base.attempts.get(id);
      if (!stored) throw new Error(`no attempt ${id}`);
      base.attempts.set(id, { ...stored, parentId, childId, claimedAt, reportOnly });
      return id;
    },
  };
}

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const fail = (what: string, error: { message: string }): never => {
  throw new Error(`assessment v2 ${what}: ${error.message}`);
};

export function supabaseParentStartV2Store(db: AssessmentV2Db): ParentStartV2Store {
  /** True when `table` has a row for the child matching every extra filter. */
  const anyRow = async (table: string, column: string, parentId: string, childId: string, extra: Record<string, string> = {}): Promise<boolean> => {
    let query = db.from(table).select(column).eq("parent_id", parentId).eq("child_id", childId);
    for (const [key, value] of Object.entries(extra)) query = query.eq(key, value);
    const { data, error } = await query.limit(1);
    if (error) fail(`read ${table}`, error);
    return Array.isArray(data) && data.length > 0;
  };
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
      const { data, error } = await db.from("assessment_v2_attempts").select("id, report_only")
        .eq("parent_id", parentId).eq("child_id", childId).eq("status", "in_progress").order("started_at", { ascending: false });
      if (error) fail("read open attempts", error);
      const rows: unknown[] = Array.isArray(data) ? data : [];
      return rows.map((row) => {
        if (!isRec(row) || typeof row.id !== "string") throw new Error("assessment v2 open attempt row is malformed");
        return { id: row.id, reportOnly: row.report_only === true };
      });
    },
    async hasV2Book(parentId, childId) {
      const [book, bank] = await Promise.all([
        anyRow("workbooks", "id", parentId, childId, { generator: "v2" }),
        anyRow("child_bank_state", "child_id", parentId, childId),
      ]);
      return book || bank;
    },
    async insertOwnedAttempt(row) {
      const { data, error } = await db.from("assessment_v2_attempts").insert({
        access_token_hash: row.accessTokenHash, grade: row.grade, seed: row.seed, rules_version: row.rulesVersion, rules: row.rules,
        ladder_versions: row.ladderVersions, started_at: row.startedAt, resume_until: row.resumeUntil,
        parent_id: row.parentId, child_id: row.childId, claimed_at: row.claimedAt, report_only: row.reportOnly,
      }).select("id").single();
      if (error) fail("insert owned attempt", error);
      if (!isRec(data) || typeof data.id !== "string") throw new Error("assessment v2 insert owned attempt: no id came back");
      return data.id;
    },
  };
}
