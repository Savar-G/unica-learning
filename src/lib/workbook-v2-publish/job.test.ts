import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { PRINT_CONTRACT_VERSION, SCAN_MANIFEST_VERSION, SCAN_MARKS } from "@/lib/workbook-print-contract";
import { workbookWorker } from "@/lib/workbook-worker";
import { workbookScanProgress, type AcceptedScanReceipt, type ScanProgressBook } from "@/lib/workbook-scan-progress";
import { planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import { levelOrder, position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { buildBook, PART_OF_BOOK, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { lateStartQueue, lateStartSnapshot } from "@/lib/workbook-v2/testing/late-start";
import { writeBook } from "./contract-writer";
import legacyIssued from "./fixtures/legacy-issued.json";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { allocationOf, bookInput } from "./input";
import { publishOnce, publishV2Book, resumeV2Book, type JobDeps } from "./job";
import { memoryFiles, memoryPublishStore, PAIR_KEY_TAKEN } from "./memory-store";
import { historyScope, issuedVersion } from "./printed-history";
import { CHILD, PARENT, REAL_CHILD, REAL_PARENT, SECOND_CHILD, STORE_OPTIONS, STORY_BOOK_SNAPSHOT, deps, fakeSupabase, lateRequest, memory, request, rowsOf, stopsBeforeUpload, storyRequest, type IssuedBookFixture } from "./publish.fixtures";
import { readSavedInput, replayBook } from "./replay";
import { v2Files, v2PublishStore } from "./supabase-store";
import type { Allocation, AllocationCandidate, PacedPublishRequest, PaceHistory, PublishPayload, ReadPracticeDay, V2File, V2PublishStore } from "./types";

/** A fault of the repeat check: while it has a rule, the check of a finished book refuses the book with it. */
const repeatFault = vi.hoisted(() => ({ rule: null as string | null }));
vi.mock("@/lib/workbook-v2/checks/repeat-rule", async (actual) => {
  const real = await actual<typeof import("@/lib/workbook-v2/checks/repeat-rule")>();
  return { ...real, repeatFindings: (...args: Parameters<typeof real.repeatFindings>) => [...real.repeatFindings(...args),
    ...(repeatFault.rule ? [{ check: "source" as const, rule: "unseen-first", ...args[1](args[0].items[0]), message: repeatFault.rule }] : [])] };
});

// The v2 book job (UNI-141): its order, test families only, one book for one input, and a lost answer read before a retry.

/** A store and a file store that log each call, in order. */
function logged() {
  const { store, files } = memory();
  const log: string[] = [];
  const wrap = <T extends object>(name: string, target: T): T => new Proxy(target, {
    get: (t, key) => {
      const value = Reflect.get(t, key);
      return typeof value === "function" ? (...args: unknown[]) => {
        const first = args[0] as { contentType?: string } | undefined;
        log.push(`${name}.${String(key)}${first?.contentType ? `:${first.contentType}` : ""}`);
        return value.apply(t, args);
      } : value;
    },
  });
  return { store, files, log, wrappedStore: wrap("store", store), wrappedFiles: wrap("files", files) };
}

const repeatRequest = (attempt: number) => request({ requestKey: `repeat-history-${attempt}`, sheets: request().sheets.map((sheet) => ({ ...sheet, attempt, reason: "repeat" })) });
const phrases = (payload: PublishPayload) => payload.itemAnswers.filter((answer) => answer.shape === "story").map((answer) => `${answer.questionId}/${answer.phrasingId}`);

function deferred() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, open: resolve };
}

function reached(ready: ReturnType<typeof deferred>, job: Promise<unknown>, step: string): Promise<void> {
  return Promise.race([ready.promise, job.then(() => { throw new Error(`publish finished before ${step}`); })]);
}

/** A drawing that loses one printed text, as a page with a character that the PDF does not name. */
const brokenDrawing = () => fakeRenderer({ render: (out) => { out.texts = out.texts.slice(1); } });

async function seedLegacyEvidence(fake: ReturnType<typeof fakeSupabase>) {
  const payload = structuredClone(legacyIssued.payload) as unknown as PublishPayload;
  const input = new TextEncoder().encode(canonicalJson(legacyIssued.saved));
  expect(sha256(input)).toBe(legacyIssued.inputSha256);
  fake.memory.store.tables.books.push({ parentId: PARENT, payload });
  await fake.memory.files.put({ path: payload.workbook.inputPath, contentType: "application/json", bytes: input });
  return { input, payload };
}

describe("the v2 book job", () => {
  it("finishes publishing while a separate worker is still waiting on indexing", async () => {
    const started = deferred();
    const release = deferred();
    const idleWork = vi.fn(async () => { started.open(); await release.promise; });
    const worker = workbookWorker({
      queue: { candidates: async () => [], beat: async () => {} },
      runJob: async () => "done",
      keepAwake: () => () => {},
      idleWork,
    });
    const indexing = worker.tick();
    const { store, files } = memory();
    try {
      await started.promise;
      // A caller still carrying the old publish hook must not join the outstanding worker job.
      const legacyDeps = { ...deps(store, files), indexLookAlikes: async () => { await indexing; } };
      const result = await publishV2Book(legacyDeps, request());
      expect(result.status).toBe("published");
      expect(store.tables.books).toHaveLength(1);
      expect(await Promise.race([indexing, Promise.resolve("still indexing")])).toBe("still indexing");
    } finally {
      release.open();
      await indexing;
    }
  }, 10_000);

  it("uses written answers for the child's repeat and keeps siblings out of the history", async () => {
    const fake = fakeSupabase("V6B 1A1");
    const withStore = (seed: string) => deps(v2PublishStore(fake.db), v2Files(fake.db), { seed });
    const first = await publishV2Book(withStore("a"), storyRequest());
    expect(first.status).toBe("published");
    const secondRequest = storyRequest({ requestKey: "child-repeat", sheets: storyRequest().sheets.map((s) => ({ ...s, attempt: 2, reason: "repeat" })) });
    const second = await publishV2Book(withStore("b"), secondRequest);
    expect(second.status).toBe("published");
    const sibling = await publishV2Book(withStore("c"), storyRequest({ childId: SECOND_CHILD, requestKey: "sibling-first" }));
    expect(sibling.status).toBe("published");
    const { allocations, books } = fake.memory.store.tables;
    const [firstBook, secondBook, siblingBook] = await Promise.all(allocations.map(async (a) => {
      expect(a.allocation.book.history).toBeUndefined();
      const input = await fake.memory.files.get(a.inputPath);
      const saved = readSavedInput(JSON.parse(new TextDecoder().decode(input!)));
      if (typeof saved === "string") throw new Error(saved);
      return saved.book;
    }));
    expect(firstBook.history).toMatchObject({ childId: CHILD, exposures: [] });
    expect(secondBook.history?.exposures).toEqual(expect.arrayContaining([
      // The fixture prints division checks since its facts sheets met the new-book rules (c72088321).
      expect.objectContaining({ shape: "div.check" }),
    ]));
    expect(secondBook.history?.lastAttempts).toHaveLength(4);
    expect(siblingBook.history).toMatchObject({ childId: SECOND_CHILD, exposures: [], lastAttempts: [], seenPhrasings: [] });
    const storyAnswers = (i: number) => books[i].payload.itemAnswers.filter((a) => a.shape === "story");
    expect(storyAnswers(1)).toHaveLength(6);
    const prior = new Map(storyAnswers(0).map((a) => [a.questionId, a]));
    for (const answer of storyAnswers(1)) {
      const last = prior.get(answer.questionId);
      expect(last?.phrasingId).toBeDefined();
      expect(answer.phrasingId).not.toBe(last?.phrasingId);
      expect(answer.prompt).not.toBe(last?.prompt);
      expect(answer.prompt).not.toContain("[");
      expect(answer.parts[0].value).toBe(answer.answerValue);
    }
    const before = fake.calls.filter((call) => call === "GET /rest/v1/workbook_item_answers").length;
    expect(await publishV2Book(withStore("d"), secondRequest)).toMatchObject({ status: "existing" });
    expect(fake.calls.filter((call) => call === "GET /rest/v1/workbook_item_answers")).toHaveLength(before);
    expect(books).toHaveLength(3);
  });

  // Shared workbook rules (2026-12-13): reserve a distinct Solution on the first story page.
  it.each([
    ["V6D 1D1", "CA", "US", "toonie-savings", "nickels-to-pennies", "centimetres"],
    ["02139", "US", "CA", "nickels-to-pennies", "toonie-savings", "inches"],
  ])("uses the family postal code %s to choose the published region and story text", async (postal, region, requested, included, excluded, unit) => {
    const fake = fakeSupabase(postal);
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const first = await publishV2Book(deps(store, files), storyRequest({ region: requested }));
    const sibling = await publishV2Book(deps(store, files, { seed: "b" }), storyRequest({ childId: SECOND_CHILD, requestKey: "space-story", region: requested, scenario: "space" }));
    expect([first.status, sibling.status]).toEqual(["published", "published"]);
    const books = fake.memory.store.tables.books;
    for (const { payload } of books) {
      const stories = payload.itemAnswers.filter((a) => a.shape === "story");
      expect(stories).toHaveLength(6);
      expect(stories.map((a) => a.questionId)).toContain(included);
      expect(stories.map((a) => a.questionId)).not.toContain(excluded);
      expect(stories.every((a) => !a.prompt.includes("[") && (a.params as { region: string }).region === region)).toBe(true);
      expect(stories.find((a) => a.questionId === "ribbon-cut")?.prompt).toContain(unit);
    }
    const answer = (i: number) => books[i].payload.itemAnswers.find((a) => a.questionId === "muffin-boxes");
    expect(answer(0)).toMatchObject({ scenarioId: "bakery-boxes", prompt: expect.stringContaining("muffins"), unit: "muffins" });
    expect(answer(1)).toMatchObject({ scenarioId: "station-crates", prompt: expect.stringContaining("moon rocks"), unit: "moon rocks" });
  });

  it("keeps the request region when the family has no postal value", async () => {
    const fake = fakeSupabase(null);
    await expect(publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db)), storyRequest({ region: "US" }))).resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter((answer) => answer.shape === "story");
    expect(stories).toHaveLength(6);
    expect(stories.some((answer) => answer.questionId === "nickels-to-pennies")).toBe(true);
    expect(stories.some((answer) => answer.questionId === "toonie-savings")).toBe(false);
  });

  it.each(["compact", "legacy"] as const)("requires the known family pack in %s writer mode", async (historyWriter) => {
    const { regionPacks, questions, sheets, ...remaining } = STORY_BOOK_SNAPSHOT;
    const caRows = <Side extends { rows: readonly { limits: Record<string, unknown> }[] }>(side: Side) => ({
      ...side, rows: side.rows.map((row) => Array.isArray(row.limits.questions) ? { ...row,
        limits: { ...row.limits, questions: row.limits.questions.filter((id) => id !== "nickels-to-pennies") } } : row),
    });
    const snapshot = {
      ...remaining, regionPacks: regionPacks.filter(({ id }) => id === "CA"), questions: questions.filter(({ id }) => id !== "nickels-to-pennies"),
      sheets: sheets.map((sheet) => ({ ...sheet, front: caRows(sheet.front), back: caRows(sheet.back) })),
    };
    expect(validateSnapshot(snapshot)).toMatchObject({ ok: true });
    const fake = fakeSupabase("02139");
    const d = deps(v2PublishStore(fake.db), v2Files(fake.db), { historyWriter });
    for (const region of [undefined, "CA", "US"]) {
      await expect(publishV2Book(d, storyRequest({ snapshot, region }))).resolves.toEqual({
        status: "invalid", problems: ['The snapshot has no approved story pack for the family\'s region "US".'],
      });
    }
    expect(fake.calls.every((call) => call.startsWith("GET ") && !call.startsWith("GET /rest/v1/workbooks"))).toBe(true);
    expect(d.opened()).toBe(0);
    await expect(publishV2Book(d, storyRequest({ region: "CA" }))).resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter(({ shape }) => shape === "story");
    expect(stories.map(({ questionId }) => questionId)).toContain("nickels-to-pennies");
    expect(stories.map(({ questionId }) => questionId)).not.toContain("toonie-savings");
    expect(stories.every(({ params }) => (params as { region: string }).region === "US")).toBe(true);
  });

  it.each(["compact", "legacy"] as const)("uses the snapshot default for an unknown family and needs no pack for math in %s mode", async (historyWriter) => {
    const fake = fakeSupabase(null);
    await expect(publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db), { historyWriter }), storyRequest({ region: undefined })))
      .resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter(({ shape }) => shape === "story");
    expect(stories.map(({ questionId }) => questionId)).toContain("toonie-savings");
    expect(stories.map(({ questionId }) => questionId)).not.toContain("nickels-to-pennies");

    // This control tests a new math-only book, with distinct arithmetic under the shared workbook rules.
    const { format, id, level, sheets, topics } = FULL_BOOK_SNAPSHOT;
    const firstTwo = sheets.slice(0, 2);
    const math = { format, id, level, sheets: firstTwo, topics: [{ ...topics[0], sheets: firstTwo.map(sheet => sheet.id) }] };
    const us = fakeSupabase("02139");
    const mathRequest = storyRequest({ snapshot: math, region: "CA",
      sheets: firstTwo.map((sheet, i) => ({ sheetId: sheet.id, attempt: 1, day: 1, startsDay: i === 0 })) });
    await expect(publishV2Book(deps(v2PublishStore(us.db), v2Files(us.db), { historyWriter }), mathRequest)).resolves.toMatchObject({ status: "published" });
    expect(us.memory.store.tables.allocations[0].allocation.book.region).toBeUndefined();
    expect(us.memory.store.tables.books[0].payload.itemAnswers.some(({ shape }) => shape === "story")).toBe(false);
  });

  it.each(["compact", "legacy"] as const)("replays an already saved %s input with its pinned region", async (format) => {
    const fake = fakeSupabase("02139");
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    const d = deps(store, files, { historyWriter: "legacy" });
    const asked = storyRequest({ region: "CA" });
    const prior = format === "compact" ? await store.history(CHILD, PARENT) : undefined;
    const saved = allocationOf(asked, { parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(),
      qrTokens: asked.sheets.flatMap(() => [d.token(), d.token()]), history: prior?.history, historyVersion: prior?.version,
      familyRegion: prior ? "CA" : undefined });
    if (!saved.ok) throw new Error(saved.problems.join("\n"));
    await expect(store.allocate(saved.candidate)).resolves.toMatchObject({ status: "allocated" });
    await files.put({ path: saved.candidate.inputPath, contentType: "application/json", bytes: saved.input });
    await expect(publishV2Book(d, asked)).resolves.toMatchObject({ status: "published", record: { inputHash: saved.candidate.inputHash } });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter((item) => item.shape === "story");
    expect(stories.map(({ questionId }) => questionId)).toContain("toonie-savings");
    expect(stories.every(({ params }) => (params as { region: string }).region === "CA")).toBe(true);
    await expect(publishV2Book(d, asked)).resolves.toMatchObject({ status: "existing", record: { inputHash: saved.candidate.inputHash } });
  });

  it.each(["missing", "duplicate", "phrasing", "numbers", "revision"])("stops a new book before writing if issued history has %s damage", async (damage) => {
    const fake = fakeSupabase("V6D 1D1");
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    await expect(publishV2Book(deps(store, files), storyRequest())).resolves.toMatchObject({ status: "published" });
    const { allocations, books } = fake.memory.store.tables;
    const { payload } = books[0];
    expect(payload.itemAnswers).toHaveLength(78);
    if (damage === "missing") payload.itemAnswers.pop();
    if (damage === "duplicate") payload.itemAnswers.at(-1)!.itemId = payload.itemAnswers[0].itemId;
    if (damage === "phrasing") payload.itemAnswers.find((a) => a.shape === "story")!.phrasingId = "not-issued";
    if (damage === "numbers") payload.itemAnswers[0].params = { a: 5, b: 7 };
    if (damage === "revision") payload.workbook.printedRevision = "f".repeat(payload.workbook.printedRevision.length);
    const previousFiles = fake.memory.files.files.size;
    await expect(publishV2Book(deps(store, files, { seed: "b" }), repeatRequest(2))).rejects.toThrow(/v2 answer history/);
    expect(allocations).toHaveLength(1);
    expect(books).toHaveLength(1);
    expect(fake.memory.files.files.size).toBe(previousFiles);
  });

  it.each([
    ["workbooks", "issued books"], ["workbook_pages", "issued pages"], ["workbook_sheets", "issued sheets"],
    ["workbook_questions", "issued questions"], ["workbook_item_answers", "answer history"],
  ])("stops publication before any write when a %s history read fails", async (table, context) => {
    const fake = fakeSupabase(null, async (url, respond) => {
      const name = url.pathname.split("/").at(-1);
      if (name !== table) return respond();
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (table === "workbooks" || [...url.searchParams.values()].some((value) => value.startsWith("gt."))) {
        return Response.json({ message: "synthetic history read error" }, { status: 400 });
      }
      url.searchParams.set("limit", "1");
      return respond();
    });
    await expect(publishV2Book(deps(fake.memory.store, fake.memory.files), request())).resolves.toMatchObject({ status: "published" });
    const d = deps(v2PublishStore(fake.db), v2Files(fake.db), { seed: "b" });
    await expect(publishV2Book(d, repeatRequest(2))).rejects.toThrow(`book store read ${context}: synthetic history read error`);
    expect(fake.calls.filter((call) => call === `GET /rest/v1/${table}`)).toHaveLength(table === "workbooks" ? 1 : 2);
    expect(fake.calls.every((call) => call.startsWith("GET "))).toBe(true);
    expect(d.opened()).toBe(0);
  });

  it.each(["valid", "wrong child in input", "wrong printed prompt"] as const)("checks frozen legacy evidence with %s", async (variant) => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const { payload } = await seedLegacyEvidence(fake);
    expect(payload.pages.every((page) => page.printContract.fingerprints.items === undefined)).toBe(true);
    if (variant === "wrong child in input") {
      const other = { ...legacyIssued.saved, book: { ...legacyIssued.saved.book, childId: SECOND_CHILD } };
      const path = payload.workbook.inputPath;
      fake.memory.files.files.set(path, { path, contentType: "application/json", bytes: new TextEncoder().encode(canonicalJson(other)) });
    }
    if (variant === "wrong printed prompt") payload.questions[0].package.text += " Changed.";
    const next = request({
      snapshot: legacyIssued.saved.snapshot,
      sheets: legacyIssued.saved.book.sheets.map(({ sheetId, startsDay }) => ({ sheetId, startsDay, day: 1, attempt: 2, reason: "repeat" })),
    });
    const job = publishV2Book(deps(store, files, { seed: "b" }), next);
    if (variant === "valid") {
      await expect(job).resolves.toMatchObject({ status: "published" });
      const saved = await files.get(fake.memory.store.tables.allocations[0].inputPath);
      const result = readSavedInput(JSON.parse(new TextDecoder().decode(saved!)));
      expect(result).toMatchObject({ book: { history: { latestIssuedBook: payload.workbook.number, lastAttempts: [
        { sheetId: legacyIssued.saved.book.sheets[0].sheetId, attempt: 1 },
        { sheetId: legacyIssued.saved.book.sheets[1].sheetId, attempt: 1 },
      ] } } });
    } else {
      await expect(job).rejects.toThrow(variant === "wrong child in input" ? "saved input belongs to another book" : "answers disagree with the printed page");
      expect(fake.calls.every((call) => call.startsWith("GET "))).toBe(true);
      expect(fake.memory.store.tables.allocations).toHaveLength(0);
    }
  });

  it.each(["before", "during"] as const)("drains history when a page fails %s the legacy input download", async (timing) => {
    const peerPage = deferred(), failPage = deferred(), legacyPage = deferred(), releasePage = deferred();
    const storage = deferred(), releaseStorage = deferred();
    let peerId = "", inject = true, failed = false, settled = false, active = 0;
    const legacy = legacyIssued.payload.workbook;
    const downloads: boolean[] = [];
    const fake = fakeSupabase(null, async (url, respond) => {
      if (!inject || url.pathname !== "/rest/v1/workbook_pages") return respond();
      const book = url.searchParams.get("workbook_id");
      if (book === `eq.${peerId}`) {
        peerPage.open();
        await failPage.promise;
        failed = true;
        return Response.json({ message: "peer page failed" }, { status: 400 });
      }
      if (timing === "before" && book === `eq.${legacy.id}`) {
        legacyPage.open();
        await releasePage.promise;
      }
      return respond();
    });
    await seedLegacyEvidence(fake);
    const peer = await publishV2Book(deps(fake.memory.store, fake.memory.files, { seed: "b" }), request());
    if (peer.status !== "published") throw new Error(JSON.stringify(peer));
    peerId = peer.record.workbookId;

    const get = fake.memory.files.get;
    fake.memory.files.get = async (path) => {
      if (path !== legacy.inputPath) return get(path);
      downloads.push(failed);
      active++;
      storage.open();
      try {
        if (inject && timing === "during") await releaseStorage.promise;
        return await get(path);
      } finally {
        active--;
      }
    };
    const d = deps(v2PublishStore(fake.db), v2Files(fake.db), { seed: "c" });
    const next = repeatRequest(2);
    const job = publishV2Book(d, next);
    const done = job.then(
      () => { settled = true; },
      () => { settled = true; },
    );
    try {
      await reached(peerPage, job, "the peer page");
      await reached(timing === "before" ? legacyPage : storage, job, "the legacy read");
      failPage.open();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(failed).toBe(true);
      expect(settled).toBe(false);
      expect(active).toBe(timing === "before" ? 0 : 1);
      releasePage.open();
      releaseStorage.open();
      await expect(job).rejects.toThrow("book store read issued pages: peer page failed");
      expect(active).toBe(0);
      expect(downloads).toEqual(timing === "before" ? [] : [false]);
      expect(fake.calls.every((call) => call.startsWith("GET "))).toBe(true);
      expect(d.opened()).toBe(0);
    } finally {
      failPage.open();
      releasePage.open();
      releaseStorage.open();
      await done;
    }

    inject = failed = false;
    const beforeRetry = downloads.length;
    await expect(publishV2Book(d, next)).resolves.toMatchObject({ status: "published" });
    expect(downloads.slice(beforeRetry)).toEqual([false]);
    expect(active).toBe(0);
  });

  it("keeps a stale compact reservation pending when disjoint legacy evidence is missing, then recovers the same key", async () => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    const d = deps(store, files, { seed: "b", historyWriter: "legacy" });
    const base = request();
    const next = { ...base, sheets: base.sheets.slice(0, 2) };
    const history = await store.history(CHILD, PARENT);
    const planned = allocationOf(next, { parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(),
      qrTokens: next.sheets.flatMap(() => [d.token(), d.token()]), history: history.history, historyVersion: history.version });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const old = await store.allocate(planned.candidate);
    if (old.status === "refused") throw new Error(old.reason);
    const { input, payload } = await seedLegacyEvidence(fake);
    payload.workbook.number = 10;
    fake.memory.files.files.delete(payload.workbook.inputPath);
    const start = fake.calls.length;
    await expect(publishV2Book(d, next)).rejects.toThrow("the legacy book has no saved input");
    expect(await store.findAllocation(next.requestKey, CHILD, PARENT)).toEqual({ ...old, status: "existing" });
    expect(fake.calls.slice(start).every((call) => call.startsWith("GET "))).toBe(true);
    expect(d.opened()).toBe(0);
    await fake.memory.files.put({ path: payload.workbook.inputPath, contentType: "application/json", bytes: input });
    await expect(publishV2Book(d, next)).resolves.toMatchObject({ status: "published", record: { workbookId: old.workbookId } });
    const saved = await files.get(fake.memory.store.tables.allocations[0].inputPath);
    const result = readSavedInput(JSON.parse(new TextDecoder().decode(saved!)));
    expect(result).toMatchObject({ book: { history: { latestIssuedBook: 10, exposures: [], seenPhrasings: [], lastAttempts: [] } } });
  });

  it("reconstructs an input interrupted under the first compact format with its original digest", async () => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    const d = deps(store, files, { seed: "b", historyWriter: "legacy" });
    await seedLegacyEvidence(fake);
    const next = request();
    const scope = historyScope(next, undefined, true);
    if (Array.isArray(scope)) throw new Error(scope.join("\n"));
    const { version, history } = await store.history(CHILD, PARENT, scope);
    expect(history.latestIssuedBook).toBeUndefined();
    const planned = allocationOf(next, { parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(),
      qrTokens: next.sheets.flatMap(() => [d.token(), d.token()]), history, historyVersion: version });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    expect(planned.candidate.allocation.historyFormat).toBeUndefined();
    await expect(store.allocate(planned.candidate)).resolves.toMatchObject({ status: "allocated" });
    expect(await files.get(planned.candidate.inputPath)).toBeNull();
    await expect(publishV2Book(d, next)).resolves.toMatchObject({ status: "published", record: { inputHash: planned.candidate.inputHash } });
    expect(await files.get(planned.candidate.inputPath)).toEqual(planned.input);
  });

  it.each([["line", "bracket"], ["bracket", "line"]] as const)("keeps division exposure from %s to %s while checking the printed form", async (before, after) => {
    const variant = (form: typeof before) => {
      // Shared workbook rules (2026-12-13): retain unused operands for the first Solution.
      const { sheets, topics, ...source } = FULL_BOOK_SNAPSHOT;
      const first = sheets[0];
      const front = {
        ...first.front, template: form === "line" ? "remainders-1x10" : "brackets-1x4",
        rows: [{ id: "division-form", shape: "div.remainder", items: 1,
          limits: { dividend: { min: 37, max: 39 }, divisors: [4], quotient: { min: 9, max: 9 }, remainder: "any", form } }],
      };
      const idOf = (id: string) => `${form}-${id}`;
      const snapshot = { ...source, id: `division-bank-${form}`,
        sheets: [{ ...first, front }, ...sheets.slice(1)].map((sheet) => ({ ...sheet, id: idOf(sheet.id) })),
        topics: topics.map((topic) => ({ ...topic, sheets: topic.sheets.map(idOf) })) };
      return request({ snapshot, requestKey: `division-request-${form}`,
        sheets: snapshot.sheets.slice(0, 2).map(({ id }, i) => ({ sheetId: id, startsDay: i === 0, day: 1, attempt: 1 })) });
    };
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    await expect(publishV2Book(deps(store, files), variant(before))).resolves.toMatchObject({ status: "published" });
    const first = fake.memory.store.tables.books[0].payload.itemAnswers.find(({ rowId }) => rowId === "division-form")!;
    expect(first.params).toMatchObject({ divisor: 4, form: before });
    const { dividend } = first.params as { dividend: number };
    const next = variant(after);
    const published = await publishV2Book(deps(store, files, { seed: "b" }), next);
    expect(published, JSON.stringify(published)).toMatchObject({ status: "published" });
    const issued = fake.memory.store.tables.books[1].payload.itemAnswers.find(({ rowId }) => rowId === "division-form");
    expect(issued?.params).toMatchObject({ divisor: 4, form: after });
    expect((issued?.params as { dividend: number }).dividend).not.toBe(dividend);
    const saved = await files.get(fake.memory.store.tables.allocations[1].inputPath);
    const result = readSavedInput(JSON.parse(new TextDecoder().decode(saved!)));
    expect(result).toMatchObject({ book: { history: { exposures: expect.arrayContaining([
      { shape: "div.remainder", key: canonicalJson({ dividend, divisor: 4 }), rank: expect.any(Number) },
    ]) } } });
    first.params = { ...(first.params as object), form: after };
    const start = fake.calls.length;
    await expect(publishV2Book(deps(store, files, { seed: "c" }), { ...next, requestKey: "division-tamper" }))
      .rejects.toThrow("answers disagree with the printed membership");
    expect(fake.calls.slice(start).every((call) => call.startsWith("GET "))).toBe(true);
  });

  it("replans after another key publishes between the history read and allocation", async () => {
    const fake = fakeSupabase("V6D 1D1");
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const read = deferred(), release = deferred();
    let reads = 0;
    const paused: V2PublishStore = { ...store, history: async (...args) => {
      const state = await store.history(...args);
      if (++reads === 1) { read.open(); await release.promise; }
      return state;
    } };
    const later = publishV2Book(deps(paused, files, { seed: "b" }), repeatRequest(2));
    try {
      await reached(read, later, "the history read");
      await expect(publishV2Book(deps(store, files), request())).resolves.toMatchObject({ status: "published" });
    } finally {
      release.open();
      await Promise.allSettled([later]);
    }
    await expect(later).resolves.toMatchObject({ status: "published" });
    expect(reads).toBe(2);
    const { books, allocations } = fake.memory.store.tables;
    expect(books).toHaveLength(2);
    expect([...fake.memory.files.files.keys()].filter((path) => path.endsWith(".json")).sort()).toEqual(allocations.map((a) => a.inputPath).sort());
    expect(phrases(books[1].payload).filter((phrase) => phrases(books[0].payload).includes(phrase))).toEqual([]);
  });

  it("replaces a stale pending plan once when a lower reserved number publishes late", async () => {
    const fake = fakeSupabase("V6D 1D1");
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const lowReady = deferred(), releaseLow = deferred(), retryReady = deferred(), releaseRetry = deferred();
    // The book is drawn before its reservation, so each job stops at its first upload.
    const pause = (ready: ReturnType<typeof deferred>, release: ReturnType<typeof deferred>): typeof files => {
      let uploads = 0;
      return { ...files, put: async (file) => {
        if (file.contentType === "application/pdf" && ++uploads === 1) { ready.open(); await release.promise; }
        return files.put(file);
      } };
    };
    const low = publishV2Book(deps(store, pause(lowReady, releaseLow)), request());
    const jobs = [low];
    const tables = fake.memory.store.tables;
    try {
      await reached(lowReady, low, "the first upload");
      await expect(publishV2Book(deps(store, files, { seed: "b" }), repeatRequest(2))).resolves.toMatchObject({ status: "published" });
      const pendingRequest = repeatRequest(3);
      const original = publishV2Book(deps(store, pause(retryReady, releaseRetry), { seed: "c" }), pendingRequest);
      jobs.push(original);
      await reached(retryReady, original, "the original upload");
      const reserved = structuredClone(tables.allocations.find((a) => a.requestKey === pendingRequest.requestKey)!);
      releaseLow.open();
      await expect(low).resolves.toMatchObject({ status: "published" });
      expect(tables.books.map(({ payload }) => payload.workbook.number)).toEqual([4, 3]);
      expect(await store.historyVersion(CHILD, PARENT)).not.toBe(reserved.allocation.historyVersion);

      fake.loseNext.add("publish_v2_workbook");
      const retryJobs = ["d", "e"].map((seed) => publishV2Book(deps(store, files, { seed, historyWriter: "legacy" }), pendingRequest));
      jobs.push(...retryJobs);
      const retries = await Promise.all(retryJobs);
      expect(retries.every((r) => r.status === "published" || r.status === "existing")).toBe(true);
      releaseRetry.open();
      await expect(original).resolves.toMatchObject({ status: "existing" });
      expect(tables.books.map(({ payload }) => payload.workbook.number)).toEqual([4, 3, 5]);
      const stored = tables.allocations.filter((a) => a.requestKey === pendingRequest.requestKey);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ workbookId: reserved.workbookId, workbookNumber: reserved.workbookNumber, allocation: { qrTokens: reserved.allocation.qrTokens } });
      expect(stored[0].inputHash).not.toBe(reserved.inputHash);
      expect(new Set(retries.flatMap((r) => "record" in r ? [r.record.inputHash] : []))).toEqual(new Set([stored[0].inputHash]));
    } finally {
      releaseLow.open();
      releaseRetry.open();
      await Promise.allSettled(jobs);
    }
  });

  it("uploads only the winning input when two first callers race for a key", async () => {
    const { store, files } = memory();
    const bothReady = deferred(), release = deferred();
    const candidates: string[] = [];
    const paused: V2PublishStore = { ...store, allocate: async (candidate) => {
      candidates.push(candidate.inputPath);
      if (candidates.length === 2) bothReady.open();
      await release.promise;
      return store.allocate(candidate);
    } };
    const inputWrites: string[] = [];
    const observed = { ...files, put: async (file: Parameters<typeof files.put>[0]) => {
      if (file.contentType === "application/json") {
        expect(store.tables.allocations.map((a) => a.inputPath)).toContain(file.path);
        inputWrites.push(file.path);
      }
      return files.put(file);
    } };
    const jobs = ["a", "b"].map((seed) => publishV2Book(deps(paused, observed, { seed }), request()));
    try {
      await reached(bothReady, Promise.race(jobs), "both first reservations");
      release.open();
      const results = await Promise.all(jobs);
      expect(results.map(({ status }) => status).sort()).toEqual(["existing", "published"]);
      expect(new Set(candidates).size).toBe(2);
      expect(store.tables.allocations).toHaveLength(1);
      expect(store.tables.books).toHaveLength(1);
      expect(new Set(inputWrites)).toEqual(new Set([store.tables.allocations[0].inputPath]));
    } finally {
      release.open();
      await Promise.allSettled(jobs);
    }
  });

  it.each([
    ["legacy", "compact"], ["compact", "legacy"],
  ] as const)("resumes a pending %s reservation and a committed retry in %s writer mode", async (firstMode, retryMode) => {
    const fake = fakeSupabase("V6B 1A1");
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const interrupted = { ...files, put: async () => { throw new Error("input upload interrupted"); } };
    const lostReservation: V2PublishStore = { ...store, allocate: async (candidate) => {
      expect(await store.allocate(candidate)).toMatchObject({ status: "allocated" });
      throw new Error("allocation response lost");
    } };
    const first = firstMode === "compact" ? deps(lostReservation, files, { historyWriter: firstMode })
      : deps(store, interrupted, { historyWriter: firstMode });
    await expect(publishV2Book(first, request())).rejects.toThrow(firstMode === "compact" ? "allocation response lost" : "input upload interrupted");
    const [reserved] = fake.memory.store.tables.allocations;
    expect(reserved.allocation.historyVersion !== undefined).toBe(firstMode === "compact");
    expect(fake.memory.files.files.size).toBe(0);

    let lost = false;
    const ackLost: V2PublishStore = {
      ...store,
      publish: async (payload) => {
        const result = await store.publish(payload);
        expect(result.status).toBe("published");
        lost = true;
        throw new Error("publish response lost");
      },
      findByInputHash: async (hash) => {
        if (lost) throw new Error("connection stopped after publish");
        return store.findByInputHash(hash);
      },
    };
    await expect(publishV2Book(deps(ackLost, files, { seed: "b", historyWriter: retryMode }), request()))
      .rejects.toThrow("connection stopped after publish");
    expect(fake.memory.store.tables.allocations).toEqual([reserved]);
    expect(fake.memory.files.files.has(reserved.inputPath)).toBe(true);
    expect(fake.memory.store.tables.books).toHaveLength(1);

    const retry = deps(store, files, { seed: "c", historyWriter: retryMode });
    const start = fake.calls.length;
    await expect(publishV2Book(retry, request())).resolves.toMatchObject({
      status: "existing", record: { workbookId: reserved.workbookId, inputHash: reserved.inputHash },
    });
    expect(retry.opened()).toBe(0);
    expect(fake.calls.slice(start).every((call) => call.startsWith("GET /rest/"))).toBe(true);

    const other = repeatRequest(2);
    await expect(publishV2Book(deps(store, files, { seed: "d", historyWriter: retryMode }), other)).resolves.toMatchObject({ status: "published" });
    expect(fake.memory.store.tables.allocations.at(-1)!.allocation.historyVersion !== undefined).toBe(retryMode === "compact");
  });

  it("returns a published legacy repeat without reasons and refuses the same missing reason for a pending key", async () => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const d = deps(store, files);
    const repeat = repeatRequest(2);
    const missing = { ...repeat, sheets: repeat.sheets.map((sheet) => ({ ...sheet, reason: undefined })) };
    const plan = allocationOf(repeat, {
      parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(), qrTokens: repeat.sheets.flatMap(() => [d.token(), d.token()]),
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    delete plan.candidate.allocation.reasons;
    const pending = await store.allocate(plan.candidate);
    if (pending.status === "refused") throw new Error(pending.reason);
    const start = fake.calls.length;
    await expect(publishV2Book(d, missing)).resolves.toMatchObject({ status: "invalid", problems: [expect.stringContaining("queue reason")] });
    await expect(publishV2Book(d, { ...missing, requestKey: "new-no-reasons" })).resolves.toMatchObject({ status: "invalid" });
    expect(fake.calls.slice(start).every((call) => call.startsWith("GET "))).toBe(true);

    const built = await buildBook({ snapshot: repeat.snapshot, book: pending.allocation.book }, fakeRenderer(), PART_OF_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    await expect(store.publish(writeBook(built, pending).payload)).resolves.toMatchObject({ status: "published" });
    const finished = fake.calls.length;
    await expect(publishV2Book(d, missing)).resolves.toMatchObject({ status: "existing", record: { workbookId: pending.workbookId } });
    await expect(publishV2Book(d, { ...missing, childId: REAL_CHILD })).resolves.toMatchObject({ status: "refused", reason: "not-test-family" });
    await expect(publishV2Book(d, { ...missing, childId: SECOND_CHILD })).resolves.toMatchObject({ status: "invalid" });
    await expect(publishV2Book(d, { ...missing, region: "CA" })).resolves.toMatchObject({ status: "invalid" });
    expect(d.opened()).toBe(0);
    expect(fake.calls.slice(finished).every((call) => call.startsWith("GET "))).toBe(true);
  });

  it("checks the digest of the immutable input when a pending plan is retried", async () => {
    const { store, files } = memory();
    const down = { ...store, publish: async () => { throw new Error("publish stopped"); } };
    await expect(publishV2Book(deps(down, files), request())).rejects.toThrow("publish stopped");
    const [{ inputPath }] = store.tables.allocations;
    files.files.get(inputPath)!.bytes[0] = 32;
    const retry = deps(store, files);
    await expect(publishV2Book(retry, request())).resolves.toMatchObject({ status: "failed", problems: ["the saved input does not match its allocation"] });
    expect(retry.opened()).toBe(0);
    expect(store.tables.books).toHaveLength(0);
  });

  it("refuses truncated JSON on a pending legacy reservation and resumes after restoration", async () => {
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    const d = deps(store, files);
    const next = request();
    const planned = allocationOf(next, {
      parentId: PARENT, workbookId: d.uuid(), allocatedAt: d.now().toISOString(),
      qrTokens: next.sheets.flatMap(() => [d.token(), d.token()]),
    });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const { inputPath, inputHash, workbookId, allocation } = planned.candidate;
    expect(allocation.inputDigest).toBeUndefined();
    await expect(store.allocate(planned.candidate)).resolves.toMatchObject({ status: "allocated" });
    expect(fake.memory.store.tables.books).toHaveLength(0);
    const original = structuredClone(fake.memory.store.tables.allocations);
    const truncated = planned.input.slice(0, -1);
    await files.put({ path: inputPath, contentType: "application/json", bytes: truncated });
    const stored = fake.memory.files.files.get(inputPath)!;
    const start = fake.calls.length;
    await expect(publishV2Book(d, next)).resolves.toEqual({
      status: "failed", problems: ["the saved input does not match its allocation"],
    });
    expect(stored.bytes).toEqual(truncated);
    stored.bytes = new TextEncoder().encode("{}");
    await expect(publishV2Book(d, next)).resolves.toEqual({
      status: "failed", problems: ["the saved input is not a v2 book input of format 1"],
    });
    const unavailable = new SyntaxError("saved input download unavailable");
    await expect(publishV2Book({ ...d, files: { ...files, get: async () => { throw unavailable; } } }, next))
      .rejects.toBe(unavailable);
    expect(fake.calls.slice(start).every((call) => call.startsWith("GET "))).toBe(true);
    expect(fake.memory.store.tables.allocations).toEqual(original);
    expect(fake.memory.store.tables.books).toHaveLength(0);
    expect(d.opened()).toBe(0);

    stored.bytes = planned.input;
    await expect(publishV2Book(d, next)).resolves.toMatchObject({ status: "published", record: { workbookId, inputHash, inputPath } });
    expect(fake.memory.store.tables.books).toHaveLength(1);
    expect(fake.memory.store.tables.allocations).toEqual(original);
  });

  it("builds the book before it allocates, then saves the input, uploads, and writes once (P1)", async () => {
    const { log, wrappedStore, wrappedFiles, store, files } = logged();
    const d = deps(wrappedStore, wrappedFiles);
    const renderer: JobDeps["renderer"] = async () => { log.push("build"); return fakeRenderer(); };
    const result = await publishV2Book({ ...d, renderer }, request());
    expect(result.status).toBe("published");
    const firstPng = log.indexOf("files.put:image/png");
    expect(log.slice(0, 10)).toEqual(["store.family", "store.findAllocation", "store.history", "build", "store.allocate", "store.findByInputHash",
      "files.get", "store.findAllocation", "files.put:application/json", "store.family"]);
    expect(log[10]).toBe("files.put:application/pdf");
    expect(firstPng).toBe(11);
    expect(log.at(-1)).toBe("store.publish");
    expect(log.filter((l) => l === "store.publish")).toHaveLength(1);
    // Every file is in the family's folder of this workbook, named by its hash.
    const { workbookId, inputHash } = store.tables.allocations[0];
    expect([...files.files.keys()].every((p) => p.startsWith(`${PARENT}/${workbookId}/`))).toBe(true);
    expect(files.files.has(`${PARENT}/${workbookId}/${inputHash}.json`)).toBe(true);
    expect(files.files.size).toBe(1 + 1 + 8);
  });

  it.each(["compact", "legacy"] as const)("reserves nothing and saves nothing when the drawing of a %s book fails a check (P1)", async (historyWriter) => {
    const { store, files } = memory();
    const refused = await publishV2Book(deps(store, files, { historyWriter, renderer: async () => brokenDrawing() }), request());
    expect(refused.status).toBe("failed");
    expect(store.tables.allocations).toHaveLength(0);
    expect(store.tables.books).toHaveLength(0);
    expect(files.files.size).toBe(0);
    // The key and the attempts stay free for the corrected book.
    const d = deps(store, files, { seed: "b", historyWriter });
    await expect(publishV2Book(d, request())).resolves.toMatchObject({ status: "published" });
    expect(d.opened()).toBe(1);
    expect(store.tables.allocations).toHaveLength(1);
  });

  it("reserves nothing when the repeat check refuses the questions of the next book (P1)", async () => {
    const rewrites = (id: string) => ({ template: "fraction-rewrite-singles-2x6", instruction: "Write each missing numerator.",
      rows: [{ id, shape: "frac.rewrite", items: 12, limits: { bottom: { min: 2, max: 10 }, target: { min: 4, max: 20 }, mode: "one", practice: "expand-simplest" } }] });
    const sums = (id: string) => ({ template: "fractions-1x8", instruction: "Work out each answer.", rowOrder: "authored",
      rows: [{ id, shape: "frac.add", items: 8, limits: { bottom: { min: 2, max: 11 }, whole: { min: 1, max: 9 }, common: { min: 5, max: 11 }, left: "fraction", right: "fraction", relation: "equal", regroup: "any", reduction: "any", pairs: "any" } }] });
    const snapshot = { format: 1, id: "invented-rewrites", level: { id: "level-5", name: "5", contentRules: "source-content-v1" },
      topics: [{ id: "sums", code: "5-2", title: "Sums", sheets: ["sums"] }, { id: "rewrites", code: "5-4", title: "Rewrites", sheets: ["rewrites"] }],
      sheets: [{ id: "sums", firstPage: 21, front: sums("a"), back: sums("b") }, { id: "rewrites", firstPage: 61, front: rewrites("a"), back: rewrites("b") }] };
    const book = (attempt: number) => request({ requestKey: `invented-rewrite-${attempt}`, snapshot, region: undefined, pagesPerDay: 4,
      sheets: ["sums", "rewrites"].map((sheetId, i) => ({ sheetId, attempt, day: 1, startsDay: i === 0, reason: attempt === 1 ? "new" : "repeat" })) });
    const { store, files } = memory();
    await expect(publishV2Book(deps(store, files), book(1))).resolves.toMatchObject({ status: "published" });
    const before = [...files.files.keys()];
    // The plan of a book and its repeat check decide with the same rules, so only a fault can make them differ: the check is given one.
    repeatFault.rule = "better complete question assignment";
    const refused = await publishV2Book(deps(store, files, { seed: "b" }), book(2)).finally(() => { repeatFault.rule = null; });
    // The planner accepts this repeat, and the check of the finished book refuses it.
    expect(refused).toMatchObject({ status: "failed", problems: expect.arrayContaining([expect.stringContaining("better complete question assignment")]) });
    expect(store.tables.allocations).toHaveLength(1);
    expect([...files.files.keys()]).toEqual(before);
    await expect(publishV2Book(deps(store, files, { seed: "b" }), book(2))).resolves.toMatchObject({ status: "published" });
  });

  it("gives the next workbook number of the child and records each count, byte and time", async () => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request());
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    const { record } = result;
    expect(store.tables.allocations[0].workbookNumber).toBe(3);
    expect(record).toMatchObject({ httpStatus: 201, status: "published", counts: { pages: 8, questions: 78, itemAnswers: 78, sheets: 4, timeLogs: 2 } });
    expect(record.bytes.pdf + record.bytes.images + record.bytes.input).toBe(record.bytes.total);
    const t = record.timingMs;
    expect(t.allocate + t.build + t.upload + t.publish + t.overhead).toBe(t.total);
    expect(Object.values(t).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
  });

  it("keeps the sums of the record whatever the clock gives (property)", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.double({ min: 0, max: 5000, noNaN: true }), { minLength: 40, maxLength: 40 }), async (steps) => {
      const { store, files } = memory();
      let t = 0;
      let i = 0;
      const d = { ...deps(store, files), clock: () => (t += steps[i++ % steps.length]) };
      const result = await publishV2Book(d, request({ sheets: request().sheets.slice(0, 2) }));
      if (result.status !== "published") return false;
      const { timingMs: x, bytes: b } = result.record;
      return x.allocate + x.build + x.upload + x.publish + x.overhead === x.total && x.overhead >= 0 && b.pdf + b.images + b.input === b.total;
    }), { numRuns: 15, seed: 141 });
  });

  it("builds nothing and writes nothing new on a second run of the same request (P2)", async () => {
    const { store, files } = memory();
    const first = await publishV2Book(deps(store, files), request());
    const d = deps(store, files, { seed: "b" });
    const failingFiles = { ...files, put: async () => { throw new Error("storage outage"); } };
    const second = await publishV2Book({ ...d, files: failingFiles }, request());
    if (first.status !== "published" || second.status !== "existing") throw new Error(JSON.stringify([first.status, second.status]));
    expect(second.record.workbookId).toBe(first.record.workbookId);
    expect(second.record.printedRevision).toBe(first.record.printedRevision);
    expect(second.record.httpStatus).toBe(200);
    expect(second.record.bytes).toEqual({ pdf: 0, images: 0, input: 0, total: 0 });
    expect(d.opened()).toBe(0);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(1);
    expect(files.files.size).toBe(10);
  });

  it("refuses to upload built files if test-family status is removed during the build", async () => {
    const { store, files } = memory();
    let familyCalls = 0;
    const revokingStore: V2PublishStore = {
      ...store,
      family: async (childId) => (++familyCalls === 1 ? store.family(childId) : { status: "not-test" }),
    };
    const result = await publishV2Book(deps(revokingStore, files), request());
    expect(result).toMatchObject({ status: "refused", reason: "not-test-family" });
    // Only the pre-build input file was written; neither the PDF nor any page PNG was uploaded.
    expect([...files.files.keys()].every((p) => p.endsWith(".json"))).toBe(true);
    expect(store.tables.books).toHaveLength(0);
  });

  it("stops launching new uploads and waits for in-flight uploads before rejecting", async () => {
    const { store, files } = memory();
    let active = 0;
    let calls = 0;
    const flakyFiles = {
      get: files.get,
      put: async (file: Parameters<typeof files.put>[0]) => {
        if (file.contentType === "application/json") return files.put(file);
        const n = ++calls;
        active++;
        await new Promise((r) => setTimeout(r, n === 1 ? 5 : 20));
        active--;
        if (n === 1) throw new Error("upload failed");
        return files.put(file);
      },
    };
    await expect(publishV2Book(deps(store, flakyFiles), request())).rejects.toThrow("upload failed");
    expect(active).toBe(0);
    expect(calls).toBeLessThan(9);
  });

  it("builds again after a run that stopped before its write, with the same ids and tokens", async () => {
    const { store, files } = memory();
    const failing: V2PublishStore = { ...store, publish: async () => { throw new Error("the function stopped"); }, findByInputHash: store.findByInputHash };
    await expect(publishV2Book(deps(failing, files), request())).rejects.toThrow("the function stopped");
    const result = await publishV2Book(deps(store, files, { seed: "c" }), request());
    if (result.status !== "published") throw new Error(result.status);
    expect(result.record.workbookId).toBe(store.tables.allocations[0].workbookId);
    expect(store.tables.books[0].payload.pages.map((p) => p.qrToken)).toEqual(store.tables.allocations[0].allocation.qrTokens);
  });

  it("saves the repeat reason and refuses to change it on a retry", async () => {
    const { store, files } = memory();
    const sheets = request().sheets.map((s, i) => i === 0 ? { ...s, attempt: 2, reason: "unscanned" as const } : s);
    const first = await publishV2Book(deps(store, files), request({ sheets }));
    expect(first.status).toBe("published");
    expect(store.tables.books[0].payload.sheets[0].reason).toBe("unscanned");
    const changed = sheets.map((s, i) => i === 0 ? { ...s, reason: "repeat" as const } : s);
    const retry = await publishV2Book(deps(store, files, { seed: "d" }), request({ sheets: changed }));
    expect(retry).toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
  });

  it("refuses a request key that was used for another book", async () => {
    const { store, files } = memory();
    await publishV2Book(deps(store, files), request());
    const other = await publishV2Book(deps(store, files, { seed: "d" }), request({ region: "CA" }));
    expect(other).toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
    expect(store.tables.books).toHaveLength(1);
  });

  it("refuses a retry that changes the pages per day of the same sheets", async () => {
    const { store, files } = memory();
    const sheets = request().sheets.slice(0, 2).map((sheet, i) => ({ ...sheet, startsDay: i === 0, day: 1 }));
    expect(await publishV2Book(deps(store, files), request({ sheets, pagesPerDay: 2 }))).toMatchObject({ status: "published" });
    const retry = deps(store, files, { seed: "d" });
    expect(await publishV2Book(retry, request({ sheets, pagesPerDay: 2 }))).toMatchObject({ status: "existing" });
    expect(await publishV2Book(retry, request({ sheets, pagesPerDay: 4 }))).toEqual({
      status: "invalid", problems: ["the request key was used for another book"],
    });
  });

  it("returns an already published book when its old sheet order fails the new preflight", async () => {
    const { store, files } = memory();
    const first = deps(store, files);
    const good = request();
    const legacy = request({ sheets: good.sheets.map((sheet, i) => ({ ...good.sheets[[1, 0, 2, 3][i]], day: sheet.day, startsDay: sheet.startsDay })) });
    const workbookId = first.uuid();
    const qrTokens = Array.from({ length: good.sheets.length * 2 }, () => first.token());
    const planned = allocationOf(good, { parentId: PARENT, workbookId, qrTokens, allocatedAt: first.now().toISOString() });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const book = bookInput(legacy, workbookId, qrTokens);
    const built = await buildBook({ snapshot: legacy.snapshot, book }, fakeRenderer(), PART_OF_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const inputHash = built.record.inputHash;
    const allocation = await store.allocate({
      ...planned.candidate, inputHash, inputPath: `${PARENT}/${workbookId}/${inputHash}.json`,
      allocation: { ...planned.candidate.allocation, book },
    });
    if (allocation.status !== "allocated") throw new Error(allocation.status);
    const retry = deps(store, files, { seed: "d" });
    expect(await publishV2Book(retry, legacy)).toMatchObject({ status: "invalid", problems: [expect.stringContaining("later in the level")] });
    const stored = await store.publish(writeBook(built, allocation).payload);
    expect(stored.status).toBe("published");
    expect(await publishV2Book(retry, legacy)).toMatchObject({ status: "existing", record: { workbookId, inputHash } });
    expect(await publishV2Book(retry, { ...legacy, scenario: "sports" })).toMatchObject({ status: "invalid" });
    expect(store.tables.allocations).toHaveLength(1);
    expect(files.files.size).toBe(0);
    expect(retry.opened()).toBe(0);
  });

  it.each([
    ["a child of a family that is not a test family", REAL_CHILD, "not-test-family"],
    ["a child that is not known", "66666666-6666-4666-8666-666666666666", "unknown-child"],
  ])("refuses %s, with no row, no file and no build (M2)", async (_case, childId, reason) => {
    const { store, files } = memory();
    const d = deps(store, files);
    const result = await publishV2Book(d, request({ childId }));
    expect(result).toMatchObject({ status: "refused", reason });
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
    expect(d.opened()).toBe(0);
  });

  it.each([1, 2] as const)("publishes and reopens volume %i of an odd-pace schedule", async part => {
    // 13 pages x 10 days gives 65 sheets plus one binding sheet. Day 5 ends exactly at the cut.
    const lengths = part === 1 ? [6, 7, 6, 7, 6] : [7, 6, 7, 6, 8];
    const order = FULL_BOOK_SNAPSHOT.topics.flatMap(topic => topic.sheets);
    let index = 0;
    const sheets = lengths.flatMap((n, day) => Array.from({ length: n }, (_, i) => ({
      sheetId: order[index++], attempt: 1, startsDay: i === 0, day: day + 1,
    })));
    const { store, files } = memory();
    const asked = request({ snapshot: FULL_BOOK_SNAPSHOT, pagesPerDay: 13, volume: { days: 10, part }, sheets });
    const result = await publishV2Book(deps(store, files), asked);
    expect(result).toMatchObject({ status: "published" });
    const allocation = store.tables.allocations[0];
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode((await files.get(allocation.inputPath))!)));
    expect(saved).toMatchObject({ checks: { book: "whole", pagesPerDay: 13, volume: asked.volume } });
  });

  it.each<[string, Parameters<typeof request>[0], number]>([
    // At 2 pages a day, days of 1, 1 and 2 sheets: the last day takes one more sheet so that the book has an even number.
    ["a last day with one more sheet", { sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i < 3, day: Math.min(i, 2) + 1 })) }, 2],
    // A book of one day: 1 sheet a day and one more, which only the pages a day that the request sets can say.
    ["a book of one day with one more sheet", { pagesPerDay: 2, sheets: request().sheets.slice(0, 2).map((s, i) => ({ ...s, startsDay: i === 0, day: 1 })) }, 2],
  ])("publishes %s, and saves the pages a day of the request", async (_case, change, pagesPerDay) => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request(change));
    expect(result.status).toBe("published");
    expect(store.tables.allocations.map((a) => a.allocation.pagesPerDay)).toEqual([pagesPerDay]);
    expect(store.tables.books.map((b) => b.payload.workbook.pagesPerDay)).toEqual([pagesPerDay]);
  });

  it("publishes a book that ends its level on a short last day, and saves it as a whole book of its pages a day", async () => {
    // 8 pages a day from topic 18: 7 days of 4 sheets and a last day of 2, the last sheet of the level.
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), lateRequest(lateStartQueue(18), [4, 4, 4, 4, 4, 4, 4, 2], 8));
    expect(result.status === "published" ? [] : result).toEqual([]);
    expect(store.tables.allocations.map((a) => a.allocation.days)).toEqual([[1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7, 8, 8]]);
    const saved = JSON.parse(new TextDecoder().decode((await files.get(store.tables.allocations[0].inputPath))!)) as { checks: unknown };
    expect(canonicalJson(saved.checks)).toBe('{"book":"whole","pagesPerDay":8}');
  });

  it("refuses a short last day before anything is written when the book does not end its level", async () => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), lateRequest(lateStartQueue(18, 19), [3, 3, 3, 3, 3, 3, 2], 6));
    expect(result).toEqual({ status: "invalid", problems: [expect.stringMatching(/^day 7 has 2 sheets, and at 6 pages a day this day needs 3/)] });
    // The publish allocation holds the same rule: the same days are a book only on the last 20 sheets of the level.
    const source = { workbookId: "book-1", qrTokens: Array.from({ length: 40 }, (_, i) => `token${String(i).padStart(19, "0")}`), allocatedAt: "2026-12-03T00:00:00.000Z", parentId: PARENT };
    expect(allocationOf(lateRequest(lateStartQueue(18, 19), [3, 3, 3, 3, 3, 3, 2], 6), source)).toEqual({ ok: false, problems: [expect.stringMatching(/^day 7 has 2 sheets/)] });
    expect(allocationOf(lateRequest(lateStartQueue(19), [3, 3, 3, 3, 3, 3, 2], 6), source)).toMatchObject({ ok: true, candidate: { allocation: { pagesPerDay: 6 } } });
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("allocates a repeat and the practice-only last sheet of a book that ends its level on a short day (UNI-328)", () => {
    const practice = (sheets: { sheetId: string; attempt: number; reason: "repeat" | "practice" }[], pagesPerDay = 6) => request({
      requestKey: "test-practice-0001", snapshot: lateStartSnapshot(), pagesPerDay, region: undefined,
      sheets: sheets.map((s, i) => ({ ...s, day: 1, startsDay: i === 0 })),
    });
    const source = { workbookId: "book-2", qrTokens: Array.from({ length: 4 }, (_, i) => `token${String(i).padStart(19, "0")}`), allocatedAt: "2026-12-13T00:00:00.000Z", parentId: PARENT };
    const made = allocationOf(practice([{ sheetId: "topic-20-sheet-3", attempt: 2, reason: "repeat" }, { sheetId: "topic-20-sheet-10", attempt: 2, reason: "practice" }]), source);
    expect(made).toMatchObject({ ok: true, candidate: { allocation: { pagesPerDay: 6, reasons: ["repeat", "practice"], days: [1, 1] } } });
    expect(made.ok && made.candidate.allocation.book.sheets.map((s) => s.practice)).toEqual([undefined, true]);
    // A practice-only sheet only evens a book that ends its level: it is the last sheet (here on a whole day of 4 pages,
    // so that only this rule refuses it), never attempt 1.
    expect(allocationOf(practice([{ sheetId: "topic-20-sheet-10", attempt: 2, reason: "practice" }, { sheetId: "topic-20-sheet-3", attempt: 2, reason: "repeat" }], 4), source))
      .toEqual({ ok: false, problems: [expect.stringMatching(/a practice-only sheet must be the last sheet of the book/)] });
    expect(allocationOf(practice([{ sheetId: "topic-20-sheet-3", attempt: 2, reason: "repeat" }, { sheetId: "topic-20-sheet-10", attempt: 1, reason: "practice" }]), source))
      .toEqual({ ok: false, problems: ["sheet 2: the queue reason does not match the attempt"] });
  });

  it.each([
    ["a request key that is too short", { requestKey: "short" }, /request key/],
    ["a repeat without a queue reason", { sheets: request().sheets.map((s, i) => i === 0 ? { ...s, attempt: 2 } : s) }, /queue reason/],
    ["pages that are not a multiple of 4", { sheets: request().sheets.slice(0, 3) }, /multiple of 4/],
    ["a day that does not start with its first sheet", { sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i === 1 })) }, /each day starts/],
    ["a sheet the snapshot does not have", { sheets: request().sheets.map((s, i) => (i === 0 ? { ...s, sheetId: "no-such-sheet" } : s)) }, /no sheet/],
    // 60 sheets are 120 pages, and with the 4 of the cover 124: more than a book has.
    ["more than 120 pages with the cover", { sheets: Array.from({ length: 30 }, (_, d) => request().sheets.slice(0, 2).map((s, i) => ({ ...s, startsDay: i === 0, day: d + 1 }))).flat() }, /the pages of a book and the 4 of its cover are a multiple of 4, up to 120, and this book has 124/],
    ["a middle day with more sheets than the pages a day set for the book", { pagesPerDay: 2, sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i === 0 || i === 2, day: i < 2 ? 1 : 2 })) }, /^day 1 has 2 sheets, and at 2 pages a day this day needs 1 \(the last day may have one more/m],
    ["pages a day beyond the database limit", { pagesPerDay: 21 }, /pages a day is a whole number from 2 to 20, and this book has 21/],
    ["new sheets out of the level order", { sheets: request().sheets.map((s, i, all) => ({ ...all[[1, 0, 2, 3][i]], startsDay: s.startsDay, day: s.day })) }, /^Level check, sheet "times-facts", page 1, slot "page": this new sheet comes after a new sheet that is later in the level\.$/m],
  ])("refuses %s before anything is written", async (_case, change, problem) => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request(change));
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.problems.join("\n")).toMatch(problem);
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });
});

