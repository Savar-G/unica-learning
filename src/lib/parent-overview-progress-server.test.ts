import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { firstObservation, type ExpectedItem } from "@/lib/scan-observation";
import { parentViewReader } from "@/lib/parent-view-server";

vi.mock("server-only", () => ({}));

const parent = "parent", child = "child", book = "book", page = "page", revision = "print";
const expected: ExpectedItem = {
  identity: { workbookId: book, printedRevision: revision, pageId: page, itemId: "item" },
  number: 1, method: "parent", scoredRegions: [], mastery: { eligible: true, reason: null },
  teaching: { curriculum: { key: "bc", version: "1" }, part: "practice", slot: "1", practiceType: "now-you", itemStep: { unit: "U1", skill: "add", step: 1 } },
};
const event = { occurredAt: "2026-10-04T18:00:00Z", key: `marking:${createHash("sha256").update(`${book}:${revision}:${page}:item`).digest("hex")}`, parentId: parent, childId: child, source: "marking", question: { source: "workbook", workbookId: book, page: 1, question: 1 }, skill: { standard: "2.4", skills: [] } };
const mark = (result: "right" | "wrong" | "blank") => ({ id: "row", expected, observation: { ...firstObservation(expected, "photo"), state: "parent-checked", method: "parent", actor: "admin", result, resultVersion: 2 }, original_event: event, event_id: "event", evidence_at: "2026-11-01T00:00:00Z", model: null, prompt: null });

function reader(items: ReturnType<typeof mark>[], questionId = "item", secondTries: { result: string }[] = [], marking: { revision: number; status: { revision: number; profile_revision: number } | null } = { revision: 1, status: { revision: 1, profile_revision: 1 } }, revisions: number[] = [], pages: { id: string; day_label: string | null }[] = [{ id: page, day_label: "Day 3" }], standardOf: (workbook: string) => string | Promise<string> = () => "2.4") {
  const requests: string[] = [];
  const selects: string[] = [];
  const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), table = url.pathname.replace("/rest/v1/", "");
    requests.push(table);
    if (url.searchParams.has("select")) selects.push(`${table}?${url.searchParams.get("select")}`);
    if (table === "rpc/scan_marking_command") {
      const body = JSON.parse(String(init?.body));
      return Response.json(body.p_action === "revision" ? revisions.shift() ?? marking.revision : body.p_data.after ? [] : items);
    }
    if (table === "children") return Response.json([{ id: child }]);
    if (table === "workbooks") return Response.json([book, "book-2"].map((id) => ({ id, printed_revision: revision })));
    if (table === "child_profiles") return Response.json([{ build_token: "token", assessment_id: "test-1" }]);
    if (table === "scan_marking_revisions") return Response.json(marking.status ? [marking.status] : []);
    if (table === "workbook_questions") return Response.json([{ page_id: page, question_number: 1, qid: questionId, standard: await standardOf(url.searchParams.get("workbook_id")!.slice(3)) }], { headers: { "Content-Range": "0-0/1" } });
    if (table === "workbook_pages") return pageRows(pages.map((p) => ({ ...p, workbook_id: book })));
    if (table === "skill_state_history") return Response.json([]);
    if (table === "workbook_second_tries") return Response.json(secondTries);
    throw new Error(`Unexpected ${table}`);
  } } });
  return { value: parentViewReader(db, parent, db, {}), requests, selects, db };
}

