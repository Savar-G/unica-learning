import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { scanMaintenanceRelease, scanProgressAccess } from "@/lib/workbook-scan-access";
import { createWorkbookScanProgressSweep } from "@/lib/workbook-scan-progress-sweep-server";
vi.mock("server-only", () => ({}));

const id = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const past = "2020-01-01T00:00:00Z", future = "2099-01-01T00:00:00Z";
const FAMILIES = {
  ended: { kind: "ended", ends_at: past }, paused: { kind: "paused", next_charge_at: future }, payment_failed: { kind: "payment_failed" },
  not_started: { kind: "not_started" }, ending_past: { kind: "ending", ends_at: past }, ending_without_end: { kind: "ending" },
  free_month_without_charge: { kind: "free_month" }, no_plan: null, other_family_plan: { kind: "paying", other: true },
  unlisted_test: { kind: "paying", marked: true }, listed_unmarked: { kind: "paying", listed: true },
  paying: { kind: "paying" }, free_month: { kind: "free_month", next_charge_at: future }, ending: { kind: "ending", ends_at: future },
  listed_test: { kind: "ended", listed: true, marked: true },
} as const;
type Family = keyof typeof FAMILIES;
const OPEN: readonly Family[] = ["paying", "free_month", "ending", "listed_test"];
type Call = { name: string; body: Record<string, unknown>; url: string };
type Plan = { kind: string; next_charge_at?: string; ends_at?: string; other?: boolean; marked?: boolean; listed?: boolean } | null;

function setup(families: readonly Family[], lists: Partial<Record<string, readonly number[]>> = {}) {
  const plan = (i: number): Plan => FAMILIES[families[i]];
  const calls: Call[] = [], state = { fail: null as ((call: Call) => boolean) | null, closed: new Set<number>(), writes: [] as string[] };
  const everyBook = families.map((_, i) => i);
  const marks = everyBook.filter(i => plan(i)?.marked).map(i => ({ parent_id: id(2, i) }));
  const planRows = () => everyBook.flatMap(i => {
    const p = plan(i);
    return p ? [{ child_id: id(3, i), parent_id: id(2, p.other ? i + 5000 : i), kind: state.closed.has(i) ? "ended" : p.kind,
      next_charge_at: p.next_charge_at ?? null, ends_at: p.ends_at ?? null, monthly_cents: 7999, ending_free: false }] : [];
  });
  const db = createClient<Database>("https://sweep.example.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const call = { name: url.pathname.split("/").at(-1)!, body: init?.body ? JSON.parse(String(init.body)) : {}, url: url.href };
      calls.push(call);
      if (state.fail?.(call)) return Response.json({ code: "57P01", message: "private details" }, { status: 400 });
      const pick = <T extends Record<string, unknown>>(rows: readonly T[]) => rows.filter(row => ["parent_id", "child_id"].every(column => {
        const asked = url.searchParams.get(column), value = String(row[column]);
        return !asked || (asked.startsWith("in.(") ? asked.slice(4, -1).split(",").includes(value) : asked === `eq.${value}`);
      })).slice(0, 1000);
      switch (call.name) {
        case "list_workbook_scan_recovery_books": {
          const { p_kind, p_after, p_limit } = call.body as { p_kind: string; p_after: string | null; p_limit: number };
          return Response.json((lists[p_kind] ?? []).map(i => ({ workbook_id: id(1, i), parent_id: id(2, i), child_id: id(3, i), number: 1, delivery_audit_id: i + 1 }))
            .filter(row => !p_after || row.workbook_id > p_after).slice(0, p_limit));
        }
        case "test_accounts": return Response.json(pick(marks));
        case "child_plan_states": return Response.json(pick(planRows()));
        case "reconcile_workbook_scan_progress": {
          const books = call.body.p_books as string[];
          state.writes.push(...books);
          return Response.json(books.map(workbookId => ({ workbookId, result: { status: "waiting" } })));
        }
        case "workbook_scan_clock_requests": return Response.json([], { headers: { "Content-Range": "*/0" } });
        case "read_workbook_scan_inactivity_context":
          state.writes.push(`calendar ${call.body.p_book}`);
          return Response.json({ status: "read", observed_at: "2026-11-07T08:00:00Z", identity: null });
        default: throw new Error(`Unexpected synthetic request ${call.name}`);
      }
    } },
  });
  const listed = everyBook.filter(i => plan(i)?.listed).map(i => id(2, i));
  const env = { WORKBOOK_SCAN_PROGRESS_ENABLED: "families", WORKBOOK_SCAN_TEST_PARENT_IDS: listed.join(",") || id(9, 9) };
  const count = (name: string) => calls.filter(c => c.name === name).length;
  return { calls, state, count, access: scanProgressAccess(db, scanMaintenanceRelease(env)!),
    run: (time = { now: () => 0, endAt: 100 }) => createWorkbookScanProgressSweep(db, { env })!.run(time) };
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const ended = (n: number): Family[] => Array.from({ length: n }, () => "ended");