/** The frozen scan-progress book of a published payload, delivered on `deliveredAt`: the rows publish_v2_workbook writes. */
function scanBook(payload: PublishPayload, deliveredAt: string): ScanProgressBook {
  const rows = rowsOf(payload, PARENT), w = payload.workbook;
  const pages = rows.workbook_pages.map((p) => ({ id: String(p.id), number: Number(p.page_number), type: String(p.page_type),
    dayLabel: p.day_label as string | null, questions: rows.workbook_questions.filter((q) => q.page_id === p.id) }));
  return { workbookId: w.id, parentId: PARENT, childId: w.childId, number: w.number, printedRevision: String(w.printedRevision), manifest: w.printManifest, pages,
    delivery: { workbookId: w.id, parentId: PARENT, childId: w.childId, number: w.number, deliveredAt, localTime: deliveredAt.slice(0, 16),
      timeZone: "America/Vancouver", recordedAt: deliveredAt, actorId: "admin", auditId: 1 } };
}

describe("a book shorter than 7 days (UNI-327)", () => {
  it("is published, scanned, and followed by a next book planned on its last day", async () => {
    const { store, files } = memory();
    expect(await publishV2Book(deps(store, files), request())).toMatchObject({ status: "published" });
    const payload = store.tables.books[0].payload;
    expect(payload.workbook.printManifest).toMatchObject({ snapshotDay: 2, days: [{ day: 1 }, { day: 2 }] });

    const now = Date.parse("2026-12-03T18:00:00Z"), book = scanBook(payload, "2026-12-01T17:00:00.000Z");
    const receipt = (page: number): AcceptedScanReceipt => ({ id: `receipt-${page}`, status: "accepted", parentId: PARENT, childId: book.childId,
      workbookId: book.workbookId, printedRevision: book.printedRevision, pageId: book.pages[page - 1].id, photoRevision: `photo-${page}`, acceptedAt: "2026-12-03T17:00:00Z" });
    const [firstDay, lastDay] = [1, 2].map((n) => book.manifest.days.find((d) => d.day === n)!.pages);
    expect(firstDay).toHaveLength(4);
    expect(workbookScanProgress({ book, receipts: firstDay.map(receipt), now })).toMatchObject({ status: "available", day7Ready: false, candidate: null });
    const scanned = workbookScanProgress({ book, receipts: [...firstDay, ...lastDay].map(receipt), now });
    expect(scanned).toMatchObject({ status: "available", day7Ready: true, candidate: "day7_scanned" });

    const snapshot = validateSnapshot(structuredClone(request().snapshot));
    if (!snapshot.ok) throw new Error(snapshot.problems.join("\n"));
    const issued = payload.sheets.map((s) => ({ bookId: book.workbookId, bookNumber: book.number, sheetId: s.sheetId, attempt: s.attempt, pages: [s.frontPageNumber, s.backPageNumber] as [number, number] }));
    const at = position({ childId: CHILD }, issued, [...firstDay, ...lastDay].map((pageNumber) => ({ bookId: book.workbookId, pageNumber })), [], snapshot.snapshot);
    if (!at.ok) throw new Error(at.problems.join("\n"));
    const qrTokens = Array.from({ length: 8 }, (_, i) => `https://unicalearning.com/tutor/p/next-${i + 1}`);
    const next = planNextBook({ bookId: "next-book", childId: CHILD, snapshot: snapshot.snapshot, position: at, pagesPerDay: 4, days: 2, qrTokens });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    const printed = new Set(payload.sheets.map((s) => s.sheetId));
    expect(next.sheets.map((s) => s.sheetId)).toEqual(levelOrder(snapshot.snapshot).map((s) => s.id).filter((id) => !printed.has(id)).slice(0, 4));

    let day = 0;
    const sheets = next.request.sheets.map((s) => ({ sheetId: s.sheetId, attempt: s.attempt, startsDay: s.startsDay === true, day: s.startsDay ? ++day : day }));
    expect(await publishV2Book(deps(store, files, { seed: "b" }), request({ requestKey: "test-book-0002", sheets }))).toMatchObject({ status: "published" });
    const second = store.tables.books[1].payload;
    expect(second.workbook.printManifest).toMatchObject({ snapshotDay: 2 });
    expect(second.workbook.number).toBe(book.number + 1);
    expect(second.sheets.map((s) => s.sheetId)).toEqual(next.sheets.map((s) => s.sheetId));
  });
});

