// Test fixtures of the attempt tracer: a frozen synthetic bank, and a fake PostgREST server for the two attempt tables
// with the migration's unique keys (23505) and filters, behind a real supabase-js client.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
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
}

const ATTEMPT_DEFAULTS = {
  status: "in_progress", last_answer_at: null, completed_at: null, result: null, flags: null, parent_id: null, child_id: null, claimed_at: null, report_only: false,
};

/** Rows matching every `col=eq.value` filter of the query. */
function matches(row: Rec, params: URLSearchParams): boolean {
  for (const [col, filter] of params) {
    if (["select", "order", "offset", "limit", "columns"].includes(col)) continue;
    if (!filter.startsWith("eq.")) throw new Error(`filter ${col}=${filter} is not modelled`);
    if (String(row[col]) !== filter.slice(3)) return false;
  }
  return true;
}

function pick(row: Rec, select: string | null): Rec {
  if (!select || select === "*") return { ...row };
  return Object.fromEntries(select.split(",").map((c) => c.trim()).map((c) => [c, row[c]]));
}

export function fakeAttemptsDb(): FakeAttemptsDb {
  const attempts: Rec[] = [];
  const answers: Rec[] = [];
  const json = (status: number, body: unknown) => (body === null ? new Response(null, { status }) : Response.json(body, { status }));
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const table = decodeURIComponent(url.pathname).replace("/rest/v1/", "");
    const headers = new Headers(init?.headers);
    const single = headers.get("accept") === "application/vnd.pgrst.object+json";
    const represent = (headers.get("prefer") ?? "").includes("return=representation");
    const rows = table === "assessment_v2_attempts" ? attempts : table === "assessment_v2_answers" ? answers : null;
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
    if (method !== "GET") throw new Error(`${method} is not modelled`);
    let out = rows.filter((row) => matches(row, url.searchParams));
    const order = url.searchParams.get("order");
    if (order) {
      const [col, dir] = order.split(".");
      out = [...out].sort((a, b) => (Number(a[col]) - Number(b[col])) * (dir === "desc" ? -1 : 1));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    out = out.slice(offset, offset + Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000));
    return reply(out.map((row) => JSON.parse(JSON.stringify(pick(row, select)))));
  };
  const db = createClient("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  return { db, attempts, answers };
}