describe("scan progress sweep selection", () => {
  it("admits the same families in one batch as one at a time, for every kind of family", async () => {
    const kinds = Object.keys(FAMILIES) as Family[];
    const f = setup(kinds), rows = kinds.map((_, i) => ({ parentId: id(2, i), childId: id(3, i) }));
    const one: string[] = [];
    for (const row of rows) if (await f.access.allowed(row.parentId, row.childId)) one.push(row.parentId);
    expect(one.map(parent => kinds[rows.findIndex(r => r.parentId === parent)]).sort()).toEqual([...OPEN].sort());
    f.calls.length = 0;
    expect((await f.access.allowedAmong(rows)).map(row => row.parentId)).toEqual(one);
    expect(f.calls.map(c => c.name).sort()).toEqual(["child_plan_states", "test_accounts"]);
    expect(await f.access.allowedAmong([])).toEqual([]);
  });

  it("reaches the first five open books behind 250 ended ones in list order, with a few reads and short addresses", async () => {
    const f = setup([...ended(250), "paying", "unlisted_test", "ending", "free_month", "paused", "paying", "paying", "paying"], { due: range(0, 258) });
    const result = await f.run();
    expect(result).toMatchObject({ selectedBooks: 5, moreMayRemain: true });
    expect(f.state.writes).toEqual([250, 252, 253, 255, 256].map(i => id(1, i)));
    const lists = f.calls.filter(c => c.name === "list_workbook_scan_recovery_books" && c.body.p_kind === "due");
    expect(lists.map(c => [c.body.p_limit, c.body.p_after])).toEqual([[100, null], [100, id(1, 99)], [100, id(1, 199)]]);
    expect(f.calls.length).toBeLessThan(45);
    expect(Math.max(...f.calls.map(c => c.url.length))).toBeLessThan(8000);
  });

  it("goes past 1,000 closed books and handles a book that is on two lists", async () => {
    const open = 1100, f = setup([...ended(open), "paying"], { due: range(0, open + 1), inactivity: range(0, open + 1) });
    expect(await f.run()).toMatchObject({ selectedBooks: 1, calendars: { none: 1 } });
    expect(f.state.writes).toEqual([id(1, open), `calendar ${id(1, open)}`]);
  });

  it("never acts on a book whose plan closes after the batch read", async () => {
    const f = setup(["paying", "paying"], { due: [0, 1] });
    f.state.fail = call => {
      if (call.name === "child_plan_states" && call.url.includes("eq.")) f.state.closed.add(0);
      return false;
    };
    expect(await f.run()).toMatchObject({ selectedBooks: 1 });
    expect(f.state.writes).toEqual([id(1, 1)]);
  });

  it("fills the last slot on the next page without asking for plans of test accounts or later books", async () => {
    const f = setup([...ended(96), "listed_test", "listed_test", "listed_test", "listed_test", "unlisted_test", "listed_test", "paying"], { due: range(0, 103) });
    f.state.fail = call => call.name === "child_plan_states" && f.count("child_plan_states") > 1;
    expect(await f.run()).toMatchObject({ selectedBooks: 5 });
    expect(f.state.writes).toEqual([96, 97, 98, 99, 101].map(i => id(1, i)));
    expect(f.count("child_plan_states")).toBe(1);
  });

  it("requires an earlier family's plan even when five test books could fill the batch", async () => {
    const f = setup(["paying", "listed_test", "listed_test", "listed_test", "listed_test", "listed_test"], { due: range(0, 6) });
    f.state.fail = call => call.name === "child_plan_states";
    await expect(f.run()).rejects.toThrow("scan_maintenance_plan_gate_read");
    expect(f.state.writes).toEqual([]);
    f.state.fail = null;
    await f.run();
    expect(f.state.writes).toEqual(range(0, 5).map(i => id(1, i)));
  });

  it.each(["test_accounts", "child_plan_states"])("stops the whole run when a later %s batch fails, then reaches every book on the next run", async table => {
    const f = setup(["paying", ...ended(150), "paying"], { due: range(0, 152) });
    f.state.fail = call => call.name === table && call.url.includes("in.") && f.count(table) === 2;
    await expect(f.run()).rejects.toThrow(table === "test_accounts" ? "scan_maintenance_test_gate_read" : "scan_maintenance_plan_gate_read");
    expect(f.state.writes).toEqual([]);
    f.state.fail = null;
    expect(await f.run()).toMatchObject({ selectedBooks: 2 });
    expect(f.state.writes).toEqual([id(1, 0), id(1, 151)]);
  });

  it("stops between pages when the time is up", async () => {
    const f = setup(ended(300), { unseeded: range(0, 300) });
    await expect(f.run({ now: () => f.count("list_workbook_scan_recovery_books") < 2 ? 0 : 100, endAt: 100 })).rejects.toThrow("scan_maintenance_selection_timeout");
    expect(f.count("list_workbook_scan_recovery_books")).toBe(2);
  });
});
