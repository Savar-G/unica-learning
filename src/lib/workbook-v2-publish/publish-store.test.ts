import { beforeAll, describe, expect, it, vi } from "vitest";
import { createSession } from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { workbookAnswerPages } from "@/lib/parent-workbook-answers";
import { pageContentFingerprint, printedRevision } from "@/lib/workbook-print-contract";
import { ANSWER_KINDS } from "@/lib/workbook-v2/contract";
import { sha256 } from "@/lib/workbook-v2/hash";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { CALIBRATION_VERSION } from "@/lib/scan-calibration";
import { fakeBookSupabase } from "@/lib/workbook-v2-results/book-store.fixtures";
import { supabaseBookStore } from "@/lib/workbook-v2-results/supabase-store";
import { childMarksFrom } from "@/lib/workbook-v2-results/marks";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import { workbookStore } from "@/lib/workbook-store";
import { answerFingerprint, payloadProblem } from "./contract-writer";
import { publishV2Book } from "./job";
import { markPublishedPage } from "./scan.fixtures";
import { memoryFiles, memoryPublishStore, PAIR_KEY_TAKEN } from "./memory-store";
import { issuedVersion } from "./printed-history";
import { CHILD, PARENT, REAL_CHILD, REAL_PARENT, SECOND_CHILD, STORE_OPTIONS, deps, fakeSupabase, rowsOf, scanConformanceRequest, request } from "./publish.fixtures";
import { allocateAnswer, allocatePairAnswer, publishAnswer, v2Files, v2PublishStore } from "./supabase-store";
import type { AllocationCandidate, PublishPayload, V2PublishStore, V2Storage } from "./types";

vi.mock("server-only", () => ({}));

// The v2 publish store (P3): the memory store and the Supabase store pass the same tests. The Supabase store talks to a
// fake PostgREST and Storage whose two functions keep the rules of the memory store (publish.fixtures.ts).

interface Made { store: V2PublishStore; files: V2Storage; counts: () => { allocations: number; books: number; files: number } }

const adapters: [string, () => Made][] = [
  ["in memory", () => {
    const store = memoryPublishStore(STORE_OPTIONS);
    const files = memoryFiles();
    return { store, files, counts: () => ({ allocations: store.tables.allocations.length, books: store.tables.books.length, files: files.files.size }) };
  }],
  ["Supabase", () => {
    const fake = fakeSupabase();
    const m = fake.memory;
    return { store: v2PublishStore(fake.db), files: v2Files(fake.db), counts: () => ({ allocations: m.store.tables.allocations.length, books: m.store.tables.books.length, files: m.files.files.size }) };
  }],
];

const candidate = (o: Partial<AllocationCandidate> = {}): AllocationCandidate => {
  const workbookId = o.workbookId ?? "77777777-7777-4777-8777-777777777777";
  const inputHash = o.inputHash ?? "a".repeat(64);
  return {
    childId: CHILD, workbookId, requestKey: "store-test-key", inputHash, inputPath: `${PARENT}/${workbookId}/${inputHash}.json`, allocatedAt: "2026-11-27T02:35:00.000Z",
    allocation: { format: 1, snapshotId: "s", snapshotHash: "b".repeat(64), levels: [3], pagesPerDay: 4, book: { bookId: workbookId, childId: CHILD, sheets: [] }, days: [], qrTokens: [] },
    ...o,
  };
};

// Keep the seed's page geometry and questions. Rebind the issued rows and their fingerprints to each repeat attempt.
function historyRepeat(seed: PublishPayload, parentId: string, attempt: number, templates: readonly string[]): PublishPayload {
  const id = `00000000-0000-4000-9000-${String(attempt).padStart(12, "0")}`;
  const inputHash = sha256(id);
  const pdfPath = `${parentId}/${id}/${seed.workbook.pdfSha256}.pdf`;
  const atAttempt = (key: string) => key.replace("/1/", `/${attempt}/`);
  const sheets = seed.sheets.map((sheet) => ({ ...sheet, attempt, reason: "repeat" as const }));
  const itemAnswers = seed.itemAnswers.map((answer) => ({ ...answer, attempt, itemId: atAttempt(answer.itemId) }));
  const questions = seed.questions.map((question) => ({
    ...question,
    package: {
      ...question.package,
      id: atAttempt(question.package.id),
      ref: { source: "workbook" as const, workbookId: id, page: question.pageNumber, question: question.number },
    },
  }));
  const pages = seed.pages.map((page, i) => {
    const { number, printContract } = page;
    if (!printContract.label) throw new Error("The history seed has an unlabelled page");
    const label = atAttempt(printContract.label);
    const qrToken = `history-probe-${attempt}-page-${number}`;
    const pageQuestions = questions.filter((question) => question.pageNumber === number);
    return {
      ...page, qrToken, questions: pageQuestions,
      image: { ...page.image, path: `${parentId}/${id}/${printContract.fingerprints.image}.png` },
      printContract: {
        ...printContract, workbookId: id, label,
        captures: printContract.captures?.map((capture) => ({ ...capture, id: atAttempt(capture.id) })),
        fingerprints: {
          ...printContract.fingerprints,
          content: pageContentFingerprint({ ...page, qrToken, questions: pageQuestions, content: { model: label, template: templates[i] } }),
          items: answerFingerprint(itemAnswers.filter((answer) => answer.pageNumber === number)),
        },
      },
    };
  });
  const revision = printedRevision({ ...seed.workbook, id, pdfPath, pages });
  if (!revision) throw new Error("The history repeat has no printed revision");
  return {
    ...seed, sheets, itemAnswers, questions, pages: pages.map(({ questions: _questions, ...page }) => page),
    workbook: {
      ...seed.workbook, id, number: seed.workbook.number + attempt - 1, pdfPath, printedRevision: revision,
      inputHash, inputPath: `${parentId}/${id}/${inputHash}.json`,
    },
  };
}

