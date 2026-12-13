import { beforeEach, describe, expect, it } from "vitest";
import { FULL_BOOK_SNAPSHOT } from "@/lib/workbook-v2-publish/full-book";
import type { LiveSnapshot } from "@/lib/workbook-v2-publish/workbook-start";
import {
  VOID_REASON_MAX, makeLevelLive, parseLiveBody, parseStartBody, parseVoidBody, setStartSheet, voidWorkbook,
  type ControlActor, type StartSheetWrite, type WorkbookControlsStore,
} from "./admin-workbook-controls";

// UNI-407: the three audited admin actions behind the admin pages, over a stand-in for their database functions
// (admin_void_workbook, admin_make_bank_level_live, admin_set_child_start_sheet). Every id, name and hash is invented.
const ACTOR: ControlActor = { id: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" };
const BOOK = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const LEVEL = (FULL_BOOK_SNAPSHOT as unknown as { level: { id: string } }).level.id;
const HASH = "a".repeat(64);
const AT = "2026-12-13T20:00:00.000Z";

interface Fake extends WorkbookControlsStore {
  answers: unknown[];
  snapshots: LiveSnapshot[];
  calls: { fn: string; args: unknown[] }[];
}

function fakeStore(): Fake {
  const store: Fake = {
    answers: [], snapshots: [], calls: [],
    async voidWorkbook(...args) { store.calls.push({ fn: "void", args }); return next(); },
    async makeLevelLive(...args) { store.calls.push({ fn: "live", args }); return next(); },
    async setStartSheet(...args) { store.calls.push({ fn: "start", args }); return next(); },
    async liveSnapshot(levelId) {
      store.calls.push({ fn: "snapshot", args: [levelId] });
      return store.snapshots.length > 1 ? store.snapshots.shift()! : store.snapshots[0] ?? { ok: false, problem: "none", notLive: true };
    },
  };
  function next(): unknown {
    const answer = store.answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }
  return store;
}

/** The level's read time and the newest frozen version the page showed: a full freeze, version 4. */
const SNAP = "00000000-0000-4000-8000-00000000005a";
const LIVE_BODY = { expected: AT, snapshotId: SNAP, snapshotVersion: 4 };
const live = (hash = HASH): LiveSnapshot => ({ ok: true, snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, hash });
let store: Fake;
beforeEach(() => { store = fakeStore(); });

describe("parse the request bodies", () => {
  it("takes a reason of 1 to 500 characters to void, trimmed, and nothing else", () => {
    expect(parseVoidBody({ reason: "  Moving to v2  " })).toEqual({ ok: true, reason: "Moving to v2" });
    for (const body of [null, "x", [], {}, { reason: "" }, { reason: "   " }, { reason: 4 }, { reason: "x".repeat(501) }, { reason: { a: 1 } }]) {
      expect(parseVoidBody(body).ok).toBe(false);
    }
    expect(parseVoidBody({ reason: "ok", extra: 1 })).toEqual({ ok: false, line: "The request has fields it should not have: extra." });
  });

  it("takes the level's read time and the frozen version the page showed to make it live", () => {
    expect(parseLiveBody(LIVE_BODY)).toEqual({ ok: true, expected: AT, snapshotId: SNAP, snapshotVersion: 4 });
    expect(parseLiveBody({ ...LIVE_BODY, snapshotId: SNAP.toUpperCase() })).toEqual({ ok: true, expected: AT, snapshotId: SNAP, snapshotVersion: 4 });
    for (const body of [null, {}, { expected: AT }, { ...LIVE_BODY, expected: "yesterday" }, { ...LIVE_BODY, expected: 1 }, { ...LIVE_BODY, levelId: "x" },
      { expected: AT, snapshotVersion: 4 }, { expected: AT, snapshotId: SNAP }, { ...LIVE_BODY, snapshotId: "v4" }, { ...LIVE_BODY, snapshotVersion: 0 },
      { ...LIVE_BODY, snapshotVersion: 1.5 }, { ...LIVE_BODY, snapshotVersion: "4" }]) {
      expect(parseLiveBody(body).ok).toBe(false);
    }
  });

  it("takes a level id and a topic code for a start sheet", () => {
    expect(parseStartBody({ levelId: LEVEL, topicId: " 3-7 " })).toEqual({ ok: true, levelId: LEVEL, topicId: "3-7" });
    for (const body of [null, {}, { levelId: LEVEL }, { levelId: "Bad Level", topicId: "3-7" }, { levelId: LEVEL, topicId: "seven" },
      { levelId: LEVEL, topicId: "3-7", sheetId: "x" }]) {
      expect(parseStartBody(body).ok).toBe(false);
    }
  });
});

describe("void an unshipped v1 workbook", () => {
  it("voids it once and says so in plain words; a retry says it was already voided", async () => {
    store.answers.push({ status: "voided", at: AT, number: 1 }, { status: "already", at: AT, number: 1 });
    expect(await voidWorkbook(store, BOOK, { reason: "Moving to v2" }, ACTOR)).toEqual({
      ok: true, already: false, line: "Workbook 1 is voided. It stays in the history and no longer holds back a v2 book.",
    });
    expect(await voidWorkbook(store, BOOK, { reason: "Moving to v2" }, ACTOR)).toEqual({ ok: true, already: true, line: "Workbook 1 was already voided." });
    expect(store.calls).toEqual([
      { fn: "void", args: [BOOK, "Moving to v2", ACTOR] }, { fn: "void", args: [BOOK, "Moving to v2", ACTOR] },
    ]);
  });

  it("refuses a bad body before it writes, and passes on the database's refusals", async () => {
    expect(await voidWorkbook(store, BOOK, { reason: "" }, ACTOR)).toMatchObject({ ok: false, status: 400 });
    expect(await voidWorkbook(store, "not-a-uuid", { reason: "x" }, ACTOR)).toMatchObject({ ok: false, status: 404 });
    expect(store.calls).toEqual([]);
    store.answers.push({ status: "refused", reason: "the workbook is shipped: only a draft or approved workbook can be voided" }, { status: "not-found" });
    expect(await voidWorkbook(store, BOOK, { reason: "x" }, ACTOR)).toEqual({
      ok: false, status: 409, line: "It was not voided: the workbook is shipped: only a draft or approved workbook can be voided.",
    });
    expect(await voidWorkbook(store, BOOK, { reason: "x" }, ACTOR)).toMatchObject({ ok: false, status: 404 });
  });

  it("answers unavailable for a failed call or an answer of another shape, never a success", async () => {
    store.answers.push(new Error("network"), { status: "voided" }, null, { status: "deleted", number: 1 });
    for (let i = 0; i < 4; i++) expect(await voidWorkbook(store, BOOK, { reason: "x" }, ACTOR)).toMatchObject({ ok: false, status: 503 });
  });
});

describe("make a bank level live", () => {
  it("makes a fully frozen level live once; a retry says it is live already", async () => {
    store.answers.push({ status: "live", version: AT, snapshotVersion: 4 }, { status: "already" });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toEqual({ ok: true, already: false, line: "The level is live, from frozen version 4." });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toEqual({ ok: true, already: true, line: "The level is already live." });
    const read = { expected: AT, snapshotId: SNAP, snapshotVersion: 4 };
    expect(store.calls.map((c) => c.args)).toEqual([[LEVEL, read, ACTOR], [LEVEL, read, ACTOR]]);
  });

  it("refuses a test-only freeze, a stale page, an unknown level and a bad id, and writes nothing itself", async () => {
    store.answers.push({ status: "refused", reason: "version 2, the newest frozen version, is for the placement test only: freeze the whole workbook level first" },
      { status: "not-found" });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toEqual({
      ok: false, status: 409,
      line: "The level did not go live: version 2, the newest frozen version, is for the placement test only: freeze the whole workbook level first.",
    });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toMatchObject({ ok: false, status: 404 });
    expect(await makeLevelLive(store, "Not A Level", LIVE_BODY, ACTOR)).toMatchObject({ ok: false, status: 404 });
    expect(await makeLevelLive(store, LEVEL, {}, ACTOR)).toMatchObject({ ok: false, status: 400 });
    expect(await makeLevelLive(store, LEVEL, { expected: AT }, ACTOR)).toMatchObject({ ok: false, status: 400 });
    store.answers.push({ status: "live" }, new Error("down"));
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toMatchObject({ ok: false, status: 503 });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toMatchObject({ ok: false, status: 503 });
  });
});

describe("make live is bound to the frozen version the page showed", () => {
  it("says a newer freeze came since the page read the level, and makes nothing live", async () => {
    store.answers.push({ status: "refused", reason: "the level was frozen again since the page read it: reload the page" });
    expect(await makeLevelLive(store, LEVEL, LIVE_BODY, ACTOR)).toEqual({
      ok: false, status: 409, line: "The level did not go live: the level was frozen again since the page read it: reload the page.",
    });
  });
});

describe("set a test child's start sheet", () => {
  const write = (sheetId: string, snapshotHash = HASH): StartSheetWrite => ({ childId: CHILD, levelId: LEVEL, topicId: "3-7", sheetId, snapshotHash });

  it("writes the first sheet of the topic in the level's live snapshot, named by its hash", async () => {
    store.snapshots.push(live());
    store.answers.push({ status: "set" });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toEqual({
      ok: true, already: false, line: "The start sheet is set: the first sheet of topic 3-7. Prepare the child's next workbook to make Book 1.",
    });
    expect(store.calls.at(-1)).toEqual({ fn: "start", args: [write("times-facts-3"), ACTOR] });
  });

  it("says a retry found the same start, and reads the snapshot again when a freeze came between", async () => {
    store.snapshots.push(live("b".repeat(64)), live());
    store.answers.push({ status: "refused", code: "snapshot-changed", reason: "the level is not live, or it was frozen again since the page read it" }, { status: "already" });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toEqual({
      ok: true, already: true, line: "The child already starts at the first sheet of topic 3-7.",
    });
    expect(store.calls.filter((c) => c.fn === "start").map((c) => c.args[0])).toEqual([write("times-facts-3", "b".repeat(64)), write("times-facts-3")]);
  });

  it("stops after three freezes in a row with nothing written", async () => {
    store.snapshots.push(live());
    for (let i = 0; i < 3; i++) store.answers.push({ status: "refused", code: "snapshot-changed", reason: "frozen again" });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toEqual({
      ok: false, status: 409, line: "The start sheet was not set: the level kept changing. Reload the page and try again.",
    });
    expect(store.calls.filter((c) => c.fn === "start")).toHaveLength(3);
  });

  it("refuses a real family, a child with a book or a start, and says why in plain words", async () => {
    store.snapshots.push(live());
    const refusals = [
      ["not-test-family", "only a test family's child can be given a start sheet this way"],
      ["v1-child", "the child has a v1 workbook that is not voided"],
      ["has-start", "the child already has a start sheet"],
      ["has-v2-book", "the child has a v2 book"],
    ] as const;
    for (const [code, reason] of refusals) {
      store.answers.push({ status: "refused", code, reason });
      expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toEqual({ ok: false, status: 409, line: `The start sheet was not set: ${reason}.` });
    }
  });

  it("writes nothing for a level that is not live, a topic it lacks or a bad request", async () => {
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toEqual({
      ok: false, status: 409, line: "The start sheet was not set: the level is not live yet.",
    });
    store.snapshots.push(live());
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-99" }, ACTOR)).toEqual({
      ok: false, status: 409, line: "The start sheet was not set: the live version of the level has no topic 3-99.",
    });
    expect(await setStartSheet(store, "nope", { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toMatchObject({ ok: false, status: 404 });
    expect(await setStartSheet(store, CHILD, { topicId: "3-7" }, ACTOR)).toMatchObject({ ok: false, status: 400 });
    expect(store.calls.filter((c) => c.fn === "start")).toEqual([]);
  });

  it("answers unavailable when the snapshot or the write fails", async () => {
    store.snapshots.push({ ok: false, problem: "The child's level has no live snapshot." });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toMatchObject({ ok: false, status: 503 });
    store.snapshots.splice(0, 1, live());
    store.answers.push(new Error("down"), { status: "refused", code: "made-up", reason: "x" });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toMatchObject({ ok: false, status: 503 });
    expect(await setStartSheet(store, CHILD, { levelId: LEVEL, topicId: "3-7" }, ACTOR)).toMatchObject({ ok: false, status: 503 });
  });
});

it("keeps the reason limit the void form uses (src/components/admin-workbook-controls.tsx)", () => {
  expect(VOID_REASON_MAX).toBe(500);
});
