// Test fixtures of the attempt tracer: a frozen synthetic bank, and a fake PostgREST server for the two attempt tables
// (plus children, workbooks and child_bank_state for parent starts and claims) with the migration's unique keys (23505),
// filters, foreign-key cascades and the two unclaimed-cleanup functions (migration 20261204172500), behind a real
// supabase-js client, plus a client that marks test families.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";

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
  /** Rows the parent start reads: children, workbooks, child_bank_state (shares children/workbooks with top-level fields). */
  family: { children: Rec[]; workbooks: Rec[]; child_bank_state: Rec[] };
  children: Rec[];
  workbooks: Rec[];
  /** Family deletion: the foreign keys remove the parent's children, attempts and answers. */
  deleteParent(parentId: string): void;
}

const ATTEMPT_DEFAULTS = {
  status: "in_progress", last_answer_at: null, completed_at: null, result: null, flags: null, parent_id: null, child_id: null, claimed_at: null, report_only: false,
};

/** Rows matching every `col=eq.value` filter of the query. */
function matches(row: Rec, params: URLSearchParams): boolean {
  for (const [col, filter] of params) {
    if (["select", "order", "offset", "limit", "columns"].includes(col)) continue;
    if (filter === "is.null") {
      if (row[col] !== null && row[col] !== undefined) return false;
      continue;
    }
    if (!filter.startsWith("eq.")) throw new Error(`filter ${col}=${filter} is not modelled`);
    if (String(row[col]) !== filter.slice(3)) return false;
  }
  return true;
}

function pick(row: Rec, select: string | null): Rec {
  if (!select || select === "*") return { ...row };
  return Object.fromEntries(select.split(",").map((c) => c.trim()).map((c) => [c, row[c]]));
}

/** Unclaimed attempts started at or before the cutoff, oldest first (the cleanup functions' rows). */
const expiredUnclaimed = (attempts: Rec[], cutoff: string) =>
  attempts.filter((a) => a.parent_id === null && Date.parse(String(a.started_at)) <= Date.parse(cutoff))
    .sort((a, b) => Date.parse(String(a.started_at)) - Date.parse(String(b.started_at)));

export function fakeAttemptsDb(): FakeAttemptsDb {
  const attempts: Rec[] = [];
  const answers: Rec[] = [];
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
  const rpc = (fn: string, args: Rec): number => {
    const due = expiredUnclaimed(attempts, String(args.p_cutoff));
    if (fn === "count_expired_unclaimed_v2_attempts") return due.length;
    if (fn !== "delete_expired_unclaimed_v2_attempts") throw new Error(`rpc ${fn} is not modelled`);
    const ids = new Set(due.slice(0, Math.min(Math.max(Number(args.p_limit ?? 500), 1), 1000)).map((a) => a.id));
    remove(attempts, (a) => ids.has(a.id));
    return ids.size;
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
      rows.push(JSON.parse(JSON.stringify(row)));
      return represent ? reply([pick(row, select)]) : json(201, null);
    }
    if (method === "PATCH") {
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
  return { db, attempts, answers, family, children, workbooks, deleteParent };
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