const pageEstimate = (days: readonly ReadPracticeDay[]) => days.reduce((sum, d) => sum + d.minutes, 0) / days.reduce((sum, d) => sum + d.pages, 0);
const levelConfig = { pagesPerDay: 4, minutesPerPage: 2, masteryPercent: 90, days: 2 };

function pacedRequest(change: Partial<PacedPublishRequest> = {}): PacedPublishRequest {
  const queue = FULL_BOOK_SNAPSHOT.topics.flatMap((topic) => topic.sheets.map((sheetId) => ({ sheetId, attempt: 1, reason: "new" as const })));
  return {
    requestKey: "paced-book-001", childId: CHILD, snapshot: structuredClone(FULL_BOOK_SNAPSHOT), levelConfig,
    position: { ok: true, childId: CHILD, queue, done: [], assumedPassed: [], teamNotices: [], mayaNudges: [] },
    minimumReadDays: 2, estimateMinutesPerPage: pageEstimate, ...change,
  };
}

function issuedBook(number: number, days: { pages: number; minutes: number | null; state?: string }[] = [], change: Partial<IssuedBookFixture> = {}): IssuedBookFixture {
  const { child_id = CHILD, parent_id = PARENT } = change;
  const id = `issued-${number}`;
  const book: IssuedBookFixture = {
    number, id, generator: "v2", child_id, parent_id, status: "shipped", pages_per_day: 12,
    times: [], pages: [], sheets: [],
  };
  const manifestDays: { day: number; pages: number[] }[] = [];
  let page = 1;
  for (const [index, { pages, minutes, state = "read" }] of days.entries()) {
    const day = index + 1;
    const firstSheet = `${id}-sheet-${page}`;
    manifestDays.push({ day, pages: Array.from({ length: pages }, (_, i) => page + i) });
    book.times.push({ day, first_sheet_id: firstSheet, page_id: `page-${page}`, reading_state: state, minutes, child_id, parent_id });
    for (let i = 0; i < pages; i++, page++) {
      const front = i % 2 === 0;
      const sheetId = `${id}-sheet-${front ? page : page - 1}`;
      if (front) book.sheets!.push({ day, sheet_id: sheetId, attempt: 1, front_page_number: page, back_page_number: page + 1, starts_day: i === 0, child_id, parent_id });
      const image = { width: 612, height: 792 };
      book.pages.push({
        id: `page-${page}`, page_number: page, day_label: `Day ${day}`, page_type: "practice", image_width: image.width, image_height: image.height,
        print_contract: {
          version: PRINT_CONTRACT_VERSION, workbookId: id, page, day, pageOfDay: i + 1, label: `${sheetId}/1/${front ? "front" : "back"}`,
          coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image, scale: { x: 1, y: 1 } },
          marks: { anchor: "outer-corner", order: SCAN_MARKS, points: { tl: { x: 1, y: 1 }, tr: { x: 610, y: 1 }, br: { x: 610, y: 790 }, bl: { x: 1, y: 790 } } },
          fingerprints: { content: "test", image: "a".repeat(64) },
        },
      });
    }
  }
  return { ...book, print_manifest: { version: SCAN_MANIFEST_VERSION, days: manifestDays }, ...change };
}

