import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { adVisitRow } from "@/lib/ad-visits";
import type { Database } from "@/lib/database";
import { buildTeamDigest, digestPeriod, readFrom, teamDigestEmail } from "@/lib/team-digest";
import { CLEAR_QUEUE_MAX, teamDigestStore } from "@/lib/team-digest-store";

vi.mock("server-only", () => ({}));

const at = "2026-11-12T19:00:00.000Z";
const parent = "11111111-aaaa-4aaa-8aaa-000000000001";
const child = "22222222-bbbb-4bbb-8bbb-000000000002";
const period = digestPeriod("2026-11-13");
type Row = Record<string, unknown>;

function reader(tables: Record<string, Row[]>) {
  const requests: URL[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      const table = url.pathname.split("/").pop()!;
      if (table === "scan_team_waiting_count") return Response.json(0);
      let rows = [...(tables[table] ?? [])];
      /** A column, or a JSON path ("result->>status", "result->gapTopics"). */
      const value = (r: Row, path: string): unknown => path.split(/->>?/).reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Row)[k] : undefined), r);
      const matches = (r: Row, key: string, filter: string) => {
        if (filter.startsWith("gte.")) return String(value(r, key)) >= filter.slice(4);
        if (filter.startsWith("lt.")) return value(r, key) != null && String(value(r, key)) < filter.slice(3);
        return true;
      };
      for (const [key, filter] of url.searchParams) {
        if (key === "or") {
          const parts = filter.slice(1, -1).split(",").map((p) => { const dot = p.indexOf("."); return [p.slice(0, dot), p.slice(dot + 1)]; });
          rows = rows.filter((r) => parts.some(([k, f]) => matches(r, k, f)));
          continue;
        }
        if (filter === "not.is.null") rows = rows.filter((r) => value(r, key) != null);
        if (filter === "is.null") rows = rows.filter((r) => value(r, key) == null);
        if (filter.startsWith("eq.")) rows = rows.filter((r) => String(value(r, key)) === filter.slice(3));
        if (filter.startsWith("in.(")) {
          const values = filter.slice(4, -1).split(",");
          rows = rows.filter((r) => values.includes(String(r[key])));
        }
        if (filter.startsWith("gte.") || filter.startsWith("lt.")) rows = rows.filter((r) => matches(r, key, filter));
      }
      const order = url.searchParams.get("order")?.split(",")[0];
      if (order) {
        const [key, direction] = order.split(".");
        rows.sort((a, b) => {
          const x = a[key] as number | string, y = b[key] as number | string;
          return (x < y ? -1 : x > y ? 1 : 0) * (direction === "desc" ? -1 : 1);
        });
      }
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 1000);
      rows = rows.slice(offset, offset + limit);
      const selected = url.searchParams.get("select")?.split(",");
      const field = (key: string): [string, string] => (key.includes(":") ? key.split(":") as [string, string] : [key, key]);
      return Response.json(selected ? rows.map((r) => Object.fromEntries(selected.map((key) => [field(key)[0], value(r, field(key)[1])]))) : rows);
    } },
  });
  return { requests, read: () => teamDigestStore(db).read(readFrom(period), period.to) };
}

it("does not email public names or messages that use campaign tag characters", async () => {
  const privateValues = ["emma-watson", "my-child-emma-needs-help"];
  const fixture = reader({ ad_visits: privateValues.map((campaign, i) => ({
    id: i + 1,
    ...adVisitRow({ visitId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, utm_source: "meta", utm_campaign: campaign }),
    visited_at: at,
  })) });
  const email = teamDigestEmail(buildTeamDigest(await fixture.read(), period), "https://unicalearning.com");
  for (const value of privateValues) {
    expect.soft(email.text).not.toContain(value);
    expect.soft(email.html).not.toContain(value);
  }
});

it("does not select unrelated public text for the email", async () => {
  const fixture = reader({});
  await fixture.read();
  const selected = fixture.requests.map((u) => u.searchParams.get("select") ?? "").join(",");
  expect(selected).not.toMatch(/utm_source|utm_content|utm_medium|referrer|source_section|error|text_body|first_name|to_address/);
});