describe("the Supabase issued history reader", () => {
  const pageSizes = new Map([
    ["workbooks", 3], ["workbook_pages", 4], ["workbook_sheets", 2], ["workbook_questions", 39], ["workbook_item_answers", 39],
  ]);
  type Read = { table: string; book: string | null; cursor: string | null; end: number | null };
  let delayFor: (book: string | null) => number = () => 10;
  let reads: Read[] = [], peak = 0, withinBook = 0;
  const fake = fakeSupabase(null, async (url, respond) => {
    const table = url.pathname.split("/").at(-1)!;
    const size = pageSizes.get(table);
    if (size === undefined) return respond();
    url.searchParams.set("limit", String(size));
    const book = url.searchParams.get("workbook_id")?.slice(3) ?? null;
    const cursor = [...url.searchParams.values()].find((value) => value.startsWith("gt.")) ?? null;
    const entry: Read = { table, book, cursor, end: null };
    reads.push(entry);
    const pending = reads.filter((read) => read.end === null);
    peak = Math.max(peak, pending.length);
    if (book) withinBook = Math.max(withinBook, pending.filter((read) => read.book === book).length);
    await new Promise((resolve) => setTimeout(resolve, delayFor(book)));
    entry.end = Date.now();
    return respond();
  });
  const { store, files } = fake.memory;
  const issued: typeof store.tables.books = [];
  beforeAll(async () => {
    const renderer = fakeRenderer();
    const result = await publishV2Book(deps(store, files, { seed: "0", renderer: async () => renderer }), request({ requestKey: "history-probe-0" }));
    expect(result).toMatchObject({ status: "published" });
    const [seed] = store.tables.books;
    const [rendered] = renderer.drawn.render;
    const templates = rendered.map((page) => page.template);
    issued.push(seed);
    for (let attempt = 2; attempt <= 12; attempt++) {
      const payload = historyRepeat(seed.payload, seed.parentId, attempt, templates);
      expect(payloadProblem(payload, seed.parentId)).toBeNull();
      issued.push({ parentId: seed.parentId, payload });
    }
  });

  async function readHistory(count: number, delay: typeof delayFor = () => 10) {
    store.tables.books.splice(0, store.tables.books.length, ...issued.slice(0, count));
    delayFor = delay;
    reads = [];
    peak = withinBook = 0;
    vi.useFakeTimers();
    try {
      const start = Date.now();
      const read = v2PublishStore(fake.db).history(CHILD, PARENT);
      await vi.runAllTimersAsync();
      return { result: await read, elapsed: Date.now() - start };
    } finally {
      vi.useRealTimers();
    }
  }

  it.each([[1, 30], [2, 40], [6, 100], [12, 200]])("reads all pages for %i issued books in %i ms of synthetic time", async (count, elapsed) => {
    const { result, elapsed: actual } = await readHistory(count);
    expect(peak).toBe(count === 1 ? 4 : 6);
    expect(withinBook).toBeGreaterThan(1);
    expect(actual).toBe(elapsed);
    expect(reads.filter(({ table }) => table === "workbooks")).toHaveLength(Math.ceil(count / 3));
    const books = issued.slice(0, count).map(({ payload }) => payload.workbook);
    for (const { id } of books) {
      for (const table of [...pageSizes.keys()].slice(1)) {
        const pages = reads.filter((read) => read.book === id && read.table === table);
        expect(pages.map(({ cursor }) => cursor?.startsWith("gt.") ?? false)).toEqual([false, true]);
      }
    }
    expect(result.history.lastAttempts.map(({ attempt }) => attempt)).toEqual([count, count, count, count]);
    // The publisher fixture prints division checks since its facts sheets met the new-book rules (c72088321: no × 1,
    // each exercise once per book), so the latest book's rank is read on one of those.
    expect(result.history.exposures).toContainEqual(expect.objectContaining({ shape: "div.check", rank: books[count - 1].number }));
  });

  it("folds the same history when the older book finishes last", async () => {
    const [older, newer] = issued.map(({ payload }) => payload.workbook.id);
    const finished = (book: string) => Math.max(...reads.filter((read) => read.book === book).map(({ end }) => end!));
    const forward = await readHistory(2, (book) => book === newer ? 100 : 10);
    expect(finished(older)).toBeLessThan(finished(newer));
    const reversed = await readHistory(2, (book) => book === older ? 100 : 10);
    expect(finished(newer)).toBeLessThan(finished(older));
    expect(reversed.result).toEqual(forward.result);
  });

  it("stops admission on the first failure, drains active reads and then allows a retry", async () => {
    const firstFailure = Promise.withResolvers<void>(), laterFailure = Promise.withResolvers<void>();
    const nextPage = Promise.withResolvers<void>(), slow = Promise.withResolvers<void>(), full = Promise.withResolvers<void>();
    let failing = true, entered = 0, active = 0, peak = 0, settled = false;
    const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
    const fake = fakeSupabase(null, async (url, respond) => {
      const table = url.pathname.split("/").at(-1)!;
      const size = pageSizes.get(table);
      if (!size || !url.searchParams.has("workbook_id")) return respond();
      url.searchParams.set("limit", String(size));
      const at = entered++;
      active++;
      peak = Math.max(peak, active);
      if (entered === 6) full.resolve();
      try {
        if (failing) {
          if (at === 0 || at === 1) {
            await (at === 0 ? firstFailure : laterFailure).promise;
            return Response.json({ message: at === 0 ? "first history failure" : "later history failure" }, { status: 400 });
          }
          await (at === 2 ? nextPage : slow).promise;
        } else await yieldTurn();
        return respond();
      } finally {
        active--;
      }
    });
    fake.memory.store.tables.books.push(...issued.slice(0, 2));
    const store = v2PublishStore(fake.db);
    const history = store.history(CHILD, PARENT);
    const done = history.then(
      () => { settled = true; return ""; },
      (error: Error) => { settled = true; return error.message; },
    );
    try {
      await Promise.race([full.promise, done.then(() => { throw new Error("history finished before the first six reads"); })]);
      firstFailure.resolve();
      await yieldTurn();
      expect({ settled, entered, active }).toEqual({ settled: false, entered: 6, active: 5 });
      laterFailure.resolve();
      nextPage.resolve();
      await yieldTurn();
      expect({ settled, entered, active }).toEqual({ settled: false, entered: 6, active: 3 });
      slow.resolve();
      expect(await done).toMatch(/first history failure$/);
      expect(active).toBe(0);
    } finally {
      firstFailure.resolve();
      laterFailure.resolve();
      nextPage.resolve();
      slow.resolve();
      await done;
    }
    failing = false;
    entered = peak = 0;
    const result = await store.history(CHILD, PARENT);
    expect({ entered, peak, active }).toEqual({ entered: 16, peak: 6, active: 0 });
    expect(result.history.latestIssuedBook).toBe(issued[1].payload.workbook.number);
  });
});

