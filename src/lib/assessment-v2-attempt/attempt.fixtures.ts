// Test fixtures of the attempt tracer: a frozen synthetic bank, and a fake PostgREST server for the two attempt tables
// (plus children, workbooks and child_bank_state for parent starts and claims) with the migration's unique keys (23505,
// including one open attempt per child), filters, foreign-key cascades, the two unclaimed-cleanup functions (migration
// 20261204172500) and the four atomic functions (migration 20261204183500) and the resume-email claim (20261204193500, global window 20261204201200), behind a real supabase-js client, plus a
// client that marks test families. Each function runs to its end without an await, as its one transaction.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";
import { claimChildChoiceOf } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const RUN = Date.now().toString(36);

export function levelDraft(tag: string, name: string, links: Record<number, string[]>): Rec {
  const draft = named(fullLevelDraft(`${RUN}${tag}`), name);
  recs(draft.topics).forEach((topic, i) => {
    delete topic.buildsOn;
    if (links[i + 1]) topic.buildsOn = links[i + 1];
  });
  return draft;
}

export const levelIdOf = (draft: Rec) => String((draft.level as Rec).id);

export async function importAndFreeze(store: MemoryBankStore, draft: Rec): Promise<void> {
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  await approveAll(store, levelIdOf(draft));
  const frozen = await freezeLevel(store, levelIdOf(draft), { renderer: fakeRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
}

/** Levels "2" and "3", frozen. Returns the bank and the drafts (to freeze again). */
export async function frozenBank(): Promise<{ bank: MemoryBankStore; two: Rec; three: Rec }> {
  const bank = memoryBankStore();
  const two = levelDraft("two", "2", { 8: ["2-7"] });
  const three = withOwnPrompts(levelDraft("three", "3", { 8: ["3-7", "2-20"] }), "L3");
  await importAndFreeze(bank, two);
  await importAndFreeze(bank, three);
  return { bank, two, three };
}

/** Level two again with the test rows of its last topic reversed: a new snapshot with another content hash. */
export function reorderedLastTopic(draft: Rec): Rec {
  const again = structuredClone(draft);
  const last = recs(again.topics)[19];
  last.test = [...recs(last.test)].reverse();
  return again;
}

export interface FakeAttemptsDb {
  db: SupabaseClient;
  attempts: Rec[];
  answers: Rec[];
  /** assessment_v2_resume_sends: one row per resume-link send in the global window (id and claimed_at only). */
  resumeSends: Rec[];
  /** Rows the parent start reads: children, workbooks, child_bank_state (shares children/workbooks with top-level fields). */
  family: { children: Rec[]; workbooks: Rec[]; child_bank_state: Rec[] };
  children: Rec[];
  workbooks: Rec[];
  /** Family deletion: the foreign keys remove the parent's children, attempts and answers. */
  deleteParent(parentId: string): void;
  /** Child deletion: the foreign keys remove the child's attempts and answers. */
  deleteChild(parentId: string, childId: string): void;
  /** The query of every PATCH sent, in order (filters as PostgREST receives them). */
  patches: { table: string; params: URLSearchParams }[];
}

const ATTEMPT_DEFAULTS = {
  status: "in_progress", last_answer_at: null, completed_at: null, result: null, flags: null, facts: null, parent_id: null, child_id: null, claimed_at: null, report_only: false, created_child_on_claim: null, resume_email_count: 0,
};

/** A JSON null stored in a jsonb column: PostgREST sends it as null, `::text` gives "null", and `is.null` never matches it. */
export const JSONB_NULL: Rec = Object.freeze({ jsonbNull: true });

/** A jsonb value stored as this exact text, as Postgres keeps it (a number written `1.0` stays `1.0` in `::text`). */
export class JsonbText {
  constructor(readonly text: string) {}
}

/** A stored jsonb column as JSON. */
const jsonOf = (value: unknown): unknown => (value === JSONB_NULL ? null : value instanceof JsonbText ? JSON.parse(value.text) : value);
const isJsonPath = (col: string) => col.includes("->") && !col.includes("->>");

/**
 * A column, a `column->>key` text field of a JSON column (null when the column or the key is missing), or a
 * `column->key` jsonb field (undefined when missing).
 */
function valueAt(row: Rec, col: string): unknown {
  if (isJsonPath(col)) {
    const [column, field] = col.split("->");
    const json = jsonOf(row[column]);
    return typeof json === "object" && json !== null && !Array.isArray(json) && field in json ? (json as Rec)[field] : undefined;
  }
  const [column, field] = col.split("->>");
  if (field === undefined) return row[column];
  if (row[column] instanceof JsonbText) throw new Error(`${col} on a jsonb text value is not modelled`);
  if (row[column] === JSONB_NULL) return null;
  const json = row[column];
  return typeof json === "object" && json !== null && field in json ? String((json as Rec)[field]) : null;
}

/** A decimal number's text in one form (no sign on 0, no leading zeros, no trailing zeros after the point), or null. */
function decimalText(text: string): string | null {
  const found = /^(-?)([0-9]+)(?:\.([0-9]*))?$/.exec(text);
  if (!found) return null;
  const whole = found[2].replace(/^0+(?=[0-9])/, "");
  const fraction = (found[3] ?? "").replace(/0+$/, "");
  const sign = whole === "0" && fraction === "" ? "" : found[1];
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

/**
 * A number field of a jsonb value stored as text, as Postgres compares it: exactly (numeric), never rounded as a
 * double (`1.00000000000000001` is not 1; `1.0` is). Undefined when the field is not a number in the stored text.
 */
function storedNumberEquals(row: Rec, col: string, filter: string): boolean | undefined {
  const [column, field] = col.split("->");
  const stored = row[column];
  if (!(stored instanceof JsonbText)) return undefined;
  const raw = new RegExp(`"${field}"\\s*:\\s*(-?[0-9][0-9.eE+-]*)`).exec(stored.text)?.[1];
  if (raw === undefined) return undefined;
  const want = decimalText(filter);
  return want !== null && decimalText(raw) === want;
}

/** Rows matching every `col=eq.value` filter of the query; a `column->key` filter compares jsonb values (1.0 = 1). */
function matches(row: Rec, params: URLSearchParams): boolean {
  for (const [col, filter] of params) {
    if (["select", "order", "offset", "limit", "columns"].includes(col)) continue;
    const value = valueAt(row, col);
    if (isJsonPath(col)) {
      if (!filter.startsWith("eq.")) return false;
      const exact = storedNumberEquals(row, col, filter.slice(3));
      if (exact !== undefined) {
        if (!exact) return false;
        continue;
      }
      if (value === undefined || !isDeepStrictEqual(value, JSON.parse(filter.slice(3)))) return false;
      continue;
    }
    if (filter === "is.null") {
      if (value !== null && value !== undefined) return false;
      continue;
    }
    if (!filter.startsWith("eq.")) throw new Error(`filter ${col}=${filter} is not modelled`);
    if (String(value) !== filter.slice(3)) return false;
  }
  return true;
}

/** One selected column: `column`, `alias:column` or `alias:column::text` (a jsonb column as Postgres prints it). */
function selected(row: Rec, item: string): [string, unknown] {
  const found = /^(?:(\w+):)?(\w+)(?:::(\w+))?$/.exec(item);
  if (!found || (found[3] !== undefined && found[3] !== "text")) throw new Error(`select ${item} is not modelled`);
  const [, alias, column, cast] = found;
  const value = row[column];
  if (cast === undefined) return [alias ?? column, jsonOf(value)];
  const asText = value === JSONB_NULL ? "null" : value instanceof JsonbText ? value.text : value === null || value === undefined ? null : typeof value === "object" ? JSON.stringify(value) : String(value);
  return [alias ?? column, asText];
}

function pick(row: Rec, select: string | null): Rec {
  if (!select || select === "*") return Object.fromEntries(Object.keys(row).map((c) => selected(row, c)));
  return Object.fromEntries(select.split(",").map((c) => c.trim()).map((c) => selected(row, c)));
}

/** Unclaimed attempts started at or before the cutoff, oldest first (the cleanup functions' rows). */
const expiredUnclaimed = (attempts: Rec[], cutoff: string) =>
  attempts.filter((a) => a.parent_id === null && Date.parse(String(a.started_at)) <= Date.parse(cutoff))
    .sort((a, b) => Date.parse(String(a.started_at)) - Date.parse(String(b.started_at)));

export function fakeAttemptsDb(): FakeAttemptsDb {
  const attempts: Rec[] = [];
  const answers: Rec[] = [];
  const resumeSends: Rec[] = [];
  const patches: FakeAttemptsDb["patches"] = [];
  let resumeSendId = 0;
  const children: Rec[] = [];
  const workbooks: Rec[] = [];
  const childBankState: Rec[] = [];
  const family: FakeAttemptsDb["family"] = { children, workbooks, child_bank_state: childBankState };
  const tables: Record<string, Rec[]> = { assessment_v2_attempts: attempts, assessment_v2_answers: answers, ...family };
  /** Removes rows in place, then the answers whose attempt went (on delete cascade). */
  const remove = (rows: Rec[], gone: (row: Rec) => boolean) => {
    for (let i = rows.length - 1; i >= 0; i--) if (gone(rows[i])) rows.splice(i, 1);
    const ids = new Set(attempts.map((a) => a.id));
    for (let i = answers.length - 1; i >= 0; i--) if (!ids.has(answers[i].attempt_id)) answers.splice(i, 1);
  };
  const dropChildren = (gone: (child: Rec) => boolean) => {
    const ids = new Set(children.filter(gone).map((c) => c.id));
    remove(children, (c) => ids.has(c.id));
    remove(workbooks, (w) => ids.has(w.child_id));
    remove(childBankState, (s) => ids.has(s.child_id));
    remove(attempts, (a) => ids.has(a.child_id));
  };
  const before = (a: unknown, b: unknown) => Date.parse(String(a)) < Date.parse(String(b));
  const hasV2Book = (parentId: unknown, childId: unknown) =>
    workbooks.some((w) => w.parent_id === parentId && w.child_id === childId && w.generator === "v2")
    || childBankState.some((s) => s.parent_id === parentId && s.child_id === childId);
  /** assessment_v2_attempts_one_open_per_child: true when the row would be a second open attempt of its child. */
  const secondOpen = (row: Rec) => row.child_id !== null && row.child_id !== undefined && row.status === "in_progress"
    && attempts.some((a) => a !== row && a.id !== row.id && a.child_id === row.child_id && a.status === "in_progress");
  const RPC: Record<string, (args: Rec) => unknown> = {
    count_expired_unclaimed_v2_attempts: (args) => expiredUnclaimed(attempts, String(args.p_cutoff)).length,
    delete_expired_unclaimed_v2_attempts(args) {
      const due = expiredUnclaimed(attempts, String(args.p_cutoff));
      const ids = new Set(due.slice(0, Math.min(Math.max(Number(args.p_limit ?? 500), 1), 1000)).map((a) => a.id));
      remove(attempts, (a) => ids.has(a.id));
      return ids.size;
    },
    assessment_v2_expire_if_due(args) {
      const row = attempts.find((a) => a.id === args.p_attempt_id);
      if (!row || row.status !== "in_progress" || !before(row.resume_until, args.p_now)) return false;
      row.status = "expired";
      return true;
    },
    assessment_v2_claim_resume_email(args) {
      const row = attempts.find((a) => a.id === args.p_attempt_id);
      if (!row) return "not_found";
      if (row.status === "expired") return "expired";
      if (row.status !== "in_progress") return "closed";
      if (before(row.resume_until, args.p_now)) {
        row.status = "expired";
        return "expired";
      }
      const sent = Number(row.resume_email_count ?? 0);
      if (sent >= Number(args.p_max_sends ?? 3)) return "rate_limited";
      const since = Date.parse(String(args.p_now)) - Math.max(Number(args.p_window_minutes ?? 10), 1) * 60_000;
      remove(resumeSends, (send) => Date.parse(String(send.claimed_at)) < since);
      if (resumeSends.length >= Number(args.p_global_max ?? 20)) return "rate_limited";
      resumeSends.push({ id: ++resumeSendId, claimed_at: args.p_now });
      row.resume_email_count = sent + 1;
      return "allowed";
    },
    assessment_v2_insert_answer(args) {
      const row = attempts.find((a) => a.id === args.p_attempt_id);
      if (!row) return "not_found";
      if (row.status === "expired") return "expired";
      if (row.status !== "in_progress") return "closed";
      if (before(row.resume_until, args.p_now)) {
        row.status = "expired";
        return "expired";
      }
      if (answers.some((a) => a.attempt_id === row.id && (a.position === args.p_position || a.question_id === args.p_question_id))) return "duplicate";
      answers.push({
        id: randomUUID(), attempt_id: row.id, position: args.p_position, level_id: args.p_level_id, topic_id: args.p_topic_id, question_id: args.p_question_id,
        boxes: args.p_boxes, right: args.p_right, time_ms: args.p_time_ms, away_count: args.p_away_count, away_ms: args.p_away_ms, answered_at: args.p_answered_at,
      });
      Object.assign(row, { resume_until: args.p_resume_until, last_answer_at: args.p_answered_at });
      return "stored";
    },
    assessment_v2_save_report(args) {
      const parentId = args.p_parent_id;
      const row = attempts.find((a) => a.id === args.p_attempt_id);
      if (!row) return { status: "not_found" };
      if (row.status === "in_progress" && before(row.resume_until, args.p_now)) {
        row.status = "expired";
        return { status: "expired" };
      }
      if (row.status === "expired") return { status: "expired" };
      if (row.status !== "completed") return { status: "not_completed" };
      if (row.parent_id !== null) {
        if (row.parent_id !== parentId) return { status: "already_claimed" };
        const saved = children.find((c) => c.id === row.child_id);
        const other = args.p_existing_child_id !== null ? args.p_existing_child_id !== row.child_id
          : args.p_create_new_child && row.created_child_on_claim === false;
        if (other) return { status: "saved_for_other_child", childId: row.child_id, firstName: saved?.first_name };
        return { status: "already_claimed_by_self", childId: row.child_id, reportOnly: row.report_only };
      }
      const profile = {
        province: args.p_province, country: args.p_country, subdivision: args.p_subdivision,
        learning_goal: args.p_goal, math_feeling: args.p_feeling, math_help: args.p_help,
      };
      const family = children.filter((c) => c.parent_id === parentId);
      const choices = () => family.map((c) => claimChildChoiceOf(c as Parameters<typeof claimChildChoiceOf>[0]));
      const selected = args.p_existing_child_id;
      if (selected === null && family.length && !args.p_create_new_child) {
        return { status: "choose_child", children: choices() };
      }
      let childId: unknown;
      let reportOnly = false;
      if (selected !== null) {
        const child = children.find((c) => c.id === selected && c.parent_id === parentId);
        if (!child) return { status: "child_not_found", children: choices() };
        Object.assign(child, profile, {
          math_feeling: profile.math_feeling ?? child.math_feeling,
          math_help: profile.math_help ?? child.math_help,
        });
        childId = child.id;
        reportOnly = hasV2Book(parentId, childId);
      } else {
        if (family.length >= Number(args.p_max_children)) return { status: "too_many_children", children: choices() };
        childId = randomUUID();
        children.push({ id: childId, parent_id: parentId, first_name: args.p_first_name, grade: row.grade, created_at: args.p_now, ...profile });
      }
      Object.assign(row, { parent_id: parentId, child_id: childId, claimed_at: args.p_now, report_only: reportOnly, created_child_on_claim: selected === null });
      return { status: "claimed", childId, reportOnly };
    },
    assessment_v2_start_owned_attempt(args) {
      const { p_parent_id: parentId, p_child_id: childId } = args;
      if (!children.some((c) => c.id === childId && c.parent_id === parentId)) return { status: "not_found" };
      const mine = () => attempts.filter((a) => a.parent_id === parentId && a.child_id === childId && a.status === "in_progress");
      for (const row of mine()) if (before(row.resume_until, args.p_now)) row.status = "expired";
      const open = mine().sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
      if (open) return { status: "resumed", attemptId: open.id, reportOnly: open.report_only };
      const reportOnly = hasV2Book(parentId, childId);
      const row: Rec = {
        id: randomUUID(), ...ATTEMPT_DEFAULTS, parent_id: parentId, child_id: childId, claimed_at: args.p_now, report_only: reportOnly,
        access_token_hash: args.p_access_token_hash, grade: args.p_grade, seed: args.p_seed, rules_version: args.p_rules_version,
        rules: args.p_rules, ladder_versions: args.p_ladder_versions, started_at: args.p_now, resume_until: args.p_resume_until,
      };
      if (secondOpen(row)) throw new Error("assessment_v2_attempts_one_open_per_child");
      attempts.push(JSON.parse(JSON.stringify(row)));
      return { status: "created", attemptId: row.id, reportOnly };
    },
  };
  const rpc = (fn: string, args: Rec): unknown => {
    if (!Object.hasOwn(RPC, fn)) throw new Error(`rpc ${fn} is not modelled`);
    return RPC[fn](args);
  };
  const json = (status: number, body: unknown) => (body === null ? new Response(null, { status }) : Response.json(body, { status }));
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const table = decodeURIComponent(url.pathname).replace("/rest/v1/", "");
    const headers = new Headers(init?.headers);
    const single = headers.get("accept") === "application/vnd.pgrst.object+json";
    const represent = (headers.get("prefer") ?? "").includes("return=representation");
    if (method === "POST" && table.startsWith("rpc/")) return json(200, rpc(table.slice(4), JSON.parse(String(init?.body)) as Rec));
    const rows = Object.hasOwn(tables, table) ? tables[table] : null;
    if (!rows) throw new Error(`${method} ${table} is not modelled`);
    const select = url.searchParams.get("select");
    const reply = (out: Rec[]) => {
      if (single) return out.length === 1 ? json(200, out[0]) : json(406, { code: "PGRST116", message: "not one row" });
      return json(200, out);
    };
    if (method === "POST") {
      const body = JSON.parse(String(init?.body)) as Rec;
      if (table === "assessment_v2_answers") {
        const clash = answers.some((a) => a.attempt_id === body.attempt_id && (a.position === body.position || a.question_id === body.question_id));
        if (clash) return json(409, { code: "23505", message: "duplicate key value violates unique constraint" });
        if (!attempts.some((a) => a.id === body.attempt_id)) return json(409, { code: "23503", message: "no attempt" });
      }
      const row = table === "assessment_v2_attempts" ? { id: randomUUID(), ...ATTEMPT_DEFAULTS, ...body } : { id: randomUUID(), ...body };
      if (table === "assessment_v2_attempts" && secondOpen(row)) return json(409, { code: "23505", message: "duplicate key value violates unique constraint" });
      rows.push(JSON.parse(JSON.stringify(row)));
      return represent ? reply([pick(row, select)]) : json(201, null);
    }
    if (method === "PATCH") {
      patches.push({ table, params: new URLSearchParams(url.searchParams) });
      const patch = JSON.parse(String(init?.body)) as Rec;
      const hit = rows.filter((row) => matches(row, url.searchParams));
      for (const row of hit) Object.assign(row, JSON.parse(JSON.stringify(patch)));
      return represent ? reply(hit.map((row) => pick(row, select))) : json(204, null);
    }
    if (method === "DELETE") {
      const hit = rows.filter((row) => matches(row, url.searchParams));
      if (table === "children") dropChildren((c) => hit.includes(c));
      else remove(rows, (row) => hit.includes(row));
      return represent ? reply(hit.map((row) => pick(row, select))) : json(204, null);
    }
    if (method !== "GET") throw new Error(`${method} is not modelled`);
    let out = rows.filter((row) => matches(row, url.searchParams));
    const order = url.searchParams.get("order");
    if (order) {
      const [col, dir] = order.split(".");
      const cmp = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));
      out = [...out].sort((a, b) => cmp(a[col], b[col]) * (dir === "desc" ? -1 : 1));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    out = out.slice(offset, offset + Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000));
    return reply(out.map((row) => JSON.parse(JSON.stringify(pick(row, select)))));
  };
  const db = createClient("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  const deleteParent = (parentId: string) => {
    dropChildren((c) => c.parent_id === parentId);
    remove(attempts, (a) => a.parent_id === parentId);
  };
  const deleteChild = (parentId: string, childId: string) => dropChildren((c) => c.id === childId && c.parent_id === parentId);
  return { db, attempts, answers, resumeSends, family, children, workbooks, deleteParent, deleteChild, patches };
}

/** A secret-key client whose test_accounts holds `testParent` and admin_users holds `admin`. */
export function markedDb(testParent: string, admin: string): SupabaseClient<Database> {
  const fetch = async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const want = (url.searchParams.get("parent_id") ?? url.searchParams.get("user_id") ?? "").replace("eq.", "");
    const row = table === "test_accounts" && want === testParent ? [{ parent_id: want }] : table === "admin_users" && want === admin ? [{ user_id: want }] : [];
    return Response.json(row);
  };
  return createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
}