/** Seven days at 17 pages a day: 60 sheets, cut after sheet 30 into two physical books. */
function splitPaceRequest(): PacedPublishRequest {
  const extra = FULL_BOOK_SNAPSHOT.sheets.slice(0, 4).map((sheet, i) => ({
    ...sheet, id: `extra-${sheet.id}`, firstPage: (FULL_BOOK_SNAPSHOT.sheets.length + i) * 2 + 1,
  }));
  const snapshot = {
    ...FULL_BOOK_SNAPSHOT, id: "invented-level-3-split",
    sheets: [...FULL_BOOK_SNAPSHOT.sheets, ...extra],
    topics: [...FULL_BOOK_SNAPSHOT.topics, {
      id: "split-practice", code: `3-${FULL_BOOK_SNAPSHOT.topics.length + 1}`, title: "More practice", sheets: extra.map(s => s.id),
    }],
  };
  const where = pacedRequest().position;
  return pacedRequest({
    snapshot, position: { ...where, queue: [...where.queue, ...extra.map(s => ({ sheetId: s.id, attempt: 1, reason: "new" as const }))] },
    levelConfig: { ...levelConfig, pagesPerDay: 9, days: 7 },
    paceChoice: { choice: "more", range: { min: 8, max: 10 } },
    secondRequestKey: "paced-book-next-volume",
    minimumReadDays: 1,
  });
}