describe("stored overview marks", () => {
  it("reads again when the marking revision moves between the reads, and gives up after three tries", async () => {
    const moved = reader([mark("right")], "item", [], undefined, [1, 2]);
    expect((await moved.value.overviewProgress(child))?.marks).toEqual([{ area: "number", level: 2, correct: true }]);
    expect(moved.requests.filter((t) => t === "rpc/scan_marking_command" ).length).toBeGreaterThan(3);
    await expect(reader([], "item", [], undefined, [1, 2, 3, 4, 5, 6]).value.overviewProgress(child)).rejects.toThrow("overview progress changed");
  });
  it("dates each mark by its original event, so a correction or a re-saved result stays in its month", async () => {
    const changed = { ...mark("right"), evidence_at: "2026-11-02T18:00:00Z" };
    expect((await reader([changed]).value.overviewProgress(child))?.skillMarks).toEqual([{ standard: "2.4", right: true, review: false, at: "2026-10-04T18:00:00Z" }]);
  });
  it("gives the Needs help rule a blank flag and leaves the skill state rule's marks as they were (#1025)", async () => {
    const got = await reader([mark("blank")]).value.overviewProgress(child);
    expect(got?.skillMarks).toEqual([{ standard: "2.4", right: false, review: false, at: "2026-10-04T18:00:00Z" }]);
    expect(got?.helpMarks).toEqual([{ standard: "2.4", right: false, review: false, at: "2026-10-04T18:00:00Z", blank: true, day: `${book}:3` }]);
    expect((await reader([mark("wrong")]).value.overviewProgress(child))?.helpMarks[0]).toMatchObject({ right: false, blank: false });
    expect((await reader([mark("right")]).value.overviewProgress(child))?.helpMarks[0]).toMatchObject({ right: true, blank: false });
  });
  it("names each mark's workbook day from its page's Day label, and none for a page with no day (#990)", async () => {
    expect((await reader([mark("wrong")]).value.overviewProgress(child))?.helpMarks[0].day).toBe(`${book}:3`);
    const cover = await reader([mark("wrong")], "item", [], undefined, [], [{ id: page, day_label: null }]).value.overviewProgress(child);
    expect(cover?.helpMarks[0].day).toBeNull();
    expect(cover?.skillMarks[0]).not.toHaveProperty("day");
  });
  it("keeps the database's own time format of the original event", async () => {
    const team = { ...mark("right"), original_event: { ...event, occurredAt: "2026-11-01T06:59:59.999999+00:00" } };
    expect((await reader([team]).value.overviewProgress(child))?.skillMarks[0].at).toBe("2026-11-01T06:59:59.999999+00:00");
  });
  it("reads no workbook question with no marked item, and only two package fields with one", async () => {
    const none = reader([]);
    expect((await none.value.overviewProgress(child))?.marks).toEqual([]);
    expect(none.requests).not.toContain("workbook_questions");
    expect(none.requests).not.toContain("workbook_pages");
    const one = reader([mark("right")]);
    expect((await one.value.overviewProgress(child))?.skillMarks).toEqual([{ standard: "2.4", right: true, review: false, at: expect.any(String) }]);
    expect([...new Set(one.selects.filter((q) => q.startsWith("workbook_questions?")))]).toEqual(["workbook_questions?page_id,question_number,qid:package->>id,standard:package->skill->>standard"]);
  });
  it("reads every marked book's questions together, and gives each mark its own book's skill", async () => {
    const other = mark("wrong"), identity = { ...expected.identity, workbookId: "book-2" };
    Object.assign(other, { id: "row-2", expected: { ...expected, identity }, observation: { ...other.observation, identity }, original_event: { ...event, key: `marking:${createHash("sha256").update(`book-2:${revision}:${page}:item`).digest("hex")}`, question: { ...event.question, workbookId: "book-2" }, skill: { standard: "3.1", skills: [] } } });
    const asked: string[] = [];
    let release = () => {};
    const bothAsked = new Promise<void>((resolve) => { release = resolve; });
    const r = reader([mark("right"), other], "item", [], undefined, [], undefined, async (workbook) => {
      if (asked.push(workbook) === 2) release();
      await bothAsked;
      return workbook === book ? "2.4" : "3.1";
    });
    expect((await r.value.overviewProgress(child))?.marks).toEqual([{ area: "number", level: 2, correct: true }, { area: "number", level: 3, correct: false }]);
    expect(asked).toEqual([book, "book-2"]);
  });
  it("uses the effective correction for the original and leaves second tries outside the score", async () => {
    const r = reader([mark("wrong")], "item", [{ result: "right" }]);
    expect((await r.value.overviewProgress(child))?.marks).toEqual([{ area: "number", level: 2, correct: false }]);
    const corrected = reader([mark("right")]);
    expect((await corrected.value.overviewProgress(child))?.marks).toEqual([{ area: "number", level: 2, correct: true }]);
    expect(corrected.requests).not.toContain("workbook_second_tries");
  });
  it("requires the stored question identity and the current printed revision", async () => {
    expect((await reader([mark("right")], "another-item").value.overviewProgress(child))?.marks).toEqual([]);
    const stale = mark("right");
    stale.expected = { ...expected, identity: { ...expected.identity, printedRevision: "old" } };
    stale.observation = { ...stale.observation, identity: stale.expected.identity };
    expect((await reader([stale]).value.overviewProgress(child))?.marks).toEqual([]);
    const foreign = mark("right");
    foreign.original_event = { ...event, childId: "another-child" };
    await expect(reader([foreign]).value.overviewProgress(child)).rejects.toThrow("overview mark source mismatch");
  });
  it("refuses duplicate effective originals instead of counting twice", async () => {
    await expect(reader([mark("right"), { ...mark("wrong"), id: "second" }]).value.overviewProgress(child)).rejects.toThrow("duplicate original result");
  });
});

type Page = { id: string; workbook_id: string; day_label: string | null };
const pageRows = (pages: Page[], count = pages.length) => Response.json(pages, { headers: { "Content-Range": `*/${count}` } });
const dayPage = (i: number, workbook = `book-${i}`): Page => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, workbook_id: workbook, day_label: "Day 4",
});