it("does not report superseded Book 1 rows when drafts hold many approvals", async () => {
  const drafts = Array.from({ length: 200 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const approvals: Row[] = [];
  for (let revision = 1; revision <= 51; revision++) {
    for (const draft of drafts) approvals.push({ id: approvals.length + 1, workbook_id: draft, action: "workbook-approved", detail: { revision } });
  }
  const fixture = reader({
    workbook_book1_baseline_pending: drafts.map((draft) => ({ draft_id: draft, revision: 50, child_id: child, parent_id: parent, reason: "planning-capture-missing", created_at: at })),
    workbook_audit: approvals,
  });
  const rows = await fixture.read();
  // Each draft's latest approval is revision 51. SQL therefore returns no pending revision 50.
  expect(rows.capped).not.toContain("Book 1 approvals");
  expect(rows.book1Pending).toHaveLength(0);
});

// UNI-324 R7: the Clear queue has no window. Every finished, claimed Clear test not told yet, oldest first, with its gap
// topics; `at` is `completed_at`. A test told by an earlier digest, or finished long ago and never told, is decided by
// team_notified_at alone.
it("reads every Clear v2 test not told yet, whatever its day, oldest first, with its gap topics", async () => {
  const t = (ms: number) => new Date(ms).toISOString();
  const inside = t(period.from + 3_600_000), longAgo = t(period.from - 40 * 86_400_000), after = t(period.to + 60_000);
  const gaps = [{ levelId: "l4", topicId: "4-7", source: "hole" }, { levelId: "l3", topicId: "3-2", source: "builds-on", explains: { levelId: "l5", topicId: "5-1" } }, { topicId: 7 }];
  const attempt = (id: string, over: Row) => ({ id, status: "completed", parent_id: parent, child_id: child, completed_at: inside, claimed_at: inside, team_notified_at: null, result: { status: "clear", gapTopics: gaps }, ...over });
  const fixture = reader({ assessment_v2_attempts: [
    attempt("a-inside", {}),
    attempt("b-long-ago-never-told", { completed_at: longAgo, claimed_at: longAgo }),
    attempt("c-claimed-after-the-period", { claimed_at: after }),
    attempt("d-told", { team_notified_at: inside }),
    attempt("e-placed", { result: { status: "placed", gapTopics: [] } }),
    attempt("f-unclaimed", { parent_id: null, child_id: null, claimed_at: null }),
    attempt("g-in-progress", { status: "in_progress" }),
    attempt("h-no-child", { child_id: null }),
  ] });
  const rows = await fixture.read();
  expect(rows.clearTests.map((c) => [c.attemptId, c.at])).toEqual([["b-long-ago-never-told", longAgo], ["a-inside", inside], ["c-claimed-after-the-period", inside]]);
  expect(rows.clearTests[1]).toMatchObject({ childId: child, parentId: parent, gaps: [{ topicId: "4-7", explains: null }, { topicId: "3-2", explains: "5-1" }] });
  const query = fixture.requests.find((u) => u.pathname.endsWith("/assessment_v2_attempts"))!.searchParams;
  // The partial index's predicate, and its order.
  expect(Object.fromEntries([...query].filter(([k]) => ["status", "team_notified_at", "parent_id", "child_id", "result->>status", "order"].includes(k)))).toEqual({
    status: "eq.completed", team_notified_at: "is.null", parent_id: "not.is.null", child_id: "not.is.null", "result->>status": "eq.clear", order: "completed_at.asc,id.asc",
  });
});

it("reads at most CLEAR_QUEUE_MAX Clear tests, and names a longer queue in the read limits", async () => {
  const t = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
  const fixture = reader({ assessment_v2_attempts: Array.from({ length: CLEAR_QUEUE_MAX + 5 }, (_, n) => ({
    id: `a-${String(n).padStart(5, "0")}`, status: "completed", parent_id: parent, child_id: child, completed_at: t(n), team_notified_at: null, result: { status: "clear", gapTopics: [] },
  })) });
  const rows = await fixture.read();
  expect(rows.clearTests).toHaveLength(CLEAR_QUEUE_MAX);
  expect(rows.clearTests[0].attemptId).toBe("a-00000");
  expect(rows.capped).toContain("Clear tests");
});

it("marks exactly the given Clear tests told, in chunks, only while not told, and never throws", async () => {
  const writes: { method: string; url: URL; body: Row }[] = [];
  let fail = false;
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      writes.push({ method: init?.method ?? "GET", url: new URL(String(input)), body: JSON.parse(String(init?.body ?? "{}")) });
      if (fail) throw new Error("network down");
      return new Response(null, { status: 204 });
    } },
  });
  const ids = Array.from({ length: 450 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  await teamDigestStore(db).markClearTold(ids);
  expect(writes.map((w) => w.method)).toEqual(["PATCH", "PATCH", "PATCH"]);
  const marked = writes.flatMap((w) => w.url.searchParams.get("id")!.slice(4, -1).split(","));
  expect(marked).toEqual(ids);
  for (const w of writes) {
    expect(w.url.pathname).toBe("/rest/v1/assessment_v2_attempts");
    expect(w.url.searchParams.get("team_notified_at")).toBe("is.null");
    expect(Object.keys(w.body)).toEqual(["team_notified_at"]);
  }
  fail = true;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(teamDigestStore(db).markClearTold(ids.slice(0, 3))).resolves.toBeUndefined();
  expect(error).toHaveBeenCalledWith(expect.stringContaining("not marked told"), 3, expect.stringContaining("network down"));
  error.mockRestore();
});