it.each(["grows once", "keeps growing", "truncated", "duplicate", "denied"] as const)("reads 1,001 issued books when the list %s between pages", async (caseName) => {
  const books = Array.from({ length: 1004 }, (_, i) => ({ workbookId: `issued-${i + 1}`, number: i + 1, printedRevision: `revision-${i + 1}` }));
  const cursors: (string | null)[] = [];
  let visible = 1001;
  const fake = fakeSupabase(null, (url, respond) => {
    if (url.pathname !== "/rest/v1/workbooks") return respond();
    expect(url.searchParams.get("child_id")).toBe(`eq.${CHILD}`);
    expect(url.searchParams.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(url.searchParams.get("generator")).toBe("eq.v2");
    const cursor = url.searchParams.get("number");
    cursors.push(cursor);
    const after = cursor ? Number(cursor.slice(3)) : 0;
    if (cursor && caseName === "denied") return Response.json({ message: "access denied" }, { status: 403 });
    if (cursor && (caseName === "keeps growing" || caseName === "grows once" && visible === 1001)) visible++;
    const page = cursor && caseName === "truncated" ? []
      : books.slice(cursor && caseName === "duplicate" ? after - 1 : after, after + (cursor && caseName === "duplicate" ? 0 : 1000))
        .filter((book) => book.number <= visible);
    return Response.json(page.map((book) => ({ id: book.workbookId, number: book.number, parent_id: PARENT, printed_revision: book.printedRevision })),
      { headers: { "Content-Range": `*/${visible - after}` } });
  });
  const read = v2PublishStore(fake.db).historyVersion(CHILD, PARENT);
  if (caseName === "grows once") {
    expect(await read).toBe(issuedVersion(books.slice(0, 1002)));
    expect(cursors).toEqual([null, "gt.1000", null, "gt.1000"]);
  } else {
    await expect(read).rejects.toThrow(caseName === "denied" ? "access denied" : caseName === "duplicate" ? "invalid row order" : "incomplete rows");
    expect(cursors).toEqual(Array.from({ length: caseName === "keeps growing" ? 3 : 1 }, () => [null, "gt.1000"]).flat());
  }
});

it("keeps a stale reservation when a replacement changes a field pinned by the allocator", async () => {
  const { store, files } = fakeSupabase().memory;
  const previousRequest = request({
    requestKey: "stale-pinned-fields", sheets: request().sheets.map((sheet) => ({ ...sheet, attempt: 2, reason: "repeat" })),
  });
  const { allocationOf } = await import("./input");
  const d = deps(store, files);
  const pinned = {
    parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(), qrTokens: previousRequest.sheets.flatMap(() => [d.token(), d.token()]),
  };
  const old = await store.history(CHILD, PARENT);
  const reserved = allocationOf(previousRequest, { ...pinned, history: old.history, historyVersion: old.version });
  if (!reserved.ok) throw new Error(reserved.problems.join("\n"));
  expect(await store.allocate(reserved.candidate)).toMatchObject({ status: "allocated" });
  await expect(publishV2Book(deps(store, files, { seed: "b" }), request())).resolves.toMatchObject({ status: "published" });
  const original = await store.findAllocation(previousRequest.requestKey, CHILD, PARENT);
  const fresh = await store.history(CHILD, PARENT);
  const planned = allocationOf(previousRequest, { ...pinned, history: fresh.history, historyVersion: fresh.version });
  if (!planned.ok) throw new Error(planned.problems.join("\n"));
  const changed: ((candidate: AllocationCandidate) => void)[] = [
    (next) => { next.allocation.snapshotHash = "a".repeat(64); },
    (next) => { next.allocation.pagesPerDay += 2; },
    (next) => { next.allocation.qrTokens.reverse(); },
    (next) => { next.allocation.days.reverse(); },
    (next) => { next.allocation.reasons![0] = "unscanned"; },
    (next) => { next.allocation.book.scenario = "space"; },
    (next) => { next.allocatedAt = "2026-11-28T00:00:00Z"; },
    (next) => { next.allocatedAt = next.allocatedAt.replace(/Z$/, "001Z"); },
  ];
  for (const change of changed) {
    const next = structuredClone(planned.candidate);
    change(next);
    expect(await store.allocate(next)).toEqual({ status: "refused", reason: "the request key was used for another book" });
    expect(await store.findAllocation(previousRequest.requestKey, CHILD, PARENT)).toEqual(original);
  }
  planned.candidate.allocatedAt = planned.candidate.allocatedAt.replace(/Z$/, "000+00:00");
  expect(await store.allocate(planned.candidate)).toMatchObject({
    status: "allocated", workbookNumber: original?.workbookNumber, inputHash: planned.candidate.inputHash,
  });
});

describe.each(adapters)("the %s v2 publish store", (_name, make) => {
  it.each([
    { name: "an older writer omits a paced hash", original: "a", proposed: undefined, compact: true, refused: false },
    { name: "the paced writer supplies the same hash", original: "a", proposed: "a", compact: true, refused: false },
    { name: "the writer supplies a different hash", original: "a", proposed: "b", compact: true, refused: true },
    { name: "the writer supplies null for a paced hash", original: "a", proposed: null, compact: true, refused: true },
    { name: "a preplanned compact reservation has no pace hash", original: undefined, proposed: undefined, compact: true, refused: false },
    { name: "a legacy reservation has no pace hash", original: undefined, proposed: undefined, compact: false, refused: false },
    { name: "the writer adds a hash to a preplanned reservation", original: undefined, proposed: "b", compact: true, refused: true },
  ])("protects pace identity during stale replacement when $name", async ({ original, proposed, compact, refused }) => {
    const { store, files, counts } = make();
    const { allocationOf } = await import("./input");
    const previous = request({
      requestKey: "pace-identity-key", sheets: request().sheets.map((sheet) => ({ ...sheet, attempt: 2, reason: "repeat" })),
    });
    const d = deps(store, files);
    const pinned = { parentId: PARENT, workbookId: d.uuid(), qrTokens: previous.sheets.flatMap(() => [d.token(), d.token()]), allocatedAt: d.now().toISOString() };
    const beforeHistory = await store.history(CHILD, PARENT);
    const plan = allocationOf(previous, {
      ...pinned, paceRequestHash: original?.repeat(64),
      ...(compact ? { history: beforeHistory.history, historyVersion: beforeHistory.version } : {}),
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const before = await store.allocate(plan.candidate);
    if (before.status !== "allocated") throw new Error(JSON.stringify(before));
    const originalReservation = await store.findAllocation(previous.requestKey, CHILD, PARENT);
    expect(await publishV2Book(deps(store, files, { seed: "b", historyWriter: "legacy" }), request())).toMatchObject({ status: "published" });
    const history = await store.history(CHILD, PARENT);
    const next = allocationOf(previous, { ...pinned, history: history.history, historyVersion: history.version });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    if (proposed !== undefined) Object.assign(next.candidate.allocation, { paceRequestHash: proposed?.repeat(64) ?? null });

    const replaced = await store.allocate(next.candidate);
    if (refused) {
      expect(replaced).toEqual({ status: "refused", reason: "the request key was used for another book" });
      expect(await store.findAllocation(previous.requestKey, CHILD, PARENT)).toEqual(originalReservation);
    } else {
      expect(replaced).toMatchObject({
        status: "allocated", workbookId: before.workbookId, workbookNumber: before.workbookNumber, inputPath: next.candidate.inputPath,
        allocation: { book: before.allocation.book, days: before.allocation.days, qrTokens: before.allocation.qrTokens,
          pagesPerDay: before.allocation.pagesPerDay, inputDigest: next.candidate.allocation.inputDigest },
      });
      if (replaced.status !== "allocated") throw new Error(JSON.stringify(replaced));
      if (original === undefined) expect(replaced.allocation).not.toHaveProperty("paceRequestHash");
      else expect(replaced.allocation.paceRequestHash).toBe(original.repeat(64));
      expect(await store.allocate(next.candidate)).toEqual({ ...replaced, status: "existing" });
    }
    expect(counts().allocations).toBe(2);
  });

  it("reserves both volumes of a pair in order, or neither", async () => {
    const { store, counts } = make();
    const volume = (n: number, change: Partial<AllocationCandidate> = {}, sheets = [`pair-sheet-${n}`]) => {
      const workbookId = `7777777${n}-7777-4777-8777-777777777777`;
      const inputHash = String(n).repeat(64);
      const c = candidate({ workbookId, inputHash, requestKey: `pair-volume-${n}`, inputPath: `${PARENT}/${workbookId}/${inputHash}.json`, ...change });
      c.allocation = { ...c.allocation, book: { ...c.allocation.book, bookId: workbookId, sheets: sheets.map((sheetId) => ({ sheetId, attempt: 1, startsDay: true, qr: { front: "f", back: "b" } })) } };
      return c;
    };
    const held = await store.allocate(volume(9));
    if (held.status !== "allocated") throw new Error(JSON.stringify(held));
    const refusals: [AllocationCandidate, AllocationCandidate, string][] = [
      [volume(1), volume(2, { requestKey: "pair-volume-9" }), PAIR_KEY_TAKEN],
      [volume(1), volume(2, {}, ["pair-sheet-9"]), "a sheet attempt was already issued or reserved"],
      [volume(1), volume(2, {}, ["pair-sheet-1"]), "a sheet attempt was already issued or reserved"],
      [volume(1, { childId: REAL_CHILD }), volume(2, { childId: REAL_CHILD }), "v2 books are only for test families"],
      [volume(1), volume(2, { childId: SECOND_CHILD }), "both volumes must be for the same child"],
      [volume(1), volume(1), "the two volumes need different request keys, workbooks and inputs"],
    ];
    for (const [first, second, reason] of refusals) {
      expect(await store.allocatePair(first, second)).toEqual({ status: "refused", reason });
      expect(counts().allocations).toBe(1);
    }
    const pair = await store.allocatePair(volume(1), volume(2));
    if (pair.status !== "allocated") throw new Error(JSON.stringify(pair));
    expect([pair.first, pair.second].map((a) => [a.requestKey, a.workbookNumber])).toEqual([["pair-volume-1", held.workbookNumber + 1], ["pair-volume-2", held.workbookNumber + 2]]);
    expect(await store.findAllocation("pair-volume-2", CHILD, PARENT)).toMatchObject(pair.second);
    // A retry with the same first key gives back that reservation alone and reserves nothing.
    expect(await store.allocatePair(volume(1, { workbookId: "88888888-8888-4888-8888-888888888888", inputHash: "8".repeat(64), inputPath: `${PARENT}/88888888-8888-4888-8888-888888888888/${"8".repeat(64)}.json` }), volume(3)))
      .toEqual({ status: "existing", first: pair.first });
    expect(counts().allocations).toBe(3);
  });

  it("says which family may get a v2 book", async () => {
    const { store } = make();
    expect(await store.family(CHILD)).toEqual({ status: "test", parentId: PARENT });
    expect(await store.family(REAL_CHILD)).toEqual({ status: "not-test" });
    expect(await store.family("66666666-6666-4666-8666-666666666666")).toEqual({ status: "unknown-child" });
  });

  it("allocates the next number of the child, and gives back the allocation of a request key or an input hash", async () => {
    const { store, counts } = make();
    const first = await store.allocate(candidate());
    expect(first).toMatchObject({ status: "allocated", parentId: PARENT, workbookNumber: 3 });
    const sameKey = await store.allocate(candidate({ workbookId: "88888888-8888-4888-8888-888888888888", inputHash: "c".repeat(64), inputPath: `${PARENT}/88888888-8888-4888-8888-888888888888/${"c".repeat(64)}.json` }));
    expect(sameKey).toMatchObject({ status: "existing", workbookId: "77777777-7777-4777-8777-777777777777", workbookNumber: 3 });
    const sameHash = await store.allocate(candidate({ requestKey: "another-key-1" }));
    expect(sameHash).toMatchObject({ status: "existing", requestKey: "store-test-key" });
    expect(counts().allocations).toBe(1);
  });

  it.each([
    ["a family that is not a test family", { childId: REAL_CHILD }, /only for test families/],
    ["an input file outside the workbook's folder", { inputPath: `${PARENT}/99999999-9999-4999-8999-999999999999/x.json` }, /folder/],
  ])("refuses an allocation for %s and saves nothing", async (_case, change, reason) => {
    const { store, counts } = make();
    const result = await store.allocate(candidate(change));
    expect(result.status).toBe("refused");
    if (result.status === "refused") expect(result.reason).toMatch(reason);
    expect(counts().allocations).toBe(0);
  });

  it("refuses a request key of another child", async () => {
    const { store } = make();
    await store.allocate(candidate());
    expect(await store.allocate(candidate({ childId: SECOND_CHILD, workbookId: "88888888-8888-4888-8888-888888888888", inputHash: "c".repeat(64), inputPath: `${PARENT}/88888888-8888-4888-8888-888888888888/${"c".repeat(64)}.json` })))
      .toEqual({ status: "refused", reason: "the request key belongs to another child" });
  });

  it("counts a file whose path exists already as stored", async () => {
    const { files } = make();
    const file = { path: `${PARENT}/77777777-7777-4777-8777-777777777777/${"d".repeat(64)}.png`, contentType: "image/png" as const, bytes: new Uint8Array([1, 2, 3]) };
    expect(await files.put(file)).toBe("stored");
    expect(await files.put(file)).toBe("existing");
    expect(await files.get(file.path)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await files.get(`${PARENT}/none.png`)).toBeNull();
  });

  it("publishes a book once: the same input again writes nothing and gives back the same revision", async () => {
    const { store, files, counts } = make();
    const first = await publishV2Book(deps(store, files), request());
    if (first.status !== "published") throw new Error(JSON.stringify(first));
    const before = counts();
    const again = await publishV2Book(deps(store, files, { seed: "e" }), request());
    expect(again).toMatchObject({ status: "existing", record: { workbookId: first.record.workbookId, printedRevision: first.record.printedRevision } });
    expect(counts()).toEqual(before);
    expect(await store.findByInputHash(first.record.inputHash)).toEqual({ workbookId: first.record.workbookId, printedRevision: first.record.printedRevision });
    const stored = await store.storedBook(first.record.workbookId);
    expect(stored).toMatchObject({ inputHash: first.record.inputHash, rendererVersion: "typst@0.0.0", fontHashes: { "A.ttf": "a", "B.ttf": "b", "page.typ": "t" } });
    expect(stored?.pages).toHaveLength(8);
  });

  it("refuses a book of a family that is not a test family, a mismatched allocation (even when published), and incomplete payloads", async () => {
    const { store, files, counts } = make();
    let payload: PublishPayload | null = null;
    const spy: V2PublishStore = { ...store, family: store.family, allocate: store.allocate, findByInputHash: store.findByInputHash, storedBook: store.storedBook, publish: async (p) => { payload = p; return { status: "refused", reason: "held" }; } };
    await publishV2Book(deps(spy, files), request());
    const p = payload as unknown as PublishPayload;
    expect(await store.publish({ ...p, workbook: { ...p.workbook, childId: REAL_CHILD } })).toEqual({ status: "refused", reason: "v2 books are only for test families" });
    expect(await store.publish({ ...p, workbook: { ...p.workbook, number: 9 } })).toEqual({ status: "refused", reason: "the book does not match its allocation" });
    // Incomplete payloads, swapped QR tokens, overlapping sheet sides, or missing day time logs are refused cleanly.
    for (const bad of [
      { ...p, questions: [], itemAnswers: [] },
      { ...p, itemAnswers: p.itemAnswers.slice(1) },
      { ...p, itemAnswers: undefined as unknown as PublishPayload["itemAnswers"] },
      { ...p, sheets: [] },
      { ...p, timeLogs: [] },
      { ...p, pages: p.pages.map((pg, i) => (i === 0 ? { ...pg, qrToken: p.pages[1].qrToken } : i === 1 ? { ...pg, qrToken: p.pages[0].qrToken } : pg)) },
      { ...p, sheets: p.sheets.map((s, i) => (i === 1 ? { ...s, frontPageNumber: 2, backPageNumber: 3 } : s)) },
      { ...p, sheets: p.sheets.map((s) => (s.day === 2 ? { ...s, startsDay: false } : s)), timeLogs: p.timeLogs.filter((t) => t.day !== 2) },
    ]) {
      expect((await store.publish(bad)).status).toBe("refused");
    }
    expect(counts().books).toBe(0);
    // Once published, a retry with the same input hash but mismatched child/id/number is refused rather than returning 'existing'.
    expect((await store.publish(p)).status).toBe("published");
    expect(await store.publish({ ...p, workbook: { ...p.workbook, number: p.workbook.number + 1 } })).toEqual({ status: "refused", reason: "the book does not match its allocation" });
    expect(await store.publish({ ...p, workbook: { ...p.workbook, childId: SECOND_CHILD } })).toEqual({ status: "refused", reason: "the book does not match its allocation" });
    expect(await store.publish(p)).toMatchObject({ status: "existing", workbookId: p.workbook.id });
    expect(counts().books).toBe(1);
  });
});

describe("the Supabase v2 publish store", () => {
  it("reads a lost answer of the write as the book it wrote (P2)", async () => {
    const fake = fakeSupabase();
    fake.loseNext.add("publish_v2_workbook");
    const result = await publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db)), request());
    expect(result.status).toBe("existing");
    expect(fake.memory.store.tables.books).toHaveLength(1);
    expect(fake.calls.filter((c) => c === "POST /rest/v1/rpc/publish_v2_workbook")).toHaveLength(1);
  });

  it("lets the v2 group through, a test family or a real family on the v2 list (UNI-408), and nobody else", async () => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db);
    expect(await store.family(CHILD)).toEqual({ status: "test", parentId: PARENT });
    expect(await store.family(REAL_CHILD)).toEqual({ status: "not-test" });
    fake.v2List.add(REAL_PARENT);
    expect(await store.family(REAL_CHILD)).toEqual({ status: "test", parentId: REAL_PARENT });
    // The one gate is is_v2_family: test_accounts is never read on its own.
    expect(fake.calls.filter((c) => c === "GET /rest/v1/rpc/is_v2_family")).toHaveLength(3);
    expect(fake.calls.some((c) => c.includes("test_accounts"))).toBe(false);
  });

  it("with testFamiliesOnly, lets only a test family through, not a real family on the v2 list (UNI-408 review round 3)", async () => {
    const fake = fakeSupabase();
    fake.v2List.add(REAL_PARENT);
    const store = v2PublishStore(fake.db, { testFamiliesOnly: true });
    expect(await store.family(CHILD)).toEqual({ status: "test", parentId: PARENT });
    expect(await store.family(REAL_CHILD)).toEqual({ status: "not-test" });
    expect(fake.calls.filter((c) => c === "GET /rest/v1/test_accounts")).toHaveLength(2);
    expect(fake.calls.some((c) => c.includes("is_v2_family"))).toBe(false);
    // The same family, without the option: the v2 group lets it through.
    expect(await v2PublishStore(fake.db).family(REAL_CHILD)).toEqual({ status: "test", parentId: REAL_PARENT });
  });

  it("checks the answers of its functions", () => {
    expect(() => publishAnswer({ status: "published" })).toThrow(/unexpected answer/);
    expect(() => allocateAnswer({ status: "allocated", workbookId: 3 })).toThrow(/unexpected answer/);
    const volume = { parentId: PARENT, childId: CHILD, workbookId: "w", workbookNumber: 3, requestKey: "k", inputHash: "h", inputPath: "p", allocatedAt: "t", allocation: {} };
    expect(allocatePairAnswer({ status: "existing", first: { ...volume, status: "existing" } })).toEqual({ status: "existing", first: volume });
    expect(allocatePairAnswer({ status: "refused", reason: "no" })).toEqual({ status: "refused", reason: "no" });
    for (const answer of [
      { status: "allocated", first: { ...volume, status: "allocated" } },
      { status: "allocated", first: { ...volume, status: "existing" }, second: { ...volume, status: "allocated" } },
      { status: "existing", first: { ...volume, status: "existing" }, second: { ...volume, status: "allocated" } },
      { status: "allocated", first: { ...volume, status: "allocated" }, second: { ...volume, status: "allocated", workbookNumber: "4" } },
    ]) expect(() => allocatePairAnswer(answer)).toThrow(/unexpected answer/);
    expect(publishAnswer({ status: "refused", reason: "no" })).toEqual({ status: "refused", reason: "no" });
  });
});