/** A reservation of another request, with no input file. */
function holding(requestKey: string, sheets: { sheetId: string; attempt: number }[]): AllocationCandidate {
  const workbookId = crypto.randomUUID();
  const inputHash = sha256(workbookId);
  return {
    childId: CHILD, workbookId, requestKey, inputHash, inputPath: `${PARENT}/${workbookId}/${inputHash}.json`, allocatedAt: "2026-12-03T10:00:00.000Z",
    allocation: {
      format: 1, snapshotId: "held", snapshotHash: "b".repeat(64), levels: [3], pagesPerDay: 2, days: sheets.map(() => 1), qrTokens: [],
      book: { bookId: workbookId, childId: CHILD, sheets: sheets.map(({ sheetId, attempt }) => ({ sheetId, attempt, startsDay: true, qr: { front: "f", back: "b" } })) },
    },
  };
}

/** A writer from before pair reservation: it reserved the first volume alone and stopped before the second. */
function olderWriter<T extends V2PublishStore>(store: T, secondKey: string): T {
  let interrupt = true;
  return {
    ...store,
    allocatePair: async (first) => {
      const alone = await store.allocate(first);
      return alone.status === "refused" ? alone : { status: "existing", first: alone };
    },
    allocate: async (candidate) => {
      if (interrupt && candidate.requestKey === secondKey) {
        interrupt = false;
        throw new Error("interrupted before the second reservation");
      }
      return store.allocate(candidate);
    },
  };
}

