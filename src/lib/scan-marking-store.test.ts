import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import type { MarkingFailure } from "@/lib/scan-marking";
import { scanMarkingStore } from "./scan-marking-store";

vi.mock("server-only", () => ({}));

// #868: the store's settle and defer read the answers of `scan_marking_command`. The fake answers what the test sets.
const answers: unknown[] = [], calls: { action: string; data: Record<string, unknown> }[] = [];
const db = createClient<Database>("https://marking-store.example.test", "synthetic-service-key", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/rpc/scan_marking_command")) throw Error(`Unexpected request: ${url.pathname}`);
    const body = JSON.parse(String(init?.body));
    calls.push({ action: body.p_action, data: body.p_data });
    return Response.json(answers.shift() ?? null);
  } },
});
const ref = { parent: "11111111-1111-4111-8111-111111111111", photo: "44444444-4444-4444-8444-444444444444" };
const rateLimit: MarkingFailure = { kind: "rate-limit", retryAfterMs: 1_000, evidence: { status: 429, body: '{"error":{"code":429,"message":"Rate limit exceeded"}}' } };
afterEach(() => { answers.length = 0; calls.length = 0; vi.restoreAllMocks(); });

it("settle is true only when the database answered that it recorded the dispatch as a clean 429", async () => {
  const store = scanMarkingStore(db);
  answers.push("clean");
  expect(await store.settle("d1", null, rateLimit)).toBe(true);
  expect(calls[0].data).toMatchObject({ cost: null, failure: "rate-limit", status: 429, body: rateLimit.evidence.body });
  // The database kept the full hold (it did not accept the body): the dispatch counts.
  answers.push(true);
  expect(await store.settle("d2", null, rateLimit)).toBe(false);
  // A cost is never sent as clean, and an unknown failure sends nothing but the cost.
  answers.push(true, true);
  expect(await store.settle("d3", 2_000, rateLimit)).toBe(false);
  expect(await store.settle("d4", null, null)).toBe(false);
  expect(calls[2].data).toEqual({ cost: 2_000 }); expect(calls[3].data).toEqual({ cost: null });
  answers.push(false);
  await expect(store.settle("d5", null, rateLimit)).rejects.toThrow("marking_cost_reconciliation");
});

it("defer passes on the database's answer and throws (and logs) on any other answer, so the run pauses the job", async () => {
  const store = scanMarkingStore(db), log = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const answer of ["pending", "attempts", "terminal"] as const) { answers.push(answer); expect(await store.defer(ref, "token")).toBe(answer); }
  for (const answer of [null, "finished", true, { status: "pending" }]) {
    answers.push(answer);
    await expect(store.defer(ref, "token")).rejects.toThrow("marking_defer");
  }
  expect(log).toHaveBeenCalledTimes(4);
  // Counts only: no family, photo or token in the log.
  expect(JSON.stringify(log.mock.calls)).not.toContain(ref.photo);
});