async function days(pages: Page[], respond: (query: URLSearchParams) => Response) {
  const admin = reader(pages.map(({ id: pageId, workbook_id: workbookId }, i) => {
    const item = mark("wrong");
    const identity = { ...expected.identity, workbookId, pageId, itemId: `item-${i}`, printedRevision: "old" };
    return { ...item, id: `row-${i}`, expected: { ...expected, identity }, observation: { ...item.observation, identity } };
  }));
  const requests: URL[] = [];
  const session = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/children")) return Response.json([{ id: child }]);
    if (url.pathname.endsWith("/workbooks")) return Response.json([{ id: book, printed_revision: revision }]);
    requests.push(url);
    return respond(url.searchParams);
  } } });
  const result = await parentViewReader(session, parent, admin.db, {}).overviewProgress(child);
  expect(result?.marks).toEqual([]);
  expect(admin.requests).not.toContain("workbook_pages");
  for (const url of requests) {
    expect(url.pathname).toBe("/rest/v1/workbook_pages");
    expect(url.searchParams.get("parent_id")).toBe(`eq.${parent}`);
  }
  return { requests, days: result?.helpMarks.map((m) => m.day) };
}

describe("overview day labels", () => {
  it("reads distinct marked pages together for help even when originals are excluded, matching both IDs", async () => {
    const a = dayPage(1, book), b = dayPage(2), c = dayPage(3);
    const result = await days([a, a, b, c], () => pageRows([a, { ...b, workbook_id: book }]));
    expect(result.days).toEqual([`${book}:4`, `${book}:4`, null, null]);
    expect(result.requests.map((u) => u.searchParams.get("id"))).toEqual([`in.(${a.id},${b.id},${c.id})`]);
  });

  it("bounds page filters across many sparse books and keeps a dense book to one read", async () => {
    const sparse = Array.from({ length: 65 }, (_, i) => dayPage(i));
    const dense = Array.from({ length: 80 }, (_, i) => dayPage(i + 100, book));
    const all = [...sparse, ...dense];
    const result = await days(all, (q) => pageRows(q.get("workbook_id") === `eq.${book}` ? dense : sparse.filter((p) => q.get("id")?.includes(p.id))));
    expect(result.days).toEqual(all.map((p) => `${p.workbook_id}:4`));
    expect(result.requests).toHaveLength(3);
    expect(result.requests.every((u) => u.href.length < 3000)).toBe(true);
  });

  it("follows a low row cap without losing later books", async () => {
    const pages = [dayPage(1), dayPage(2), dayPage(3)];
    const result = await days(pages, (q) => {
      const offset = Number(q.get("offset"));
      return pageRows(pages.slice(offset, offset + 1), pages.length);
    });
    expect(result.days).toEqual(pages.map((p) => `${p.workbook_id}:4`));
    expect(result.requests.map((u) => u.searchParams.get("offset"))).toEqual(["0", "1", "2"]);
  });

  it.each(["transient", "persistent"])("keeps one book's normal retry budget after a %s disconnect", async (fault) => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const a = dayPage(1);
      let attempts = 0;
      const pending = days([a], () => {
        if (++attempts === 1 || fault === "persistent") throw new TypeError("disconnected");
        return pageRows([a]);
      });
      await vi.advanceTimersByTimeAsync(15_000);
      const result = await pending;
      expect(result.days).toEqual([fault === "persistent" ? null : `${a.workbook_id}:4`]);
      expect(result.requests).toHaveLength(fault === "persistent" ? 4 : 2);
      expect(result.requests[0].searchParams.get("id")).toBe(`in.(${a.id})`);
    } finally { log.mockRestore(); vi.useRealTimers(); }
  });

  it.each(["disconnect", "truncation"])("isolates book failures after a combined %s", async (fault) => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const a = dayPage(1), b = dayPage(2);
      const pending = days([a, b], (q) => {
        if (q.get("workbook_id") === `eq.${a.workbook_id}`) return pageRows([a]);
        if (q.has("id") && fault === "truncation") return pageRows([], 2);
        throw new TypeError("disconnected");
      });
      await vi.advanceTimersByTimeAsync(15_000);
      const result = await pending;
      expect(result.days).toEqual([`${a.workbook_id}:4`, null]);
      expect(result.requests.filter((u) => u.searchParams.has("id"))).toHaveLength(1);
      expect(result.requests).toHaveLength(6);
      expect(log).toHaveBeenCalledWith("[parent-view] page day labels read failed");
    } finally { log.mockRestore(); vi.useRealTimers(); }
  });
});
