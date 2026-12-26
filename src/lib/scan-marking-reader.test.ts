import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import type { ShownPage } from "@/lib/scan-marking";

vi.mock("server-only", () => ({}));
import { mark, scanMarkingReader } from "./scan-marking-reader";

const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const uuid = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const page = (book: number, n: number, print = "current"): ShownPage => ({ workbookId: uuid(1, book), pageId: uuid(2, book * 1000 + n), printedRevision: print.padEnd(28, "0") });
function row(id: number, at: ShownPage, item: number, over: { parent_id?: string; child_id?: string } = {}) {
  const identity = { ...at, itemId: `q${item}` }, no = { eligible: false, reason: "no-teaching-context" };
  return { id: uuid(9, id), parent_id: PARENT, child_id: CHILD, workbook_id: at.workbookId, printed_revision: at.printedRevision, page_id: at.pageId,
    evidence_at: "2026-11-05T00:00:00+00:00", model: null, prompt: null, original_event: null, event_id: null,
    expected: { identity, number: item, method: "code", scoredRegions: ["a"], mastery: no, teaching: null },
    observation: { version: 1, identity, evidence: null, readAnswerText: "7", regions: [], certainty: "certain", state: "parent-checked", method: "parent",
      result: "right", teaching: null, mastery: no, help: "none", actor: "parent", resultVersion: 1 }, ...over };
}
type Row = ReturnType<typeof row>;
function database(rows: Row[], { cap = 1000, checks: answers = [5], fail }: { cap?: number; checks?: unknown[]; fail?: (read: number) => Response | "drop" | null } = {}) {
  const reads: URL[] = [], checks: unknown[] = [];
  const wanted = (url: URL, field: string) => {
    const value = url.searchParams.get(field) ?? "";
    return value.startsWith("in.(") ? value.slice(4, -1).split(",") : value.startsWith("eq.") ? [value.slice(3)] : [];
  };
  const client = createClient<Database>("https://marks.example.test", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/rpc/scan_marking_command")) {
      expect(JSON.parse(String(init?.body))).toMatchObject({ p_action: "revision", p_parent: PARENT, p_data: { child: CHILD } });
      const answer = answers[Math.min(checks.length, answers.length - 1)];
      checks.push(answer);
      return answer === "refused" ? Response.json({ message: "family_unavailable" }, { status: 500 }) : Response.json(answer);
    }
    expect(url.pathname).toBe("/rest/v1/scan_marking_items");
    expect(url.searchParams.get("order")).toBe("id.asc");
    reads.push(url);
    const broken = fail?.(reads.length);
    if (broken === "drop") throw new TypeError("fetch failed");
    if (broken) return broken;
    const after = url.searchParams.get("id")?.slice(3) ?? "";
    const left = rows.filter((r) => (["parent_id", "child_id", "workbook_id", "printed_revision", "page_id"] as const).every((f) => wanted(url, f).includes(String(r[f]))) && r.id > after)
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const sent = left.slice(0, Math.min(cap, Number(url.searchParams.get("limit"))));
    return Response.json(sent, { status: sent.length < left.length ? 206 : 200, headers: { "content-range": `${sent.length ? `0-${sent.length - 1}` : "*"}/${left.length}` } });
  } } });
  return { reads, checks, effective: (pages: ShownPage[]) => scanMarkingReader(client).effective(PARENT, CHILD, pages) };
}

describe("reading the marks of the shown pages only", () => {
  it("rejects mismatched and malformed item identifiers even when both copies serialize alike", () => {
    const item = row(1, page(1, 1), 1);
    const expected = (itemId: unknown) => ({ ...item.expected, identity: { ...item.expected.identity, itemId } });
    expect(() => mark({ ...item, expected: expected("q2") })).toThrow("marking_identity");
    const malformed = expected({ value: "q1" });
    expect(() => mark({ ...item, expected: malformed, observation: { ...item.observation, identity: malformed.identity } })).toThrow("marking_identity");
  });

  it("reads marks once, rechecks access and leaves out other books, prints, families and children", async () => {
    const shown = page(1, 1);
    const db = database([row(1, shown, 1), row(2, shown, 2), row(3, page(1, 2), 1), row(4, page(2, 1), 1), row(5, page(1, 1, "older"), 1),
      row(6, shown, 3, { parent_id: OTHER }), row(7, shown, 4, { child_id: OTHER })]);
    expect((await db.effective([shown])).map((m) => m.expected.identity.itemId)).toEqual(["q1", "q2"]);
    expect(db.reads).toHaveLength(1);
    expect(db.checks).toHaveLength(2);
  });

  it.each([1000, 73])("reads all 1,100 marks of 50 shown pages when the server sends at most %i rows", async (cap) => {
    const pages = Array.from({ length: 50 }, (_, i) => page(1, i));
    const rows = pages.flatMap((p, i) => Array.from({ length: 22 }, (_, q) => row(i * 22 + q, p, q)));
    const db = database(rows, { cap });
    const marks = await db.effective(pages);
    expect(marks.map((m) => `${m.expected.identity.pageId}:${m.expected.identity.itemId}`)).toEqual(rows.map((r) => `${r.page_id}:${r.expected.identity.itemId}`));
    expect(db.reads).toHaveLength(Math.ceil(1100 / cap));
  });

  it("keeps every address short for 100 photos of 100 books, and returns each mark once", async () => {
    const pages = Array.from({ length: 100 }, (_, i) => page(i, i, `print${i}`));
    const db = database(pages.map((p, i) => row(i, p, 1)));
    const marks = await db.effective([...pages, pages[0]]);
    expect(marks).toHaveLength(100);
    expect(new Set(marks.map((m) => m.expected.identity.pageId)).size).toBe(100);
    expect(Math.max(...db.reads.map((u) => u.href.length))).toBeLessThan(8000);
  });

  it.each([null, "refused"])("refuses when the family or child check answers %s, whatever rows are stored", async (answer) => {
    const db = database([row(1, page(1, 1), 1)], { checks: [answer] });
    await expect(db.effective([page(1, 1)])).rejects.toThrow("marking_");
  });

  it.each([[1, null], [1, "refused"], [70, null], [70, "refused"]] as const)("withholds marks for %i pages when the final access check returns %s", async (length, answer) => {
    const pages = Array.from({ length }, (_, i) => page(1, i));
    const db = database(pages.map((p, i) => row(i, p, 1)), { checks: [5, answer] });
    await expect(db.effective(pages)).rejects.toThrow("marking_");
    expect(db.checks).toHaveLength(2);
  });

  it.each([
    ["a dropped connection", () => "drop" as const],
    ["a busy server", () => new Response("busy", { status: 503 })],
    ["an empty answer that says more rows remain", () => Response.json([], { headers: { "content-range": "*/9" } })],
    ["an answer with no row count", () => Response.json([])],
  ])("gives no partial marks after %s midway, and does not wait to retry", async (_name, fault) => {
    const shown = page(1, 1);
    const db = database(Array.from({ length: 30 }, (_, i) => row(i, shown, i)), { cap: 10, fail: (read) => (read === 2 ? fault() : null) });
    await expect(db.effective([shown])).rejects.toThrow("marking_store");
    expect(db.reads).toHaveLength(2);
  });
});
