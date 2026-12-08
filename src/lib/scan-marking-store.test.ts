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

it("sends the literal time log and elapsed minutes without resolved clock times", async () => {
  const store = scanMarkingStore(db);
  for (const timeLog of [
    { state: "read", start: "11:50", finish: "12:10", minutes: 20, startMinutes: 710, endMinutes: 730 },
    { state: "unclear", start: "9:5", finish: "9:23", minutes: null, startMinutes: null, endMinutes: null },
  ] as const) {
    answers.push(true);
    expect(await store.extract(ref, "token", [], "model", null, timeLog)).toBe(true);
    const { state, start, finish, minutes } = timeLog;
    expect(calls.at(-1)).toMatchObject({ action: "extract" });
    expect(calls.at(-1)?.data.timeLog).toEqual({ state, start, finish, minutes });
  }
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

it("keeps the note of a v2 fraction answer that is right in another form", async () => {
  const { readV2Region } = await import("./scan-marking-v2");
  const region = { kind: "v2-answer" as const, id: "answer", box: { x: 0, y: 0, width: 1, height: 1 }, printedReach: { x: 0, y: 0, width: 1, height: 1 },
    part: { name: "answer", kind: "fraction" as const, value: "3/4" } };
  const read = (text: string) => readV2Region(region, { issue: null, state: "written" }, text, null);
  expect(read("6/8")).toMatchObject({ value: "6/8", result: "right", note: "reduce", certainty: "certain" });
  expect(read("3/4")).toEqual(expect.not.objectContaining({ note: expect.anything() }));
  expect(read("3/4").result).toBe("right");
  expect(read("1/4")).toMatchObject({ result: "wrong" });
});

it("binds v2 answers by geometry: each area inside its own question, parts in their canonical order and in reading order", async () => {
  const { v2MarkingQuestions } = await import("./scan-marking-v2");
  type Part = import("./workbook-v2/contract").AnswerPart;
  type Box = { x: number; y: number; width: number; height: number };
  const key = { parent: ref.parent, child: "22222222-2222-4222-8222-222222222222", workbook: "33333333-3333-4333-8333-333333333333", page: "page-3", revision: "rev", number: 3 };
  const rowOf = (number: number, parts: Part[]) => ({ parent_id: key.parent, child_id: key.child, workbook_id: key.workbook, page_id: key.page,
    printed_revision: key.revision, page_number: key.number, question_number: number, item_id: `sheet/1/front/${number}`, sheet_id: "sheet", attempt: 1,
    snapshot_id: "snapshot", parts, answer_kind: parts[0].name === "discriminant" ? "solution-kind" : parts[0].kind, answer_value: parts.length === 1 ? parts[0].value : "x", accepted_forms: [], unit: null });
  const division: Part[] = [{ name: "quotient", kind: "whole-number", value: "9" }, { name: "remainder", kind: "whole-number", value: "1" }];
  const single: Part[] = [{ name: "answer", kind: "whole-number", value: "7" }];
  const box = (x: number, y: number): Box => ({ x, y, width: 30, height: 30 });
  const slot = (y: number): Box => ({ x: 0, y, width: 120, height: 60 });
  type Q = { number: number; parts: Part[]; slot: Box; printed: { id: string; box: Box }[]; placed?: { id: string; box: Box }[] };
  async function bind(questions: Q[], answerValues = true) {
    const rows = questions.map(q => rowOf(q.number, q.parts)).map(r => answerValues ? { ...r, answer_value: r.parts.length === 1 ? r.parts[0].value
      : r.parts[0].name === "quotient" ? `${r.parts[0].value} R${r.parts[1].value}` : r.parts.map(p => p.value).join(", ") } : r);
    const api = createClient<Database>("https://marking-v2-parts.example.test", "synthetic-key", {
      auth: { persistSession: false },
      global: { fetch: async () => Response.json(rows, { headers: { "Content-Range": `0-${rows.length - 1}/${rows.length}` } }) },
    });
    const regions = (list: { id: string; box: Box }[]) => list.map(r => ({ ...r, kind: r.id === "solution-kind" ? "choice" as const : "box" as const }));
    return v2MarkingQuestions(api, key, questions.map(q => ({ number: q.number, package: null, teaching: null, printedItemId: `v2:sheet/1/front/${q.number}`,
      regions: regions(q.placed ?? q.printed), printed: { box: q.slot, regions: regions(q.printed) } })));
  }
  const one = (parts: Part[], printed: { id: string; box: Box }[], o: Partial<Q> = {}) => bind([{ number: 1, parts, slot: slot(20), printed, ...o }]);
  const good: Q[] = [
    { number: 1, parts: division, slot: slot(20), printed: [{ id: "quotient", box: box(10, 30) }, { id: "remainder", box: box(60, 30) }] },
    { number: 2, parts: single, slot: slot(100), printed: [{ id: "answer", box: box(10, 110) }] },
  ];
  expect(await bind(good)).toMatchObject([{ v2: { parts: division } }, { v2: { parts: single } }]);
  // A remainder on the next line of its question still comes after its quotient; a small snap inside the question binds.
  expect(await one(division, [{ id: "quotient", box: box(10, 25) }, { id: "remainder", box: { x: 10, y: 57, width: 30, height: 20 } }])).not.toBeNull();
  expect(await bind([{ ...good[0], placed: [{ id: "quotient", box: box(14, 33) }, { id: "remainder", box: box(57, 28) }] }, good[1]])).not.toBeNull();
  const places: Part[] = ["thousands", "hundreds", "tens", "ones"].map((name, n) => ({ name, kind: "digit", value: String(n) }));
  const placeBoxes = (parts: Part[]) => parts.map((p, n) => ({ id: p.name, box: { x: 2 + n * 28, y: 30, width: 24, height: 30 } }));
  expect(await one(places, placeBoxes(places))).not.toBeNull();
  expect(await one(places.slice(2), placeBoxes(places.slice(2)))).not.toBeNull();
  const chain: Part[] = [1, 2, 3].map(n => ({ name: `blank-${n}`, kind: "whole-number", value: String(n * 3) }));
  const chainBoxes = (parts: Part[]) => parts.map((p, n) => ({ id: p.name, box: { x: 2 + n * 38, y: 30, width: 30, height: 30 } }));
  expect(await one(chain, chainBoxes(chain))).not.toBeNull();

  const discriminant: Part[] = [{ name: "discriminant", kind: "signed-number", value: "-8" }, { name: "solution-kind", kind: "solution-kind", value: "two complex solutions" }];
  expect(await one(discriminant, chainBoxes(discriminant))).toMatchObject([{ v2: { parts: discriminant } }]);
  expect(await one([discriminant[0], { ...discriminant[1], value: "one repeated solution" }], chainBoxes(discriminant))).toBeNull();

  const refused: [string, () => ReturnType<typeof bind>][] = [
    ["swapped stored coordinates of two questions", () => bind([{ ...good[0], printed: [{ id: "quotient", box: box(10, 110) }, { id: "remainder", box: box(60, 110) }] },
      { ...good[1], printed: [{ id: "answer", box: box(10, 30) }] }])],
    ["snaps that move two questions' areas into each other", () => bind([{ ...good[0], placed: [{ id: "quotient", box: box(10, 110) }, { id: "remainder", box: box(60, 110) }] },
      { ...good[1], placed: [{ id: "answer", box: box(10, 30) }] }])],
    ["reversed boxes and reversed parts", () => one([division[1], division[0]], [{ id: "quotient", box: box(60, 30) }, { id: "remainder", box: box(10, 30) }])],
    ["snaps that swap the two areas of one question", () => bind([{ ...good[0], placed: [{ id: "quotient", box: box(60, 30) }, { id: "remainder", box: box(10, 30) }] }])],
    ["a snap that moves an area off its own stored area", () => bind([{ ...good[0], placed: [{ id: "quotient", box: box(30, 30) }, { id: "remainder", box: box(60, 30) }] }])],
    ["swapped quotient and remainder boxes", () => one(division, [{ id: "quotient", box: box(60, 30) }, { id: "remainder", box: box(10, 30) }])],
    ["a quotient below its remainder", () => one(division, [{ id: "quotient", box: { x: 10, y: 57, width: 30, height: 20 } }, { id: "remainder", box: box(10, 25) }])],
    ["an area that crosses its question's edge", () => one(division, [{ id: "quotient", box: box(10, 30) }, { id: "remainder", box: box(100, 30) }])],
    ["no question box", () => one(division, good[0].printed, { slot: null as unknown as Box })],
    ["places in the wrong order", () => one([places[3], places[2]], placeBoxes([places[3], places[2]]))],
    ["places that skip one", () => one([places[1], places[3]], placeBoxes([places[1], places[3]]))],
    ["places that do not end with the ones", () => one(places.slice(0, 2), placeBoxes(places.slice(0, 2)))],
    ["blanks in the wrong order", () => one([chain[1], chain[0]], chainBoxes([chain[1], chain[0]]))],
    ["blanks that skip one", () => one([chain[0], chain[2]], chainBoxes([chain[0], chain[2]]))],
    ["blanks whose boxes run right to left", () => one(chain, chainBoxes(chain).reverse().map((r, n) => ({ ...r, id: chain[n].name })))],
    ["a part whose name is not printed", () => one(division, [{ id: "quotient", box: box(10, 30) }, { id: "answer", box: box(60, 30) }])],
    ["two areas of one name", () => one(division, [{ id: "quotient", box: box(10, 30) }, { id: "quotient", box: box(60, 30) }])],
    ["one area for two parts", () => one(division, [{ id: "quotient", box: box(10, 30) }])],
    ["two parts on one box", () => one(division, [{ id: "quotient", box: box(10, 30) }, { id: "remainder", box: box(10, 30) }])],
  ];
  for (const [name, attempt] of refused) expect([name, await attempt()]).toEqual([name, null]);
});

it("binds a line drawing only to its own printed grid and the key computed from the issued question", async () => {
  const { v2MarkingQuestions } = await import("./scan-marking-v2");
  const { lineGraphOf } = await import("./workbook-v2/line-graph");
  type Box = { x: number; y: number; width: number; height: number };
  type Printed = { id: string; kind: string; box: Box | null; reach?: Box; graph?: unknown };
  const question = { slope: 1, ordinate: 1 }, graph = lineGraphOf("line.intercept", question)!;
  const key = { parent: ref.parent, child: "22222222-2222-4222-8222-222222222222", workbook: "33333333-3333-4333-8333-333333333333", page: "page-3", revision: "rev", number: 3 };
  const slot: Box = { x: 0, y: 0, width: 600, height: 400 }, grid: Box = { x: 60, y: 80, width: 250, height: 250 };
  const answer: Printed = { id: "answer", kind: "box", box: { x: 400, y: 10, width: 100, height: 40 }, reach: { x: 390, y: 0, width: 120, height: 60 } };
  const drawing: Printed = { id: "drawing", kind: "drawing", box: grid, graph };
  async function bind(printed: Printed[], { params = question as unknown, shape = "line.intercept", inPhoto = true } = {}) {
    const rows = [{ parent_id: key.parent, child_id: key.child, workbook_id: key.workbook, page_id: key.page, printed_revision: key.revision, page_number: key.number,
      question_number: 1, item_id: "sheet/1/front/1", sheet_id: "sheet", attempt: 1, snapshot_id: "snapshot", shape, params,
      parts: [{ name: "answer", kind: "signed-number", value: "-1" }], answer_kind: "signed-number", answer_value: "-1", accepted_forms: [], unit: null }];
    const api = createClient<Database>("https://marking-v2-drawing.example.test", "synthetic-key", {
      auth: { persistSession: false },
      global: { fetch: async () => Response.json(rows, { headers: { "Content-Range": `0-0/1` } }) },
    });
    return v2MarkingQuestions(api, key, [{ number: 1, package: null, teaching: null, printedItemId: "v2:sheet/1/front/1", regions: [answer],
      drawingInPhoto: (box: Box) => inPhoto && box === grid, printed: { box: slot, regions: printed } } as unknown as Parameters<typeof v2MarkingQuestions>[2][number]]);
  }
  expect(await bind([answer, drawing])).toMatchObject([{ v2: { parts: [{ name: "answer" }], drawing: { box: grid, graph, visible: true } } }]);
  expect(await bind([answer, drawing], { inPhoto: false })).toMatchObject([{ v2: { drawing: { visible: false } } }]);
  // A book printed before line drawings binds exactly as before.
  const [legacy] = (await bind([answer]))!;
  expect(legacy.v2).not.toHaveProperty("drawing");
  expect(legacy).not.toHaveProperty("drawingInPhoto");
  const refused: [string, ReturnType<typeof bind>][] = [
    ["a key for another question", bind([answer, drawing], { params: { slope: 1, ordinate: 2 } })],
    ["a key for another shape", bind([answer, drawing], { shape: "line.equation" })],
    ["a stored key that differs from the question", bind([answer, { ...drawing, graph: { ...graph, lines: [graph.lines[0].map(p => ({ ...p, y: p.y + 1 }))] } }])],
    ["a grid with no key", bind([answer, { ...drawing, graph: undefined }])],
    ["a grid with no box", bind([answer, { ...drawing, box: null }])],
    ["a grid outside its question", bind([answer, { ...drawing, box: { ...grid, y: 300 } }])],
    ["a grid over the answer's reach", bind([answer, { ...drawing, box: { ...grid, x: 300, y: 40 } }])],
  ];
  for (const [name, attempt] of refused) expect([name, await attempt]).toEqual([name, null]);
});

it("reads the single selected quadratic solution kind and leaves ambiguous ticks for review", async () => {
  const { request } = await import("./scan-marking-request");
  const { readV2Region } = await import("./scan-marking-v2");
  const box = { x: 5, y: 5, width: 100, height: 30 };
  const choices = ["two different real solutions", "one repeated solution", "two complex solutions"];
  for (const expected of choices) {
    const region = { kind: "v2-answer" as const, id: "answer", box, printedReach: box,
      part: { name: "answer", kind: "solution-kind" as const, value: expected } };
    const prompt = request(new Uint8Array(), [{ ...region, item: "q1", region: "r1" }]).content[0];
    if (prompt.type !== "text") throw new Error("missing reading request");
    expect(JSON.parse(prompt.text).items[0]).toEqual({ item: "q1", region: "r1", kind: "choice", box, mark: "tick", choices });
    for (const selected of choices) {
      expect(readV2Region(region, { state: "written", issue: null }, selected, null).result).toBe(selected === expected ? "right" : "wrong");
    }
    expect(readV2Region(region, { state: "uncertain", issue: "multiple-marks" }, null, "multiple-marks")).toMatchObject({ result: null, certainty: "uncertain" });
  }
});