describe("a full-size book in today's tables (F1, C1)", () => {
  let fake: ReturnType<typeof fakeSupabase>;
  let workbookId: string;
  beforeAll(async () => {
    fake = fakeSupabase();
    const result = await publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db)), scanConformanceRequest());
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    expect(result.record.counts).toEqual({ pages: 108, questions: 1166, itemAnswers: 1166, sheets: 54, timeLogs: 9 });
    workbookId = result.record.workbookId;
  }, 60_000);

  it("reads back every one of its 1,166 questions through today's workbook store, Maya teaching, and parent answer keys", async () => {
    const book = await workbookStore(fake.db).workbook(workbookId);
    const questions = book?.pages.flatMap((p) => p.questions) ?? [];
    expect(book?.pages).toHaveLength(108);
    expect(questions).toHaveLength(1166);
    expect(questions.every((q) => q.content.status === "found" && q.regions !== null)).toBe(true);
    expect(book?.pages.every((p) => p.printContract !== null)).toBe(true);
    expect(book?.printedRevision).toMatch(/^[0-9a-f]{28}$/);
    expect((await workbookStore(fake.db).pageIndex(workbookId)).reduce((n, p) => n + p.questions, 0)).toBe(1166);
    // Maya can teach the supported arithmetic and story items across the whole book; not yet a quotient with a remainder, a
    // row of blanks, a fraction or a signed number (their package copy keeps the answer for the parent answer key).
    const teachable = questions.filter((q) => q.content.status === "found"
      && createSession({ callId: `full-${q.number}`, package: teachingPackage(q.content.package) }).package !== null).length;
    expect(teachable).toBe(909);
    // Parent answer keys preserve units on all 36 quantity word problems.
    const answers = workbookAnswerPages(book!);
    expect(answers).not.toBeNull();
    const quantityAnswers = fake.memory.store.tables.books[0].payload.itemAnswers.filter((a) => a.answerKind === "quantity");
    expect(quantityAnswers).toHaveLength(36);
    for (const a of quantityAnswers) {
      const q = answers!.find((p) => p.number === a.pageNumber)?.questions.find((x) => x.number === a.questionNumber);
      expect(q?.answers).toEqual([{ part: 1, value: `${a.answerValue} ${a.unit}`, alternatives: [] }]);
    }
    const placeName = fake.memory.store.tables.books[0].payload.itemAnswers.find(a => a.answerKind === "place-name");
    expect(placeName?.answerValue).toBe("thousandths");
    const placeQuestion = answers!.find(p => p.number === placeName?.pageNumber)?.questions.find(q => q.number === placeName?.questionNumber);
    expect(placeQuestion?.answers).toEqual([{ part: 1, value: "thousandths", alternatives: [] }]);
    // ... and show a fraction, an improper fraction and a mixed number as the child writes it.
    const fractionAnswers = fake.memory.store.tables.books[0].payload.itemAnswers.filter((a) => a.answerKind === "fraction" || a.answerKind === "improper-fraction");
    expect(fractionAnswers).toHaveLength(68);
    for (const a of fractionAnswers) {
      const q = answers!.find((p) => p.number === a.pageNumber)?.questions.find((x) => x.number === a.questionNumber);
      expect([a.answerValue, q?.answers]).toEqual([a.answerValue, [{ part: 1, value: a.answerValue, alternatives: [] }]]);
    }
    // ... and a signed number with the minus sign of print.
    const signedAnswers = fake.memory.store.tables.books[0].payload.itemAnswers.filter((a) => a.answerKind === "signed-number");
    expect(signedAnswers.some((a) => a.answerValue.startsWith("-"))).toBe(true);
    for (const a of signedAnswers) {
      const q = answers!.find((p) => p.number === a.pageNumber)?.questions.find((x) => x.number === a.questionNumber);
      expect([a.answerValue, q?.answers]).toEqual([a.answerValue, [{ part: 1, value: a.answerValue.replace(/^-/, "−"), alternatives: [] }]]);
    }
  });

  it("reads each answer from the position of its box, so swapped published boxes of two questions score nothing right", async () => {
    const payload = structuredClone(fake.memory.store.tables.books[0].payload);
    const page = payload.pages.find(p => payload.questions.filter(q => q.pageNumber === p.number && q.regions.length === 1).length >= 2)!;
    const [first, second] = payload.questions.filter(q => q.pageNumber === page.number && q.regions.length === 1);
    [first.regions, second.regions] = [second.regions, first.regions];
    const image = await fake.memory.files.get(page.image.path);
    if (!image) throw new Error("missing published file");
    const result = await markPublishedPage(payload, page.number, image, {
      parts: ["straight"], sheetCheck: 1, calibration: {
        version: CALIBRATION_VERSION, revision: payload.workbook.printedRevision, photo: page.printContract.coordinates.image,
        marks: page.printContract.marks.points, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], quarterTurns: 0, pageFit: 1,
      },
    });
    const items = payload.itemAnswers.filter(a => a.pageNumber === page.number && [first.number, second.number].includes(a.questionNumber));
    const marks = items.map(item => result.rows.find(row => row.expected.identity.itemId === `v2:${item.itemId}`)?.observation.result ?? null);
    expect(marks).toHaveLength(2);
    expect(marks.includes("right")).toBe(false);
  });

  it("saves the reduction note for an equivalent answer to a grouped fraction expression", async () => {
    const { payload } = fake.memory.store.tables.books[0];
    const items = payload.itemAnswers.filter(item => item.shape === "frac.expression");
    expect(items.map(item => item.answerValue).sort()).toEqual(["3/4", "3/8"]);
    const unreduced = items.find(item => item.answerValue === "3/4")!;
    const page = payload.pages[unreduced.pageNumber - 1];
    const image = await fake.memory.files.get(page.image.path);
    if (!image) throw new Error("missing published file");
    const result = await markPublishedPage(payload, page.number, image, {
      parts: ["straight"], sheetCheck: 1, calibration: {
        version: CALIBRATION_VERSION, revision: payload.workbook.printedRevision, photo: page.printContract.coordinates.image,
        marks: page.printContract.marks.points, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], quarterTurns: 0, pageFit: 1,
      },
    }, { handwriting: new Map([[`${unreduced.itemId}/answer`, "6/8"]]) });
    expect(result.status).toBe("finished");
    for (const item of items) {
      const saved = result.rows.find(row => row.expected.identity.itemId === `v2:${item.itemId}`);
      const region = saved?.observation.regions?.[0];
      expect(saved?.observation.result).toBe("right");
      expect([region?.value, region?.note]).toEqual(item === unreduced ? ["6/8", "reduce"] : ["3/8", undefined]);
    }
  });

  it("marks every answer kind and layout from a published full-size book", async () => {
    const { payload } = fake.memory.store.tables.books[0];
    // "square-and-roots" is in the database check already; its shape (root.square-and-roots, #1407) is not registered yet.
    expect(new Set(payload.itemAnswers.map(item => item.answerKind))).toEqual(new Set(ANSWER_KINDS.filter(kind => kind !== "solution-kind" && kind !== "square-and-roots")));
    const effective: Parameters<typeof childMarksFrom>[0][number][] = [];
    const savedPages: number[] = [];
    type Item = (typeof payload.itemAnswers)[number];
    const layouts: [string, (item: Item) => boolean][] = [
      ["cubic derivative", item => item.shape === "function.value"],
      ["fractional roots", item => item.shape === "eq.rational-roots"],
      ["quadratic roots", item => item.shape === "eq.quadratic"],
      ["complex product", item => item.answerKind === "complex-number"],
      ["linear inequality", item => item.answerKind === "linear-inequality"],
      ["square root product", item => item.answerKind === "radical"],
      ["simplified radical", item => item.answerKind === "simplest-radical"],
      ["collected expression", item => item.answerKind === "simplified-expression" && item.answerValue.includes("^")],
      ["common factor", item => item.answerKind === "simplified-expression" && item.answerValue.includes("(")],
      ["solution pair", item => item.answerKind === "solution-pair"],
      ["equation solution", item => item.parts[0].name === "x"],
      ["one area", item => item.answerKind === "whole-number" && item.parts.length === 1],
      ["quotient and remainder", item => item.parts.map(p => p.name).join() === "quotient,remainder"],
      ["row of blanks", item => item.parts.length > 1 && item.parts.every((p, n) => p.name === `blank-${n + 1}`)],
      ["digits of places", item => item.answerKind === "digit" && item.parts.length > 1],
      ["quantity", item => item.answerKind === "quantity"],
      ["mixed number", item => item.answerKind === "fraction" && item.parts[0].value.includes(" ")],
      ["proper fraction", item => item.answerKind === "fraction" && /^\d+\/\d+$/.test(item.parts[0].value)],
      ["improper fraction", item => item.answerKind === "improper-fraction"],
      ["decimal place name", item => item.answerKind === "place-name"],
      ["exact decimal", item => item.answerKind === "decimal" && item.answerValue.includes(".")],
      ["signed number below 0", item => item.answerKind === "signed-number" && item.parts[0].value.startsWith("-")],
      ["signed number of 0 or more", item => item.answerKind === "signed-number" && !item.parts[0].value.startsWith("-")],
    ];
    for (const [layout, matches] of layouts) {
      const item = payload.itemAnswers.find(matches);
      if (!item) throw new Error(`the book has no item with ${layout}`);
      const page = payload.pages[item.pageNumber - 1];
      const image = await fake.memory.files.get(page.image.path);
      if (!image) throw new Error("missing published file");
      // Write an equivalent answer in the measured area. The stored key stays canonical.
      let text = item.answerValue;
      if (layout === "collected expression") text = text.split("+").reverse().join("+");
      if (layout === "common factor") text = text.replace(/^(\d+)(\(.+\))$/, "$2 × $1");
      if (layout === "solution pair") text = text.replace(/^\(([^,]+), ([^)]+)\)$/, "y=$2, x=$1");
      if (layout === "equation solution") text = `x = ${text}`;
      if (layout === "fractional roots") text = "±" + text.split(", ")[1];
      if (layout === "quadratic roots") text = text.split(", ").reverse().map(root => `x = ${root}`).join(" or ");
      if (layout === "complex product") text = text.replace(/^(-\d+)\+(\d+i)$/, "$2$1");
      if (layout === "linear inequality") text = text.replace(/^x([<>])(=?)(-?\d+)$/, (_, sign, equal, n) => `${n}${sign === "<" ? ">" : "<"}${equal}x`);
      if (layout === "square root product") text = text.replace(/^(\d+)sqrt\((\d+)\)$/, (_, coefficient, base) => `√${Number(coefficient) ** 2 * Number(base)}`);
      if (layout === "simplified radical") text = text.replace(/sqrt\((\d+)\)/, "√$1");
      const handwriting = text === item.answerValue ? undefined : new Map([[`${item.itemId}/${item.parts[0].name}`, text]]);
      const result = await markPublishedPage(payload, page.number, image, {
        parts: ["straight"], sheetCheck: 1, calibration: {
          version: CALIBRATION_VERSION, revision: payload.workbook.printedRevision, photo: page.printContract.coordinates.image,
          marks: page.printContract.marks.points, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], quarterTurns: 0, pageFit: 1,
        },
      }, { handwriting });
      expect(result.status).toBe("finished");
      const saved = result.rows.find(row => row.expected.identity.itemId === `v2:${item.itemId}`);
      expect([layout, saved?.observation]).toMatchObject([layout, {
        result: "right", teaching: { version: 2, sheetId: item.sheetId, attempt: item.attempt },
        regions: item.parts.map(part => ({ regionId: part.name, result: "right", value: ["simplified-expression", "radical", "simplest-radical"].includes(part.kind) ? text : part.value })),
      }]);
      if (layout === "square root product") expect(saved?.observation.regions?.[0]?.note).toBe("simplify");
      if (savedPages.includes(page.number)) continue;
      effective.push(...result.rows);
      savedPages.push(page.number);
    }
    const resultsDatabase = fakeBookSupabase(), results = supabaseBookStore(resultsDatabase.db);
    const family = { parentId: PARENT, childId: CHILD, books: [{ workbookId, printedRevision: payload.workbook.printedRevision,
      number: payload.workbook.number, levels: payload.workbook.levels, sheets: payload.sheets.map(s => ({
        sheetId: s.sheetId, attempt: s.attempt, reason: s.reason,
        items: payload.itemAnswers.filter(item => item.sheetId === s.sheetId && item.attempt === s.attempt).length,
      })),
    }] };
    await resultsDatabase.seeder.seed(family);
    const pages = rowsOf(payload, PARENT).workbook_pages;
    // Use the publisher's exact item ids and page identities in the result store.
    resultsDatabase.memory.tables.items.set(CHILD, payload.itemAnswers.map(a => ({
      workbookId, printedRevision: payload.workbook.printedRevision, pageId: String(pages[a.pageNumber - 1].id),
      itemId: a.itemId, sheetId: a.sheetId, attempt: a.attempt, shape: a.shape,
    })));
    for (const page of savedPages) await resultsDatabase.seeder.scan(family, workbookId, page);
    expect((await results.receipts(CHILD)).map(r => r.pageNumber).sort((a, b) => a - b)).toEqual([...savedPages].sort((a, b) => a - b));
    const marks = childMarksFrom(effective);
    expect(await rebuildSheetResults({ books: results, marks: { async version() { return 3; }, async marks() { return marks; } } }, CHILD))
      .toMatchObject({ status: "written", written: 54, problems: [] });
    const fromResults = await results.sheetResults(CHILD);
    expect(fromResults.reduce((sum, row) => sum + row.itemsTotal, 0)).toBe(1166);
    const scannedItems = payload.itemAnswers.filter(item => savedPages.includes(item.pageNumber));
    expect(fromResults.reduce((sum, row) => sum + row.itemsScored, 0)).toBe(scannedItems.length);
    expect(fromResults.every(row => row.mistakes === 0)).toBe(true);
  });

  it("finds every issued page by its printed QR token", async () => {
    const payload = fake.memory.store.tables.books[0].payload;
    const store = workbookStore(fake.db);
    const found = await Promise.all(payload.pages.map(page => store.pageByToken(page.qrToken)));
    expect(found).toEqual(payload.pages.map(page => expect.objectContaining({ workbook: expect.objectContaining({ id: workbookId, childId: CHILD }), page: page.number })));
  });
});
