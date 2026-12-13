// Shared pieces of the bank store tests: synthetic drafts from the invented topic, and a fake Supabase (PostgREST)
// whose bank_write_level keeps the rules of the memory store, so the Supabase adapter is tested through the wire it
// really uses, with PostgREST's cap of 1,000 rows a read.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { inventedDraft } from "@/lib/workbook-v2/testing/sample";
import { memoryBankStore, type MemoryBankStore } from "./memory-store";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];

/** The invented topic as a draft of the level `synth-test-<tag>`, its sheet ids marked with the tag too. */
export function synthDraft(tag: string): Rec {
  const draft = inventedDraft();
  const sheetId = (id: unknown) => `${tag}-${String(id)}`;
  (draft.level as Rec).id = `synth-test-${tag}`;
  for (const topic of recs(draft.topics)) topic.sheets = (topic.sheets as string[]).map(sheetId);
  for (const sheet of recs(draft.sheets)) sheet.id = sheetId(sheet.id);
  return draft;
}

/** The draft as the level `name`: its topic codes and the builds-on links within the level follow the new name. */
export function named(draft: Rec, name: string): Rec {
  const copy = structuredClone(draft);
  const old = String((copy.level as Rec).name);
  const rename = (code: unknown) => String(code).replace(new RegExp(`^${old}-`), `${name}-`);
  (copy.level as Rec).name = name;
  for (const topic of recs(copy.topics)) {
    topic.code = rename(topic.code);
    if (Array.isArray(topic.buildsOn)) topic.buildsOn = topic.buildsOn.map(rename);
  }
  return copy;
}

/** The draft with `count` more questions: copies of its first question under new ids. */
export function withExtraQuestions(draft: Rec, count: number, prefix = "extra", { named = false }: { named?: boolean } = {}): Rec {
  const copy = structuredClone(draft);
  const first = recs(copy.questions)[0];
  const extra = Array.from({ length: count }, (_, i) => ({ ...structuredClone(first), id: `${prefix}-${i + 1}`, basis: { note: `Synthetic copy ${i + 1}.` } }));
  copy.questions = [...recs(copy.questions), ...extra];
  if (named) {
    // A freeze copies only the questions that a live sheet draws on (UNI-404): the first story row names the copies too.
    const row = recs(copy.sheets).flatMap((sheet) => recs((sheet.front as Rec).rows)).find((one) => one.shape === "story");
    if (!row) throw new Error("the draft has no story row to name the extra questions");
    const limits = row.limits as { questions: string[] };
    limits.questions = [...limits.questions, ...extra.map((one) => one.id)];
  }
  return copy;
}

type Row = Record<string, unknown>;

/** One PostgREST filter: `eq.value` or `in.(a,b)`. */
function matches(value: unknown, filter: string): boolean {
  if (filter.startsWith("eq.")) return String(value) === filter.slice(3);
  if (filter.startsWith("in.(") && filter.endsWith(")")) return filter.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(value));
  throw new Error(`filter ${filter} is not modelled`);
}

/** Orders by each `column.direction` of PostgREST's order, numbers as numbers. */
function compareBy(order: string): (a: Row, b: Row) => number {
  const columns = order.split(",").filter(Boolean).map((one) => one.split(".")[0]);
  return (a, b) => {
    for (const col of columns) {
      const [x, y] = [a[col], b[col]];
      const diff = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      if (diff !== 0) return diff;
    }
    return 0;
  };
}

/** PostgREST's answer to a read: eq and in filters, order by columns, offset and limit, at most 1000 rows. */
function select(rows: Row[], params: URLSearchParams): Row[] {
  const out = rows
    .filter((r) => [...params].every(([k, v]) => ["select", "order", "limit", "offset"].includes(k) || matches(r[k], v)))
    .sort(compareBy(params.get("order") ?? ""));
  const offset = Number(params.get("offset") ?? 0);
  return out.slice(offset, offset + Math.min(Number(params.get("limit") ?? 1000), 1000));
}

export interface FakeBankSupabase {
  db: ReturnType<typeof createClient<Database>>;
  memory: MemoryBankStore;
  /** Each call as "METHOD /path?offset". */
  calls: string[];
  /** Optional hook run before a request executes, for injecting concurrent writes between paged reads. */
  onRequest?: (call: string, init?: RequestInit) => Promise<void> | void;
  /** A database without 20261213130000_bank_freeze_story_dependencies: it has bank_freeze_level and no bank_freeze_level_v2. */
  missingFreezeV2?: boolean;
}

