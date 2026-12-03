import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { workbookScanProgress, type AcceptedScanReceipt, type ScanProgressBook } from "@/lib/workbook-scan-progress";
import { planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import { levelOrder, position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { buildBook, PART_OF_BOOK } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { lateStartQueue } from "@/lib/workbook-v2/testing/late-start";
import { writeBook } from "./contract-writer";
import legacyIssued from "./fixtures/legacy-issued.json";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { allocationOf, bookInput } from "./input";
import { publishOnce, publishV2Book, type JobDeps } from "./job";
import { historyScope } from "./printed-history";
import { readSavedInput } from "./replay";
import { CHILD, PARENT, REAL_CHILD, SECOND_CHILD, deps, fakeSupabase, lateRequest, memory, request, rowsOf } from "./publish.fixtures";
import { v2Files, v2PublishStore } from "./supabase-store";
import type { PublishPayload, V2PublishStore } from "./types";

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

async function seedLegacyEvidence(fake: ReturnType<typeof fakeSupabase>) {
  const payload = structuredClone(legacyIssued.payload) as unknown as PublishPayload;
  const input = new TextEncoder().encode(canonicalJson(legacyIssued.saved));
  expect(sha256(input)).toBe(legacyIssued.inputSha256);
  fake.memory.store.tables.books.push({ parentId: PARENT, payload });
  await fake.memory.files.put({ path: payload.workbook.inputPath, contentType: "application/json", bytes: input });
  return { input, payload };
}

describe("the v2 book job", () => {
  it("uses written answers for the child's repeat and keeps siblings out of the history", async () => {
    const fake = fakeSupabase("V6B 1A1");
    const withStore = (seed: string) => deps(v2PublishStore(fake.db), v2Files(fake.db), { seed });
    const first = await publishV2Book(withStore("a"), request());
    expect(first.status).toBe("published");
    const secondRequest = request({ requestKey: "child-repeat", sheets: request().sheets.map((s) => ({ ...s, attempt: 2, reason: "repeat" })) });
    const second = await publishV2Book(withStore("b"), secondRequest);
    expect(second.status).toBe("published");
    const sibling = await publishV2Book(withStore("c"), request({ childId: SECOND_CHILD, requestKey: "sibling-first" }));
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
      expect.objectContaining({ shape: "fact.mul", key: '{"a":5,"b":1}' }),
    ]));
    expect(secondBook.history?.lastAttempts).toHaveLength(4);
    expect(siblingBook.history).toMatchObject({ childId: SECOND_CHILD, exposures: [], lastAttempts: [], seenPhrasings: [] });
    const storyAnswers = (i: number) => books[i].payload.itemAnswers.filter((a) => a.shape === "story");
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

  it.each([
    ["V6D 1D1", "CA", "US", "toonie-savings", "nickels-to-pennies", "centimetres"],
    ["02139", "US", "CA", "nickels-to-pennies", "toonie-savings", "inches"],
  ])("uses the family postal code %s to choose the published region and story text", async (postal, region, requested, included, excluded, unit) => {
    const fake = fakeSupabase(postal);
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    const first = await publishV2Book(deps(store, files), request({ region: requested }));
    const sibling = await publishV2Book(deps(store, files, { seed: "b" }), request({ childId: SECOND_CHILD, requestKey: "space-story", region: requested, scenario: "space" }));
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
    await expect(publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db)), request({ region: "US" }))).resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter((answer) => answer.shape === "story");
    expect(stories).toHaveLength(6);
    expect(stories.some((answer) => answer.questionId === "nickels-to-pennies")).toBe(true);
    expect(stories.some((answer) => answer.questionId === "toonie-savings")).toBe(false);
  });

  it.each(["compact", "legacy"] as const)("requires the known family pack in %s writer mode", async (historyWriter) => {
    const { regionPacks, questions, sheets, ...remaining } = FULL_BOOK_SNAPSHOT;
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
      await expect(publishV2Book(d, request({ snapshot, region }))).resolves.toEqual({
        status: "invalid", problems: ['The snapshot has no approved story pack for the family\'s region "US".'],
      });
    }
    expect(fake.calls.every((call) => call.startsWith("GET ") && !call.startsWith("GET /rest/v1/workbooks"))).toBe(true);
    expect(d.opened()).toBe(0);
    await expect(publishV2Book(d, request({ region: "CA" }))).resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter(({ shape }) => shape === "story");
    expect(stories.map(({ questionId }) => questionId)).toContain("nickels-to-pennies");
    expect(stories.map(({ questionId }) => questionId)).not.toContain("toonie-savings");
    expect(stories.every(({ params }) => (params as { region: string }).region === "US")).toBe(true);
  });

  it.each(["compact", "legacy"] as const)("uses the snapshot default for an unknown family and needs no pack for math in %s mode", async (historyWriter) => {
    const fake = fakeSupabase(null);
    await expect(publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db), { historyWriter }), request({ region: undefined })))
      .resolves.toMatchObject({ status: "published" });
    const stories = fake.memory.store.tables.books[0].payload.itemAnswers.filter(({ shape }) => shape === "story");
    expect(stories.map(({ questionId }) => questionId)).toContain("toonie-savings");
    expect(stories.map(({ questionId }) => questionId)).not.toContain("nickels-to-pennies");

    const { format, id, level, sheets, topics } = legacyIssued.saved.snapshot;
    const firstTwo = sheets.slice(0, 2);
    const math = { format, id, level, sheets: firstTwo, topics: topics.map((topic) => ({ ...topic, sheets: topic.sheets.slice(0, 2) })) };
    const us = fakeSupabase("02139");
    const mathRequest = request({ snapshot: math, region: "CA",
      sheets: firstTwo.map((sheet, i) => ({ sheetId: sheet.id, attempt: 1, day: 1, startsDay: i === 0 })) });
    await expect(publishV2Book(deps(v2PublishStore(us.db), v2Files(us.db), { historyWriter }), mathRequest)).resolves.toMatchObject({ status: "published" });
    expect(us.memory.store.tables.allocations[0].allocation.book.region).toBeUndefined();
    expect(us.memory.store.tables.books[0].payload.itemAnswers.some(({ shape }) => shape === "story")).toBe(false);
  });

  it.each(["compact", "legacy"] as const)("replays an already saved %s input with its pinned region", async (format) => {
    const fake = fakeSupabase("02139");
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    const d = deps(store, files, { historyWriter: "legacy" });
    const asked = request({ region: "CA" });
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
    await expect(publishV2Book(deps(store, files), request())).resolves.toMatchObject({ status: "published" });
    const { allocations, books } = fake.memory.store.tables;
    const { payload } = books[0];
    expect(payload.itemAnswers).toHaveLength(68);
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
    const variant = (form: typeof before, max: number) => {
      const { sheets, topics, ...source } = legacyIssued.saved.snapshot;
      const first = sheets[0];
      const front = {
        ...first.front, template: form === "line" ? "remainders-1x10" : "brackets-1x4",
        rows: [{ id: "division-form", shape: "div.remainder", items: 1,
          limits: { dividend: { min: 37, max }, divisors: [4], quotient: { min: 9, max: 9 }, remainder: "any", form } }],
      };
      const idOf = (id: string) => `${form}-${id}`;
      const snapshot = { ...source, id: `division-bank-${form}-${max}`,
        sheets: [{ ...first, front }, ...sheets.slice(1)].map((sheet) => ({ ...sheet, id: idOf(sheet.id) })),
        topics: topics.map((topic) => ({ ...topic, sheets: topic.sheets.map(idOf) })) };
      return request({ snapshot, requestKey: `division-request-${form}`,
        sheets: snapshot.sheets.slice(0, 2).map(({ id }, i) => ({ sheetId: id, startsDay: i === 0, day: 1, attempt: 1 })) });
    };
    const fake = fakeSupabase();
    const store = v2PublishStore(fake.db), files = v2Files(fake.db);
    await expect(publishV2Book(deps(store, files), variant(before, 37))).resolves.toMatchObject({ status: "published" });
    const first = fake.memory.store.tables.books[0].payload.itemAnswers.find(({ rowId }) => rowId === "division-form")!;
    expect(first.params).toMatchObject({ dividend: 37, divisor: 4, form: before });
    const next = variant(after, 38);
    const published = await publishV2Book(deps(store, files, { seed: "b" }), next);
    expect(published, JSON.stringify(published)).toMatchObject({ status: "published" });
    const issued = fake.memory.store.tables.books[1].payload.itemAnswers.find(({ rowId }) => rowId === "division-form");
    expect(issued?.params).toMatchObject({ dividend: 38, divisor: 4, form: after });
    const saved = await files.get(fake.memory.store.tables.allocations[1].inputPath);
    const result = readSavedInput(JSON.parse(new TextDecoder().decode(saved!)));
    expect(result).toMatchObject({ book: { history: { exposures: expect.arrayContaining([
      { shape: "div.remainder", key: '{"dividend":37,"divisor":4}', rank: 3 },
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
    const pause = (ready: ReturnType<typeof deferred>, release: ReturnType<typeof deferred>) => {
      let launches = 0;
      return async () => {
        if (++launches === 1) { ready.open(); await release.promise; }
        return fakeRenderer();
      };
    };
    const low = publishV2Book(deps(store, files, { renderer: pause(lowReady, releaseLow) }), request());
    const jobs = [low];
    const tables = fake.memory.store.tables;
    try {
      await reached(lowReady, low, "the first render");
      await expect(publishV2Book(deps(store, files, { seed: "b" }), repeatRequest(2))).resolves.toMatchObject({ status: "published" });
      const pendingRequest = repeatRequest(3);
      const original = publishV2Book(deps(store, files, { seed: "c", renderer: pause(retryReady, releaseRetry) }), pendingRequest);
      jobs.push(original);
      await reached(retryReady, original, "the original render");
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

  it("allocates and saves the input before the build, then uploads, then writes once (P1)", async () => {
    const { log, wrappedStore, wrappedFiles, store, files } = logged();
    const d = deps(wrappedStore, wrappedFiles);
    const renderer: JobDeps["renderer"] = async () => { log.push("build"); return fakeRenderer(); };
    const result = await publishV2Book({ ...d, renderer }, request());
    expect(result.status).toBe("published");
    const firstPng = log.indexOf("files.put:image/png");
    expect(log.slice(0, 10)).toEqual(["store.family", "store.findAllocation", "store.history", "store.allocate", "store.findByInputHash",
      "files.get", "store.findAllocation", "files.put:application/json", "build", "store.family"]);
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

  it("gives the next workbook number of the child and records each count, byte and time", async () => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request());
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    const { record } = result;
    expect(store.tables.allocations[0].workbookNumber).toBe(3);
    expect(record).toMatchObject({ httpStatus: 201, status: "published", counts: { pages: 8, questions: 68, itemAnswers: 68, sheets: 4, timeLogs: 2 } });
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