it("scores the exact published v2 item instead of a conflicting compatibility answer", async () => {
  const { deps, memory, request, rowsOf, CHILD } = await import("./workbook-v2-publish/publish.fixtures");
  const { publishV2Book } = await import("./workbook-v2-publish/job");
  const { readMarkingOutput } = await import("./scan-marking");
  const { store, files } = memory();
  await publishV2Book(deps(store, files), request());
  const { payload } = store.tables.books[0];
  const { workbook_pages, workbook_questions } = rowsOf(payload, ref.parent);
  const page = workbook_pages[0];
  const question = workbook_questions[0];
  const answer = payload.itemAnswers[0];
  const copied = payload.questions[0].package;
  question.package = { ...copied, item: { ...copied.item, regions: [{ id: "answer", kind: "box", label: null, answer: { type: "number", value: 9999 } }] } };
  const authority = {
    parent_id: ref.parent, child_id: CHILD, workbook_id: page.workbook_id, page_id: page.id, page_number: page.page_number,
    printed_revision: payload.workbook.printedRevision, item_id: answer.itemId, question_number: answer.questionNumber,
    answer_kind: answer.answerKind, answer_value: answer.answerValue, accepted_forms: answer.acceptedForms,
    parts: answer.parts, unit: answer.unit, sheet_id: answer.sheetId, attempt: answer.attempt, snapshot_id: answer.snapshotId,
  };
  const frame = {
    generator: "v2", photo: { workbook_id: page.workbook_id, page_id: page.id, child_id: CHILD, printed_revision: payload.workbook.printedRevision },
    page: { ...page, printed_revision: payload.workbook.printedRevision },
    calibration: { state: "ready", lease_token: "lease", result: { sheetCheck: 1, review: "test", parts: ["straight"] } },
    questions: [question],
  };
  let records = [authority];
  const checks = new Set<string>();
  const api = createClient<Database>("https://marking-v2.example.test", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rpc/scan_marking_command")) return Response.json(frame);
      if (!url.pathname.endsWith("/workbook_item_answers")) throw new Error(url.pathname);
      for (const key of ["workbook_id", "page_id", "parent_id", "child_id", "printed_revision", "page_number"] as const) {
        expect(url.searchParams.get(key)).toBe(`eq.${authority[key]}`);
        checks.add(key);
      }
      return Response.json(records, { headers: { "Content-Range": `0-0/${records.length}` } });
    } },
  });
  const reader = scanMarkingStore(api);
  async function read(text: string) {
    const current = await reader.frame(ref);
    if (!current) return [];
    current.review = undefined;
    return readMarkingOutput(current, { readings: [{ item: "i1", region: "r1", state: "written", issue: null, text }] });
  }
  expect((await read(answer.answerValue))[0]).toMatchObject({ result: "right", teaching: { version: 2, sheetId: answer.sheetId, attempt: answer.attempt } });
  expect((await read("9999"))[0]).toMatchObject({ result: "wrong" });
  expect(checks.size).toBe(6);
  for (const invalid of [[], [authority, authority], [{ ...authority, page_id: "other" }], [{ ...authority, printed_revision: "stale" }], [{ ...authority, item_id: "foreign" }]]) {
    records = invalid;
    expect((await read("9999")).some(o => o.result !== null)).toBe(false);
  }
});

it("binds a v2 item only when each part has one printed area of its name, in the reading order of the parts", async () => {
  const { v2MarkingQuestions } = await import("./scan-marking-v2");
  const key = { parent: ref.parent, child: "22222222-2222-4222-8222-222222222222", workbook: "33333333-3333-4333-8333-333333333333", page: "page-3", revision: "rev", number: 3 };
  const parts = [{ name: "quotient", kind: "whole-number" as const, value: "9" }, { name: "remainder", kind: "whole-number" as const, value: "1" }];
  const row = { parent_id: key.parent, child_id: key.child, workbook_id: key.workbook, page_id: key.page, printed_revision: key.revision, page_number: key.number,
    question_number: 1, item_id: "sheet/1/front/1", sheet_id: "sheet", attempt: 1, snapshot_id: "snapshot", parts, answer_kind: "whole-number",
    answer_value: "9 R1", accepted_forms: ["9 R1"], unit: null };
  const api = createClient<Database>("https://marking-v2-parts.example.test", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async () => Response.json([row], { headers: { "Content-Range": "0-0/1" } }) },
  });
  const left = { x: 10, y: 30, width: 30, height: 30 }, right = { x: 60, y: 30, width: 30, height: 30 }, below = { x: 10, y: 80, width: 30, height: 30 };
  const bind = (regions: { id: string; box: typeof left }[]) => v2MarkingQuestions(api, key, [{ number: 1, package: null, teaching: null, printedItemId: "v2:sheet/1/front/1",
    regions: regions.map(r => ({ ...r, kind: "box" as const })) }]);
  expect(await bind([{ id: "quotient", box: left }, { id: "remainder", box: right }])).toMatchObject([{ v2: { parts } }]);
  // A remainder on the next line still comes after its quotient.
  expect(await bind([{ id: "quotient", box: left }, { id: "remainder", box: below }])).not.toBeNull();
  for (const regions of [
    [{ id: "quotient", box: right }, { id: "remainder", box: left }],
    [{ id: "remainder", box: left }, { id: "quotient", box: right }].map(r => ({ ...r, box: r.id === "quotient" ? below : left })),
    [{ id: "quotient", box: left }, { id: "answer", box: right }],
    [{ id: "quotient", box: left }, { id: "quotient", box: right }],
    [{ id: "quotient", box: left }],
    [{ id: "quotient", box: left }, { id: "remainder", box: left }],
  ]) expect([regions, await bind(regions)]).toEqual([regions, null]);
});