describe("a paced book through the publish job", () => {
  it("plans a paced book that ends its level on a short last day, and refuses a short last day that does not end it", async () => {
    // 6 pages a day for 7 days asks for 21 sheets; the 20 sheets from topic 19 end the level on a day of 2.
    const late = (queue: ReturnType<typeof lateStartQueue>) => pacedRequest({
      snapshot: lateStartSnapshot(), position: { ...pacedRequest().position, queue }, levelConfig: { ...levelConfig, pagesPerDay: 6, days: 7 },
    });
    const noHistory = async (): Promise<PaceHistory> => ({ priorPaces: [], readDays: [] });
    const ends = memory();
    expect(await publishV2Book(deps({ ...ends.store, paceHistory: noHistory }, ends.files), late(lateStartQueue(19)))).toMatchObject({ status: "published" });
    expect(ends.store.tables.allocations.map((a) => a.allocation.days)).toEqual([[1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7]]);
    const short = memory();
    expect(await publishV2Book(deps({ ...short.store, paceHistory: noHistory }, short.files), late(lateStartQueue(18, 19))))
      .toEqual({ status: "invalid", problems: [expect.stringMatching(/^Day 7 of the book has 2 sheets, and at 6 pages a day this day needs 3 sheets/)] });
    expect(short.store.tables.allocations).toHaveLength(0);
  });

  describe("a book of the last repeats of a level", () => {
    const repeats = lateStartQueue(18).filter((_, i) => i % 5 === 2).map(({ sheetId }) => ({ sheetId, attempt: 2, reason: "repeat" as const }));
    const paced = (pagesPerDay = 9) => pacedRequest({
      snapshot: lateStartSnapshot(), position: { ...pacedRequest().position, queue: repeats }, levelConfig: { ...levelConfig, pagesPerDay, days: 7 },
    });
    const history = (priorPaces: number[]) => async (): Promise<PaceHistory> => ({ priorPaces, readDays: [] });

    it("is published on a short last day, and an interrupted one is published from its reservation", async () => {
      const { store, files } = memory();
      const { requestKey, childId } = paced();
      let interrupts = 2;
      const stops = { ...store, paceHistory: history([]), publish: async (payload: PublishPayload) => {
        if (interrupts-- > 0) throw new Error("interrupted");
        return store.publish(payload);
      } };
      await expect(publishV2Book(deps(stops, files), paced())).rejects.toThrow("interrupted");
      expect(store.tables.allocations.map((a) => a.allocation.days)).toEqual([[1, 1, 1, 1, 2, 2]]);
      expect(await resumeV2Book(deps(stops, files, { seed: "b" }), { requestKey, childId, secondRequestKey: "no-second-book" }, lateStartSnapshot())).toMatchObject({ status: "published" });
      expect(await publishV2Book(deps(stops, files, { seed: "c" }), paced())).toMatchObject({ status: "existing" });
    });

    it("keeps an earlier pace whose days all fit", async () => {
      const { store, files } = memory();
      expect(await publishV2Book(deps({ ...store, paceHistory: history([9, 12]) }, files), paced())).toMatchObject({ status: "published" });
      expect(store.tables.allocations.map((a) => [a.allocation.pagesPerDay, a.allocation.days])).toEqual([[12, [1, 1, 1, 1, 1, 1]]]);
    });

    it("is refused before anything is reserved when no queue shows that nothing else is left", async () => {
      const { store, files } = memory();
      const direct = request({ requestKey: "test-repeats-0001", snapshot: lateStartSnapshot(), pagesPerDay: 9, region: undefined,
        sheets: repeats.map((s, i) => ({ ...s, day: i < 4 ? 1 : 2, startsDay: i % 4 === 0 })) });
      expect(await publishV2Book(deps(store, files), direct)).toEqual({ status: "invalid", problems: [expect.stringMatching(/^day 2 has 2 sheets, and at 9 pages a day this day needs 5/)] });
      expect(store.tables.allocations).toHaveLength(0);
    });
  });

  it("plans one short book that ends the level when a schedule too long for one book has few sheets left", async () => {
    // 12 pages a day for 10 days asks for 60 sheets, more than one book holds; the 4 sheets left end the level.
    const ending = (secondRequestKey?: string) => pacedRequest({
      snapshot: lateStartSnapshot(), position: { ...pacedRequest().position, queue: lateStartQueue(20).slice(-4) },
      levelConfig: { ...levelConfig, pagesPerDay: 12, days: 10 }, ...(secondRequestKey && { secondRequestKey }),
    });
    const noHistory = async (): Promise<PaceHistory> => ({ priorPaces: [], readDays: [] });
    for (const second of [undefined, "paced-book-002"]) {
      const { store, files } = memory();
      const result = await publishV2Book(deps({ ...store, paceHistory: noHistory }, files), ending(second));
      expect(result, String(second)).toMatchObject({ status: "published" });
      expect(result, String(second)).not.toHaveProperty("secondVolume");
      expect(store.tables.allocations.map((a) => [a.allocation.days, a.allocation.volume]), String(second)).toEqual([[[1, 1, 1, 1], undefined]]);
      expect(store.tables.books.map((b) => b.payload.sheets.map((s) => s.sheetId)), String(second)).toEqual([lateStartQueue(20).slice(-4).map((s) => s.sheetId)]);
    }
    // 4 sheets that do not end the level are still a two-book schedule, which the queue cannot fill.
    const { store, files } = memory();
    const middle = { ...ending("paced-book-002"), position: { ...pacedRequest().position, queue: lateStartQueue(19, 19).slice(0, 4) } };
    expect(await publishV2Book(deps({ ...store, paceHistory: noHistory }, files), middle)).toMatchObject({ status: "invalid" });
    expect(store.tables.allocations).toHaveLength(0);
  });

  it.each(["legacy", "compact"] as const)("keeps one parent adjustment for both volumes when an older %s writer stopped before the second reservation", async historyWriter => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }));
    const pacedStore = olderWriter({ ...store, paceHistory }, req.secondRequestKey!);
    await expect(publishV2Book(deps(pacedStore, files, { historyWriter }), req)).rejects.toThrow("interrupted before the second reservation");
    expect(store.tables.books).toHaveLength(1);
    expect(store.tables.allocations).toHaveLength(1);
    const first = store.tables.allocations[0];
    paceHistory.mockRejectedValue(new Error("a retry must use the saved pace"));
    const resumed = await publishV2Book(deps(pacedStore, files, { seed: "b", historyWriter }), req);
    expect(resumed).toMatchObject({ status: "existing", record: { workbookId: first.workbookId }, secondVolume: { status: "published" } });
    expect(store.tables.books.map(b => b.payload.workbook.pagesPerDay)).toEqual([17, 17]);
    expect(store.tables.allocations.map(a => a.allocation.volume)).toEqual([{ days: 7, part: 1 }, { days: 7, part: 2 }]);
    expect(store.tables.allocations.map(a => a.allocation.paceRequestHash)).toEqual([first.allocation.paceRequestHash, first.allocation.paceRequestHash]);
    expect(store.tables.books.map(b => b.payload.sheets.length)).toEqual([30, 30]);
    expect(store.tables.books.flatMap(b => b.payload.sheets.map(s => s.sheetId))).toEqual(req.position.queue.slice(0, 60).map(s => s.sheetId));
    expect(store.tables.books.map(b => b.payload.timeLogs.map(t => t.pageNumber))).toEqual([[1, 17, 35, 51], [1, 9, 25, 43]]);
    expect(new Set(store.tables.allocations.flatMap(a => a.allocation.qrTokens)).size).toBe(120);
    for (const [i, allocation] of store.tables.allocations.entries()) {
      const raw = JSON.parse(new TextDecoder().decode((await files.get(allocation.inputPath))!));
      expect(readSavedInput(raw)).toMatchObject({ checks: wholeBook(17, { days: 7, part: i === 0 ? 1 : 2 }) });
    }
    const retry = deps(pacedStore, files, { seed: "c", historyWriter });
    expect(await publishV2Book(retry, req)).toMatchObject({ status: "existing", secondVolume: { status: "existing" } });
    expect(await publishV2Book(retry, { ...req, paceChoice: { ...req.paceChoice!, choice: "fewer" } })).toMatchObject({ status: "invalid" });
    expect(await publishV2Book(retry, { ...req, secondRequestKey: "another-volume-key" })).toMatchObject({ status: "invalid" });
    expect(retry.opened()).toBe(0);
    expect(paceHistory).toHaveBeenCalledTimes(1);
  });

  it.each(["legacy", "compact"] as const)("resumes the reserved second volume after its %s publish is interrupted", async historyWriter => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }));
    let interrupts = 2;
    const pacedStore = { ...store, paceHistory, publish: async (payload: PublishPayload) => {
      if (interrupts > 0 && store.tables.books.length === 1) {
        interrupts -= 1;
        throw new Error("interrupted before the second write");
      }
      return store.publish(payload);
    } };
    await expect(publishV2Book(deps(pacedStore, files, { historyWriter }), req)).rejects.toThrow("interrupted before the second write");
    const reserved = structuredClone(store.tables.allocations);
    expect(reserved.map(a => a.allocation.volume)).toEqual([{ days: 7, part: 1 }, { days: 7, part: 2 }]);
    const resumed = await publishV2Book(deps(pacedStore, files, { seed: "b", historyWriter }), req);
    expect(resumed).toMatchObject({ status: "existing", secondVolume: { status: "published", workbookId: reserved[1].workbookId } });
    expect(store.tables.allocations).toEqual(reserved);
    expect(store.tables.books.map(b => b.payload.workbook.pagesPerDay)).toEqual([17, 17]);
    expect(paceHistory).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the second request key already belongs to another book", (req: PacedPublishRequest) => holding(req.secondRequestKey!, []), PAIR_KEY_TAKEN],
    ["another request holds an attempt from its second volume", (req: PacedPublishRequest) => holding("another-request-key", [req.position.queue[30]]), "a sheet attempt was already issued or reserved"],
  ])("refuses a split book before it reserves or publishes the first volume when %s", async (_case, held, detail) => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const blocker = await store.allocate(held(req));
    expect(blocker.status).toBe("allocated");
    const d = deps({ ...store, paceHistory: async () => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) }, files);
    expect(await publishV2Book(d, req)).toEqual({ status: "refused", reason: "database", detail });
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(0);
    expect(files.files.size).toBe(0);
    // Both volumes passed every check in memory before the store was asked for the pair.
    expect(d.opened()).toBe(2);
  });

  it.each([1, 2])("reserves neither volume when the drawing of volume %i fails a check", async (volume) => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const paceHistory = async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] });
    let drawn = 0;
    const renderer = async () => ++drawn === volume ? brokenDrawing() : fakeRenderer();
    expect(await publishV2Book(deps({ ...store, paceHistory }, files, { renderer }), req)).toMatchObject({ status: "failed" });
    expect(drawn).toBe(volume);
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it.each([
    ["legacy", "after the pair reservation"], ["compact", "after the pair reservation"],
    ["legacy", "right after the first volume publishes"], ["compact", "right after the first volume publishes"],
  ] as const)("keeps both %s volumes reserved when the job stops %s, then finishes them on a retry", async (historyWriter, stop) => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }));
    const beforePublish = stop === "after the pair reservation";
    let stopped = false;
    const halt = () => {
      stopped = true;
      throw new Error("the job stopped");
    };
    const stoppingStore = { ...store, paceHistory, findAllocation: async (...args: Parameters<typeof store.findAllocation>) => {
      if (!stopped && !beforePublish && store.tables.books.length === 1) halt();
      return store.findAllocation(...args);
    } };
    const stoppingFiles = { ...files, put: async (file: V2File) => {
      if (!stopped && beforePublish && file.contentType === "application/pdf") halt();
      return files.put(file);
    } };
    await expect(publishV2Book(deps(stoppingStore, stoppingFiles, { historyWriter }), req)).rejects.toThrow("the job stopped");
    const reserved = structuredClone(store.tables.allocations);
    expect(reserved.map(a => [a.requestKey, a.allocation.volume])).toEqual([[req.requestKey, { days: 7, part: 1 }], [req.secondRequestKey, { days: 7, part: 2 }]]);
    expect(reserved[1].workbookNumber).toBe(reserved[0].workbookNumber + 1);
    expect(store.tables.books).toHaveLength(beforePublish ? 0 : 1);

    // Another request can take neither the second key nor an attempt of the second volume.
    const { sheetId, attempt } = reserved[1].allocation.book.sheets[0];
    expect(await store.allocate(holding("another-request-key", [{ sheetId, attempt }]))).toEqual({ status: "refused", reason: "a sheet attempt was already issued or reserved" });
    expect(await store.allocate(holding(req.secondRequestKey!, []))).toMatchObject({ status: "existing", workbookId: reserved[1].workbookId });

    paceHistory.mockRejectedValue(new Error("a retry must use the saved pace"));
    const retry = deps({ ...store, paceHistory }, files, { seed: "b", historyWriter });
    expect(await publishV2Book(retry, req)).toMatchObject({
      status: beforePublish ? "published" : "existing", record: { workbookId: reserved[0].workbookId },
      secondVolume: { status: "published", workbookId: reserved[1].workbookId },
    });
    expect(retry.opened()).toBe(beforePublish ? 2 : 1);
    const pinned = ({ requestKey, workbookId, workbookNumber, allocatedAt, allocation: { qrTokens, days, volume, paceRequestHash } }: Allocation) =>
      ({ requestKey, workbookId, workbookNumber, allocatedAt, qrTokens, days, volume, paceRequestHash });
    expect(store.tables.allocations.map(pinned)).toEqual(reserved.map(pinned));
    expect(store.tables.books.map(b => b.payload.workbook.id)).toEqual(reserved.map(a => a.workbookId));
    if (historyWriter === "compact") {
      // The second volume was planned before the first was issued. Its stale history was replaced with one that has the first.
      const [first, second] = store.tables.allocations;
      const firstBook = { workbookId: first.workbookId, number: first.workbookNumber, printedRevision: store.tables.books[0].payload.workbook.printedRevision };
      expect(second.allocation.historyVersion).toBe(issuedVersion([firstBook]));
      const saved = readSavedInput(JSON.parse(new TextDecoder().decode((await files.get(second.inputPath))!)));
      if (typeof saved === "string") throw new Error(saved);
      expect(saved.book.history?.latestIssuedBook).toBe(first.workbookNumber);
    }
  });

  it("lets one of two racing split requests reserve and publish both volumes, and the other nothing", async () => {
    const { store, files } = memory();
    const pacedStore = { ...store, paceHistory: async () => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) };
    const base = splitPaceRequest();
    const requests = [base, { ...base, requestKey: "paced-book-rival", secondRequestKey: "paced-book-rival-next" }];
    const results = await Promise.all(requests.map((r, i) => publishV2Book(deps(pacedStore, files, { seed: ["a", "b"][i] }), r)));
    const winner = results.findIndex(r => r.status === "published");
    expect(winner).not.toBe(-1);
    expect(results[winner]).toMatchObject({ secondVolume: { status: "published" } });
    expect(results[1 - winner]).toEqual({ status: "refused", reason: "database", detail: "a sheet attempt was already issued or reserved" });
    expect(store.tables.allocations.map(a => a.requestKey)).toEqual([requests[winner].requestKey, requests[winner].secondRequestKey]);
    expect(store.tables.books.map(b => b.payload.workbook.id)).toEqual(store.tables.allocations.map(a => a.workbookId));
  });

  it("resumes a pair whose first reservation has no volume marker only when its sheets match the first volume", async () => {
    const { store, files } = memory();
    const req = splitPaceRequest();
    const pacedStore = { ...store, paceHistory: async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) };
    const d = deps(pacedStore, files, { seed: "b" });
    const firstOnly = olderWriter(pacedStore, req.secondRequestKey!);
    await expect(publishV2Book(deps(firstOnly, files), req)).rejects.toThrow("interrupted before the second reservation");
    // An older writer saved the same first 30 sheets without the volume marker.
    const [first] = store.tables.allocations;
    delete first.allocation.volume;
    const changed = structuredClone(first);
    changed.allocation.days = changed.allocation.days.map(() => 1);
    store.tables.allocations[0] = changed;
    await expect(publishV2Book(d, req)).resolves.toMatchObject({ status: "invalid" });
    expect(store.tables.allocations).toHaveLength(1);
    store.tables.allocations[0] = first;
    await expect(publishV2Book(d, req)).resolves.toMatchObject({ status: "existing", secondVolume: { status: "published" } });
    expect(store.tables.allocations.map(a => a.allocation.volume)).toEqual([undefined, { days: 7, part: 2 }]);
    expect(store.tables.books.flatMap(b => b.payload.sheets.map(s => s.sheetId))).toEqual(req.position.queue.slice(0, 60).map(s => s.sheetId));
  });

  // UNI-260 review: resumeV2Book refuses a corrupted marker-less first volume when a split companion shares its pace
  // hash (instead of silently skipping volume 2), while unsplit marker-less books still resume cleanly.
  it.each([
    ["a split book, with its companion", "split", "companion", "failed"],
    ["a split book whose companion is gone", "split", "none", "invalid"],
    ["an unsplit book, with no second reservation", "unsplit", "none", "first"],
    ["an unsplit book, with a second reservation of another request", "unsplit", "other", "first"],
  ] as const)("handles %s when the first reservation has no volume marker", async (_, shape, second, outcome) => {
    const { store, files } = memory();
    const req = shape === "split" ? splitPaceRequest() : pacedRequest();
    const secondRequestKey = "paced-book-next-volume";
    const pacedStore = { ...store, paceHistory: async (): Promise<PaceHistory> => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) };
    const stopSecond = { ...files, put: async (file: V2File) => {
      if (store.tables.books.length > 0) throw new Error("upload stopped");
      return files.put(file);
    } };
    await publishV2Book(deps(pacedStore, stopSecond), req).catch(() => null);
    expect(store.tables.books).toHaveLength(1);
    const [first] = store.tables.allocations;
    delete first.allocation.volume;
    if (second === "none") store.tables.allocations = [first];
    if (second === "other") expect(await store.allocate(holding(secondRequestKey, []))).toMatchObject({ status: "allocated" });
    const result = await resumeV2Book(deps(pacedStore, files, { seed: "b" }), { childId: req.childId, requestKey: req.requestKey, secondRequestKey }, req.snapshot);
    if (outcome === "failed") expect(result).toEqual({ status: "failed", problems: ["the first book of this split book has no volume marker"] });
    else if (outcome === "invalid") expect(result).toMatchObject({ status: "invalid" });
    else expect(result).toMatchObject({ status: "existing", record: { workbookId: first.workbookId } });
    expect(result).not.toHaveProperty("secondVolume");
    expect(store.tables.books.map(b => b.payload.workbook.id)).toEqual([first.workbookId]);
  });

  it("checks actual day lengths when a parent asks to keep an odd pace", async () => {
    const { store, files } = memory();
    const pacedStore = { ...store, paceHistory: async () => ({ priorPaces: [13], readDays: [{ minutes: 18, pages: 10 }] }) };
    const result = await publishV2Book(deps(pacedStore, files), pacedRequest({
      levelConfig: { ...levelConfig, days: 3 }, minimumReadDays: 1, secondRequestKey: "paced-book-next-volume",
      paceChoice: { choice: "keep", range: { min: 8, max: 10 } },
    }));
    expect(result).toMatchObject({ status: "published" });
    const [{ payload }] = store.tables.books;
    expect(payload.workbook.pagesPerDay).toBe(11);
    expect(payload.pages.filter(page => page.dayLabel === "Day 3")).toHaveLength(10);
    expect(store.tables.allocations).toHaveLength(1);
  });

  it.each([{ minutes: 24, status: "published" }, { minutes: 25, status: "invalid" }] as const)(
    "checks the final binding day when one fewer sheet would take $minutes minutes",
    async ({ minutes, status }) => {
      const { store, files } = memory();
      const pacedStore = { ...store, paceHistory: async () => ({ priorPaces: [9], readDays: [{ minutes, pages: 10 }] }) };
      const result = await publishV2Book(deps(pacedStore, files), pacedRequest({
        minimumReadDays: 1, paceChoice: { choice: "fewer", range: { min: 8, max: 10 } },
      }));
      expect(result.status).toBe(status);
      if (status === "published") {
        const [{ payload }] = store.tables.books;
        expect(payload.workbook.pagesPerDay).toBe(7);
        expect(payload.pages.filter(page => page.dayLabel === "Day 2")).toHaveLength(10);
      } else {
        expect(store.tables.allocations).toHaveLength(0);
        expect(files.files.size).toBe(0);
      }
    },
  );

  it("requires a distinct second key before starting a split pace request", async () => {
    const { store, files } = memory();
    const pacedStore = { ...store, paceHistory: async () => ({ priorPaces: [15], readDays: [] }) };
    // 60 sheets left: more than one book holds, so the schedule is split (a queue that ends the level in one book is not).
    const req = { ...splitPaceRequest(), secondRequestKey: undefined };
    const d = deps(pacedStore, files);
    await expect(publishV2Book(d, req)).resolves.toMatchObject({ status: "invalid", problems: [expect.stringContaining("second request key")] });
    await expect(publishV2Book(d, { ...req, secondRequestKey: req.requestKey })).resolves.toMatchObject({ status: "invalid" });
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("publishes a calibrated compact book from a shipped book and verifies its saved input", async () => {
    const paceBooks: IssuedBookFixture[] = [];
    const fake = fakeSupabase("V6D 1D1", undefined, paceBooks);
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const first = await publishV2Book(deps(store, files, { historyWriter: "legacy" }), request());
    if (first.status !== "published") throw new Error(JSON.stringify(first));
    const prior = fake.memory.store.tables.books[0].payload;
    const printed = rowsOf(prior, PARENT);
    printed.workbook_pages[1].day_label = "Day 2";
    paceBooks.push({
      ...printed.workbooks[0], status: "shipped", pages_per_day: prior.workbook.pagesPerDay,
      pages: printed.workbook_pages,
      sheets: prior.sheets.map((s) => ({
        sheet_id: s.sheetId, attempt: s.attempt, day: s.day, starts_day: s.startsDay,
        front_page_number: s.frontPageNumber, back_page_number: s.backPageNumber, child_id: CHILD, parent_id: PARENT,
      })),
      times: [{
        child_id: CHILD, parent_id: PARENT, day: 1, minutes: 12, reading_state: "read",
        first_sheet_id: prior.sheets[0].sheetId, page_id: printed.workbook_pages[0].id,
      }],
    });
    const bank = validateSnapshot(FULL_BOOK_SNAPSHOT);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const together = position({ childId: CHILD }, prior.sheets.map((sheet) => ({
      bookId: prior.workbook.id, bookNumber: prior.workbook.number, sheetId: sheet.sheetId,
      attempt: sheet.attempt, pages: [sheet.frontPageNumber, sheet.backPageNumber],
    })), prior.pages.map((page) => ({ bookId: prior.workbook.id, pageNumber: page.number })), [{
      bookId: prior.workbook.id, sheetId: prior.sheets[0].sheetId, attempt: 1, result: "repeat", itemsScored: 40, mistakes: 5,
    }], bank.snapshot);
    if (!together.ok) throw new Error(together.problems.join("\n"));
    const estimate = vi.fn(pageEstimate);
    const planned = pacedRequest({ position: together, estimateMinutesPerPage: estimate, minimumReadDays: 1, region: "US" });
    const afterFirst = fake.calls.length;
    const result = await publishV2Book(deps(store, files, { seed: "b", historyWriter: "compact" }), planned);
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    expect(estimate).toHaveBeenCalledExactlyOnceWith([{ minutes: 12, pages: 4 }]);
    const { allocation } = fake.memory.store.tables.allocations[1];
    const bytes = (await files.get(result.record.inputPath))!;
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode(bytes)));
    expect(allocation).toMatchObject({
      historyVersion: expect.stringMatching(/^[0-9a-f]{64}$/), inputDigest: sha256(bytes), pagesPerDay: 8, paceRequestHash: expect.any(String),
      book: { region: "CA" },
    });
    expect(allocation.book.sheets[0]).toMatchObject({ sheetId: prior.sheets[0].sheetId, attempt: 2 });
    expect(allocation.book.history).toBeUndefined();
    expect(saved).toMatchObject({ checks: wholeBook(8), book: { history: { latestIssuedBook: prior.workbook.number }, region: "CA" } });
    expect(fake.memory.store.tables.books[1].payload.workbook.pagesPerDay).toBe(8);
    const calls = fake.calls.slice(afterFirst);
    expect(calls.indexOf("POST /rest/v1/rpc/allocate_v2_workbook")).toBeLessThan(calls.findIndex((call) => call.startsWith("POST /storage/")));
    const retries = deps(store, files, { seed: "c", historyWriter: "legacy" });
    expect(await publishV2Book(retries, { ...planned, estimateMinutesPerPage: () => 20 })).toMatchObject({
      status: "existing", record: { workbookId: result.record.workbookId, inputHash: result.record.inputHash },
    });
    expect(estimate).toHaveBeenCalledTimes(1);
  });

  it("replaces stale compact history after a failed upload and keeps the reserved paced schedule", async () => {
    const { store, files } = memory();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [], readDays: [{ minutes: 12, pages: 4 }] }));
    const pacedStore = { ...store, paceHistory };
    const planned = pacedRequest({ minimumReadDays: 1 });
    const interrupted = { ...files, put: async () => { throw new Error("interrupted input upload"); } };
    await expect(publishV2Book(deps(pacedStore, interrupted, { historyWriter: "compact" }), planned)).rejects.toThrow("interrupted input upload");
    const [before] = store.tables.allocations;
    expect(before.allocation.pagesPerDay).toBe(8);
    expect(await files.get(before.inputPath)).toBeNull();
    const elsewhere = planned.position.queue.slice(8, 12).map((entry, i) => ({ ...entry, day: i < 2 ? 1 : 2, startsDay: i % 2 === 0 }));
    expect(await publishV2Book(deps(store, files, { seed: "b", historyWriter: "legacy" }), request({ sheets: elsewhere }))).toMatchObject({ status: "published" });
    paceHistory.mockRejectedValue(new Error("a saved schedule must not read pace again"));
    const d = deps(pacedStore, files, { seed: "c", historyWriter: "legacy" });
    const resumed = await publishV2Book(d, { ...planned, estimateMinutesPerPage: () => 30 });
    expect(resumed).toMatchObject({ status: "published", record: { workbookId: before.workbookId } });
    const after = store.tables.allocations.find((a) => a.workbookId === before.workbookId)!;
    expect(after).toMatchObject({
      workbookNumber: before.workbookNumber, allocatedAt: before.allocatedAt,
      allocation: { book: before.allocation.book, days: before.allocation.days, qrTokens: before.allocation.qrTokens,
        pagesPerDay: 8, paceRequestHash: before.allocation.paceRequestHash },
    });
    expect(after.allocation.historyVersion).not.toBe(before.allocation.historyVersion);
    expect(after.inputPath).not.toBe(before.inputPath);
    expect(await files.get(before.inputPath)).toBeNull();
    expect(after.allocation.inputDigest).toBe(sha256((await files.get(after.inputPath))!));
    expect(paceHistory).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<PacedPublishRequest>]>([
    ["an invalid child ID", { childId: "bad-id" }],
    ["an invalid read-day minimum", { minimumReadDays: 0 }],
    ["an invalid pace estimate", { minimumReadDays: 1, estimateMinutesPerPage: () => NaN }],
    ["no permitted pace", { minimumReadDays: 1, estimateMinutesPerPage: () => 12.5 }],
  ])("refuses %s before reserving a compact input", async (_name, change) => {
    const { store, files } = memory();
    const pacedStore = {
      ...store, history: vi.fn(store.history), paceHistory: async () => ({ priorPaces: [], readDays: [{ minutes: 12, pages: 4 }] }),
    };
    const result = await publishV2Book(deps(pacedStore, files, { historyWriter: "compact" }), pacedRequest(change));
    expect(result.status).toBe("invalid");
    expect(pacedStore.history).not.toHaveBeenCalled();
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("uses actual practice pages from read days of earlier shipped books and refuses exactly 25 minutes", async () => {
    const shortBook = issuedBook(2, [
      { pages: 4, minutes: 14 },
      { pages: 12, minutes: 1, state: "blank" },
      { pages: 12, minutes: 1, state: "unclear" },
      { pages: 12, minutes: null },
      { pages: 12, minutes: 1, state: "pending" },
    ]);
    shortBook.pages.push({ id: "cover", day_label: "Day 1", page_type: "cover" });
    const { db, memory: saved } = fakeSupabase(null, undefined, [
      issuedBook(1, [{ pages: 12, minutes: 36 }]),
      shortBook,
      issuedBook(3, [{ pages: 12, minutes: 1 }], { child_id: SECOND_CHILD }),
      issuedBook(4, [{ pages: 12, minutes: 1 }], { parent_id: REAL_PARENT }),
      issuedBook(5, [{ pages: 12, minutes: 1 }], { status: "draft" }),
      issuedBook(6, [{ pages: 12, minutes: 1 }], { generator: "v1" }),
    ]);
    const store = v2PublishStore(db);
    const files = v2Files(db);
    const estimate = vi.fn(pageEstimate);
    const result = await publishV2Book(deps(store, files), pacedRequest({ estimateMinutesPerPage: estimate }));
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    expect(estimate).toHaveBeenCalledExactlyOnceWith([{ minutes: 14, pages: 4 }, { minutes: 36, pages: 12 }]);
    expect(saved.store.tables.allocations[0].allocation.pagesPerDay).toBe(6);
    const payload = saved.store.tables.books[0].payload;
    expect(payload.workbook.pagesPerDay).toBe(6);
    expect(payload.pages.map((page) => page.dayLabel)).toEqual([...Array<string>(6).fill("Day 1"), ...Array<string>(6).fill("Day 2")]);
    const data = await files.get(result.record.inputPath);
    const input = JSON.parse(new TextDecoder().decode(data!));
    expect(input.checks).toEqual(wholeBook(6));
    const expected = await store.storedBook(result.record.workbookId);
    if (!expected) throw new Error("No stored book");
    const fingerprints = { ...expected, pdfSha256: expected.pdfSha256!, pageSha256s: expected.pages.map((page) => page.imageSha256!) };
    expect(await replayBook(input, fingerprints, fakeRenderer())).toMatchObject({ ok: true, pages: 12 });
    expect(await replayBook({ ...input, checks: wholeBook(8) }, fingerprints, fakeRenderer())).toMatchObject({ ok: false, firstDifference: { kind: "build" } });
  });

  it.each([
    { priorPaces: [21, 6, 4], readDays: [{ minutes: 1, pages: 4 }], cap: 2000, want: 6 },
    { priorPaces: [6, 2], readDays: [{ minutes: 1, pages: 4 }], cap: 90, want: 2 },
    { priorPaces: [8, 6], readDays: [], cap: 150, want: 4 },
    { priorPaces: [null, 3], readDays: [], cap: 2000, want: 3 },
    { priorPaces: [6, 2], readDays: [], cap: 79, want: null },
  ])("uses the first fitting prior pace or level default ($want pages, $cap item cap)", async ({ want, priorPaces, readDays, cap }) => {
    const store = memoryPublishStore({ ...STORE_OPTIONS, issuedPaceBooks: priorPaces.map((pagesPerDay, index) => ({
      childId: CHILD, parentId: PARENT, number: priorPaces.length - index, pagesPerDay, readDays: index === 0 ? readDays : [],
    })) });
    const estimate = vi.fn(pageEstimate);
    const files = memoryFiles();
    const result = await publishV2Book(deps(store, files), pacedRequest({ estimateMinutesPerPage: estimate, levelConfig: { ...levelConfig, maxItemsPerBook: cap } }));
    if (want === null) {
      expect(result).toMatchObject({ status: "invalid" });
      expect(store.tables.allocations).toHaveLength(0);
      expect(files.files.size).toBe(0);
    } else {
      expect(result.status).toBe("published");
      expect(store.tables.books[0].payload.workbook.pagesPerDay).toBe(want);
    }
    expect(estimate).not.toHaveBeenCalled();
  });

  it("reads older issued books past the first history page", async () => {
    const { db, memory: saved } = fakeSupabase(null, undefined, [
      issuedBook(1, [{ pages: 4, minutes: 16 }, { pages: 4, minutes: 16 }]),
      ...Array.from({ length: 50 }, (_, index) => issuedBook(index + 2)),
    ]);
    const result = await publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest());
    expect(result.status).toBe("published");
    expect(saved.store.tables.books[0].payload.workbook.pagesPerDay).toBe(6);
  });

  it("ignores an edited display label on a verified practice page", async () => {
    const book = issuedBook(1, [{ pages: 4, minutes: 12 }]);
    book.pages[1].day_label = "Day 2";
    const { db, memory: saved } = fakeSupabase(null, undefined, [book]);
    const estimate = vi.fn(pageEstimate);
    const result = await publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest({ minimumReadDays: 1, estimateMinutesPerPage: estimate }));
    expect(result.status).toBe("published");
    expect(estimate).toHaveBeenCalledExactlyOnceWith([{ minutes: 12, pages: 4 }]);
    expect(saved.store.tables.books[0].payload.workbook.pagesPerDay).toBe(8);
  });

  it.each<[string, (book: IssuedBookFixture) => unknown]>([
    ["the log names a later front page", (book) => book.times[0].page_id = book.pages[2].id],
    ["the log names a later sheet", (book) => book.times[0].first_sheet_id = book.sheets![1].sheet_id],
    ["a back page is missing", (book) => book.pages.pop()],
    ["a sheet pair is missing", (book) => book.sheets!.pop()],
    ["a required sheet and both its pages are missing", (book) => { book.sheets!.pop(); book.pages.splice(-2); }],
    ["a practice page lacks its print contract", (book) => book.pages[1].print_contract = null],
  ])("reports unknown page evidence before it writes when %s", async (_name, damage) => {
    const book = issuedBook(1, [{ pages: 4, minutes: 12 }]);
    damage(book);
    const { db, memory: saved } = fakeSupabase(null, undefined, [book]);
    const estimate = vi.fn(pageEstimate);
    await expect(publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest({ minimumReadDays: 1, estimateMinutesPerPage: estimate })))
      .rejects.toThrow(/v2 pace history: workbook 1, day 1/);
    expect(estimate).not.toHaveBeenCalled();
    expect(saved.store.tables.allocations).toHaveLength(0);
    expect(saved.files.files.size).toBe(0);
  });

  it.each([
    { minutes: 16, days: 3, maxItemsPerBook: 2000, want: 4 }, // At 6 pages a day, the last day needs a fourth sheet.
    { minutes: 8, days: 2, maxItemsPerBook: 80, want: 2 },
    { minutes: 4, days: 10, maxItemsPerBook: 2000, want: 10 }, // Twelve pages for ten days leaves no room for a cover.
    { minutes: 1, days: 2, maxItemsPerBook: 2000, want: 20 },
  ])("fits the actual days and the book limits ($want pages)", async ({ minutes, days, maxItemsPerBook, want }) => {
    const { store, files } = memory();
    const history = { priorPaces: [4], readDays: [{ minutes, pages: 4 }] };
    const result = await publishV2Book(deps({ ...store, paceHistory: async () => history }, files), pacedRequest({
      minimumReadDays: 1, levelConfig: { ...levelConfig, days, maxItemsPerBook },
    }));
    expect(result.status).toBe("published");
    expect(store.tables.books[0].payload.workbook.pagesPerDay).toBe(want);
  });

  it("stops before allocation when a single sheet cannot fit or history cannot be read", async () => {
    const { store, files } = memory();
    const slow = { ...store, paceHistory: async () => ({ priorPaces: [4], readDays: [{ minutes: 50, pages: 4 }] }) };
    expect(await publishV2Book(deps(slow, files), pacedRequest({ minimumReadDays: 1 }))).toMatchObject({ status: "invalid", problems: [expect.stringContaining("No permitted pace")] });
    const broken = { ...store, paceHistory: async () => { throw new Error("history unavailable"); } };
    await expect(publishV2Book(deps(broken, files), pacedRequest())).rejects.toThrow("history unavailable");
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("checks the family and position before reading history", async () => {
    const { store, files } = memory();
    const paceHistory = vi.fn(store.paceHistory);
    const d = deps({ ...store, paceHistory }, files);
    expect(await publishV2Book(d, pacedRequest({ childId: REAL_CHILD }))).toMatchObject({ status: "refused", reason: "not-test-family" });
    expect(await publishV2Book(d, pacedRequest({ childId: SECOND_CHILD }))).toMatchObject({ status: "invalid", problems: [expect.stringContaining("belong to this child")] });
    expect(paceHistory).not.toHaveBeenCalled();
    expect(store.tables.allocations).toHaveLength(0);
  });

  it("reuses the selected pace after an interrupted upload and rejects a changed plan with the same key", async () => {
    const { store, files } = memory();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [], readDays: [{ minutes: 12, pages: 4 }] }));
    const pacedStore = { ...store, paceHistory };
    const req = pacedRequest({ minimumReadDays: 1 });
    const interrupted = deps(pacedStore, stopsBeforeUpload(files, new Error("interrupted")), { historyWriter: "legacy" });
    await expect(publishV2Book(interrupted, req)).rejects.toThrow("interrupted");
    const [allocation] = store.tables.allocations;
    expect(allocation.allocation.pagesPerDay).toBe(8);
    paceHistory.mockRejectedValue(new Error("history unavailable"));
    const d = deps(pacedStore, files, { seed: "b" });
    expect(await publishV2Book(d, { ...req, estimateMinutesPerPage: () => 6 })).toMatchObject({ status: "published", record: { inputHash: allocation.inputHash, workbookId: allocation.workbookId } });
    expect(await publishV2Book(d, req)).toMatchObject({ status: "existing", record: { workbookId: allocation.workbookId } });
    expect(await publishV2Book(d, { ...req, levelConfig: { ...levelConfig, days: 3 } })).toMatchObject({ status: "invalid" });
    expect(paceHistory).toHaveBeenCalledTimes(1);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(1);
    paceHistory.mockResolvedValue({ priorPaces: [8], readDays: [{ minutes: 12, pages: 4 }] });
    const fresh = { ...req, requestKey: "paced-book-002", position: { ...req.position, queue: req.position.queue.slice(8) }, estimateMinutesPerPage: () => 6 };
    expect(await publishV2Book(d, fresh)).toMatchObject({ status: "published" });
    expect(store.tables.books.map((book) => book.payload.workbook.pagesPerDay)).toEqual([8, 4]);
  });

  it.each(["legacy", "compact"] as const)("checks for the winning %s allocation after a retake makes the paused plan invalid", async (historyWriter) => {
    const { store, files } = memory();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const request = pacedRequest({ minimumReadDays: 1 });
    let minutes = 12;
    const paceHistory = async () => ({ priorPaces: [], readDays: [{ minutes, pages: 4 }] });
    const slow = { ...store, paceHistory: async () => { entered.resolve(); await release.promise; return paceHistory(); } };
    const pending = publishV2Book(deps(slow, files, { historyWriter }), request);
    await entered.promise;
    try {
      const winner = await publishV2Book(deps({ ...store, paceHistory }, files, { seed: "b", historyWriter }), request);
      if (winner.status !== "published") throw new Error(JSON.stringify(winner));
      minutes = 50;
      release.resolve();
      expect(await pending).toMatchObject({ status: "existing", record: { inputHash: winner.record.inputHash, workbookId: winner.record.workbookId } });
      expect(store.tables.allocations).toHaveLength(1);
    } finally {
      release.resolve();
    }
  });

  it.each([
    ["legacy", "legacy", true],
    ["legacy", "compact", false],
    ["compact", "legacy", false],
  ] as const)("refuses an overlapping %s winner and %s loser before the loser writes files", async (winnerWriter, loserWriter, pacedLoser) => {
    const { store, files } = memory();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const planned = pacedRequest();
    const slowFiles: typeof files = { ...files, put: async (file) => {
      if (file.contentType === "application/pdf") { entered.resolve(); await release.promise; }
      return files.put(file);
    } };
    const winning = publishV2Book(deps(store, slowFiles, { historyWriter: winnerWriter }), planned);
    const loserFiles = memoryFiles();
    try {
      await Promise.race([entered.promise, winning.then((result) => { throw new Error(JSON.stringify(result)); })]);
      const overlap = planned.position.queue.slice(0, 4).map((entry, i) => ({ ...entry, day: i < 2 ? 1 : 2, startsDay: i % 2 === 0 }));
      const other = pacedLoser ? pacedRequest({ requestKey: "another-key" }) : request({ requestKey: "another-key", sheets: overlap });
      const loser = await publishV2Book(deps(store, loserFiles, { seed: "b", historyWriter: loserWriter }), other);
      expect(loser).toMatchObject({ status: "refused", reason: "database" });
      expect(loserFiles.files.size).toBe(0);
      expect(store.tables.allocations).toHaveLength(1);
    } finally {
      release.resolve();
      await winning;
    }
    expect(await winning).toMatchObject({ status: "published" });
  });

  it.each(["legacy", "compact"] as const)("uses one %s allocation when concurrent runs see different read times", async (historyWriter) => {
    const { store, files } = memory();
    const bothReading = Promise.withResolvers<void>();
    let reads = 0;
    const paceHistory = async (): Promise<PaceHistory> => {
      const reading = ++reads;
      if (reading === 2) bothReading.resolve();
      await bothReading.promise;
      return { priorPaces: [], readDays: [{ minutes: reading === 1 ? 12 : 20, pages: 4 }] };
    };
    const allocate = vi.fn(store.allocate);
    const pacedStore = { ...store, paceHistory, allocate };
    const req = pacedRequest({ minimumReadDays: 1 });
    const results = await Promise.all(["a", "b"].map((seed) => publishV2Book(deps(pacedStore, files, { seed, historyWriter }), req)));
    expect(allocate.mock.calls.map(([candidate]) => candidate.allocation.pagesPerDay).sort()).toEqual([4, 8]);
    expect(results.map((result) => result.status).sort()).toEqual(["existing", "published"]);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books.map((book) => book.payload.workbook.pagesPerDay)).toEqual([store.tables.allocations[0].allocation.pagesPerDay]);
  });
});