export function fakeBankSupabase(): FakeBankSupabase {
  const memory = memoryBankStore();
  const calls: string[] = [];
  const json = (status: number, body: unknown) => Response.json(body, { status });
  const tables = (): Record<string, Row[]> => {
    const t = memory.tables;
    const rows = (list: Iterable<object>): Row[] => [...list].map((row) => Object.fromEntries(Object.entries(row)));
    return {
      bank_levels: rows([...t.levels.values()].map(({ row, version }) => ({ ...row, updated_at: version }))),
      bank_topics: rows(t.topics.values()), bank_sheets: rows(t.sheets.values()), bank_questions: rows(t.questions.values()),
      bank_scenarios: rows(t.scenarios.values()), bank_region_packs: rows(t.regionPacks.values()),
      bank_reviews: rows(t.reviews.map((review) => Object.fromEntries(Object.entries(review).filter(([key]) => key !== "inputs_hash")))), bank_snapshots: rows(t.snapshots.values()),
      bank_sheet_decisions: rows(t.reviews.filter((r) => r.inputs_hash).map((r) => decisionRow(r))),
      bank_snapshot_items: [...t.snapshotItems].flatMap(([snapshotId, items]) => rows(items.map((item) => ({ snapshot_id: snapshotId, ...item })))),
    };
  };
  const keyOf = (reviewId: number) => [...memory.tables.decisionKeys].find(([, id]) => id === reviewId)?.[0] ?? null;
  const decisionRow = (r: { id: number; level_id: string; item_key: string; revision: number; reviewer: string; decision: string; comment: string | null; inputs_hash?: string | null; created_at: string }): Row => ({
    review_id: r.id, level_id: r.level_id, sheet_id: r.item_key, revision: r.revision, reviewer: r.reviewer, decision: r.decision, comment: r.comment,
    inputs_hash: r.inputs_hash, request_key: keyOf(r.id), created_at: r.created_at,
  });
  const fake: FakeBankSupabase = {
    db: null as unknown as ReturnType<typeof createClient<Database>>,
    memory,
    calls,
  };
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const path = decodeURIComponent(url.pathname);
    const call = `${method} ${path}?${url.searchParams.get("offset") ?? ""}`;
    calls.push(call);
    if (fake.onRequest) await fake.onRequest(call, init);
    if (method === "POST" && path === "/rest/v1/rpc/bank_write_level") {
      const written = await memory.writeLevel(JSON.parse(String(init?.body)).p_write);
      if (written.ok) return json(200, { version: written.version });
      return json(400, { code: written.problem.includes("belong to another level") ? "23505" : "PT409", message: written.problem });
    }
    // bank_freeze_level keeps the rules that deployed code from before UNI-404 calls; bank_freeze_level_v2 has the rules
    // of UNI-404. Without the migration there is no bank_freeze_level_v2: PostgREST answers PGRST202 (missingFreezeV2).
    if (method === "POST" && (path === "/rest/v1/rpc/bank_freeze_level" || path === "/rest/v1/rpc/bank_freeze_level_v2")) {
      if (path.endsWith("_v2") && fake.missingFreezeV2) {
        return json(404, { code: "PGRST202", message: "Could not find the function public.bank_freeze_level_v2(p_freeze) in the schema cache" });
      }
      try {
        const write = JSON.parse(String(init?.body)).p_freeze;
        const written = await (path.endsWith("_v2") ? memory.writeSnapshot(write) : memory.writeSnapshotV1(write));
        return written.ok ? json(200, { snapshotId: written.snapshotId, version: written.version }) : json(400, { code: "PT409", message: written.problem });
      } catch (error) {
        return json(400, { code: "23514", message: error instanceof Error ? error.message : String(error) });
      }
    }
    if (method === "POST" && path === "/rest/v1/bank_sheet_decisions") {
      // The trigger: a request key used already is 23505; then the level version and the revision (PT409).
      const { sheet_id, ...decision } = JSON.parse(String(init?.body));
      if (memory.tables.decisionKeys.has(decision.request_key)) return json(409, { code: "23505", message: "duplicate key value violates unique constraint \"bank_sheet_decisions_request_key_key\"" });
      const added = await memory.addReview({ ...decision, item_kind: "sheet", item_key: sheet_id });
      if (!added.ok) return json(400, { code: "PT409", message: added.problem });
      return json(201, decisionRow(added.review));
    }
    if (method === "POST" && path === "/rest/v1/bank_reviews") {
      const added = await memory.addReview(JSON.parse(String(init?.body)));
      if (!added.ok) return json(400, { code: "PT409", message: added.problem });
      return json(201, new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json" ? added.review : [added.review]);
    }
    const table = path.replace("/rest/v1/", "");
    const all = tables();
    if (method !== "GET" || !(table in all)) throw new Error(`${method} ${path} is not modelled`);
    const embedHash = table === "bank_reviews" && (url.searchParams.get("select") ?? "").includes("bank_sheet_decisions(inputs_hash)");
    const hashes = new Map(all.bank_sheet_decisions.map((d) => [d.review_id, d.inputs_hash]));
    const rows = select(all[table], url.searchParams)
      .map((r) => (embedHash ? { ...r, bank_sheet_decisions: hashes.has(r.id) ? { inputs_hash: hashes.get(r.id) } : null } : r))
      .map((r) => JSON.parse(JSON.stringify(r)));
    if (new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json") {
      return rows.length === 1 ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" });
    }
    return json(200, rows);
  };
  fake.db = createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  return fake;
}