describe("one write under the input hash (P2: a lost answer)", () => {
  async function payloadOf() {
    const { store, files } = memory();
    let captured: PublishPayload | null = null;
    const spy: V2PublishStore = { ...store, publish: async (p) => { captured = p; return store.publish(p); }, findByInputHash: store.findByInputHash };
    await publishV2Book(deps(spy, files), request({ childId: CHILD }));
    return { store, payload: captured! };
  }

  it("reads the book after a lost answer and gives it back, with no second write", async () => {
    const { payload, store } = await payloadOf();
    store.tables.books.length = 0;
    let writes = 0;
    const lossy: V2PublishStore = { ...store, findByInputHash: store.findByInputHash, publish: async (p) => { writes++; await store.publish(p); throw new Error("the answer was lost"); } };
    const result = await publishOnce(lossy, payload);
    expect(result).toEqual({ status: "existing", ref: { workbookId: payload.workbook.id, printedRevision: payload.workbook.printedRevision } });
    expect(writes).toBe(1);
    expect(store.tables.books).toHaveLength(1);
  });

  it("tries one more time when the first write did not happen, and reads again when that fails too", async () => {
    const { payload, store } = await payloadOf();
    store.tables.books.length = 0;
    let writes = 0;
    let reads = 0;
    const flaky: V2PublishStore = { ...store, findByInputHash: async (h) => { reads++; return store.findByInputHash(h); }, publish: async (p) => { writes++; if (writes === 1) throw new Error("network"); return store.publish(p); } };
    expect((await publishOnce(flaky, payload)).status).toBe("published");
    expect([writes, reads]).toEqual([2, 1]);
    const broken: V2PublishStore = { ...flaky, publish: async () => { writes++; throw new Error("down"); } };
    writes = 0;
    reads = 0;
    store.tables.books.length = 0;
    await expect(publishOnce(broken, payload)).rejects.toThrow("down");
    expect([writes, reads]).toEqual([2, 2]);
  });
});
