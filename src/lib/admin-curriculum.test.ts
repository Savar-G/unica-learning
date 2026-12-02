import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  CURRICULUM_FOUNDERS, CURRICULUM_STAGES, NOTE_MAX, boardView, buildCurriculumView, curriculumHref, parseCurriculumQuery, replacingTimer, filterTopics, founderFromAdminName, gapText, latestStamp, methodSentences, sameStamp, stampMicros, storedStampFor,
  parseCurriculumAction, photoList, remainingOpeners, sentenceParts, signoffSave, topicRuns, type CurriculumFounder, type CurriculumRows, type SignoffRow,
} from "@/lib/admin-curriculum";
import { CURRICULUM_LEVELS, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { memoryCurriculumStore } from "@/lib/admin-curriculum-store";

// Workbooks > Curriculum (UNI-284): Level 3's files, the view's counts and filters, the founder rules and the store.

const L3 = curriculumLevel("3")!;
const EMPTY: CurriculumRows = { methods: [], signoffs: [], sheets: [] };
const AT = "2026-11-29T20:00:00.000Z";
const sign = (founder: CurriculumFounder, scope: SignoffRow["scope"], topic = 0, approved = true): SignoffRow =>
  ({ level: "3", scope, topic_number: topic, founder, approved, updated_at: AT, updated_by_email: `${founder}@example.invalid` });

describe("Level 3's files", () => {
  it("has 20 topics on pages 1 to 400, 400 ladder sides, 9 missing openers and 69 missing steps", () => {
    expect(L3.topics.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `3-${i + 1}`));
    expect(L3.unicaPages).toEqual([1, 400]);
    expect(L3.ladder).toHaveLength(400);
    for (const t of L3.topics) expect(L3.ladder.filter((l) => l.topic === t.number).map((l) => `${l.sheet}${l.side}`))
      .toEqual(Array.from({ length: 10 }, (_, i) => [`${i + 1}a`, `${i + 1}b`]).flat());
    expect(L3.openers.map((o) => o.sheet)).toEqual(["101a", "121a", "131a", "141a", "151a", "161a", "171a", "181a", "191a"]);
    expect(L3.steps).toHaveLength(69);
    expect(L3.reviewTopics).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps only Unica's sheet codes, never the source's prefix", () => {
    const codes = [...L3.steps.flatMap((s) => s.pages), ...L3.shapeGaps.flatMap((g) => g.pages), ...L3.openers.map((o) => o.sheet)];
    expect(codes.length).toBeGreaterThan(0);
    for (const c of codes) expect(c).toMatch(/^[0-9]{1,4}[ab]$/);
  });

  it("puts each shape gap's pages inside its topic", () => {
    expect(L3.shapeGaps.length).toBeGreaterThan(0);
    for (const g of L3.shapeGaps) for (const p of g.pages) {
      const n = Number.parseInt(p, 10);
      expect(n).toBeGreaterThanOrEqual((g.topic - 1) * 10 + 1);
      expect(n).toBeLessThanOrEqual(g.topic * 10);
    }
  });

  it("marks only Level 3 ready, and knows no other level", () => {
    expect(CURRICULUM_LEVELS.filter((l) => l.ready).map((l) => l.id)).toEqual(["3"]);
    for (const l of ["1", "2", "4", "C", "toString", ""]) expect(curriculumLevel(l)).toBeNull();
  });
});

describe("the founders", () => {
  it.each([["Savar", "savar"], [" cedric ", "cedric"], ["SAVAR", "savar"], ["Luis", null], ["", null], [null, null], [undefined, null], ["Savar G", null]])(
    "%j is %j", (name, founder) => expect(founderFromAdminName(name)).toBe(founder));
});

describe("the view", () => {
  it("starts with every opener needed, every step missing, and nothing signed", () => {
    const v = buildCurriculumView(L3, EMPTY);
    expect(v.counts).toEqual({ openers: 9, methods: 69, savar: 0, cedric: 0, ready: 0, topics: 20 });
    expect(v.priorReview).toMatchObject({ topics: "3-1 to 3-5", photosMissing: false });
    expect(v.priorReview?.items).toEqual(L3.steps
      .filter((s) => s.priorLevelReview && L3.reviewTopics.includes(s.topic))
      .map(({ topic, words, pages }) => ({ topic, words, pages })));
    expect(v.priorReview?.items).toHaveLength(17);
    expect(v.topics.every((t) => t.method.status === "missing")).toBe(true);
  });

  it("skips the prior-level review steps only when both founders confirm", () => {
    const one = buildCurriculumView(L3, { ...EMPTY, signoffs: [sign("savar", "prior_review_skip")] });
    expect(one.counts.methods).toBe(69);
    expect(one.priorSkipped).toBe(false);
    const withdrawn = buildCurriculumView(L3, { ...EMPTY, signoffs: [sign("savar", "prior_review_skip"), sign("cedric", "prior_review_skip", 0, false)] });
    expect(withdrawn.counts.methods).toBe(69);
    const both = buildCurriculumView(L3, { ...EMPTY, signoffs: [sign("savar", "prior_review_skip"), sign("cedric", "prior_review_skip")] });
    expect(both.priorSkipped).toBe(true);
    expect(both.counts.methods).toBe(52);
    // Only topics 1 to 5 lose steps; topic 6 keeps its 3.
    expect(both.topics.find((t) => t.number === 1)?.gaps).toBe(0);
    expect(both.topics.find((t) => t.number === 6)?.gaps).toBe(3);
    expect(both.topics.find((t) => t.number === 1)?.steps.every((s) => s.skipped)).toBe(true);
  });

  it("counts a topic ready only when both founders signed it, and ignores other levels and withdrawn marks", () => {
    const rows: CurriculumRows = { ...EMPTY, signoffs: [
      sign("savar", "topic", 1), sign("cedric", "topic", 1), sign("savar", "topic", 2), sign("cedric", "topic", 3, false),
      { ...sign("cedric", "topic", 2), level: "4" },
    ] };
    const v = buildCurriculumView(L3, rows);
    expect([v.counts.savar, v.counts.cedric, v.counts.ready]).toEqual([2, 1, 1]);
    expect(v.topics[0].signed.savar).toEqual({ at: AT, by: "savar@example.invalid" });
    expect(v.topics[2].signed.cedric).toBeNull();
  });

  it("subtracts sent openers, and the badge counts the same", () => {
    const sheets = [{ level: "3", sheet_code: "101a", status: "sent" as const, updated_at: AT, updated_by_email: "luis@example.invalid" },
      { level: "3", sheet_code: "121a", status: "needed" as const, updated_at: AT, updated_by_email: "" }];
    const v = buildCurriculumView(L3, { ...EMPTY, sheets });
    expect(v.counts.openers).toBe(8);
    expect(remainingOpeners(L3, sheets)).toBe(8);
    expect(remainingOpeners(L3, [{ sheet_code: "999a", status: "sent" }])).toBe(9);
    expect(v.topics.find((t) => t.number === 11)?.opener).toEqual({ sheet: "101a", status: "sent" });
    expect(photoList(v.openers).split("\n")).toHaveLength(8);
    expect(photoList(v.openers)).toContain("Topic 3-13 (");
    expect(photoList(v.openers)).not.toContain("101a");
  });

  it("reads the method record's sentences and its status", () => {
    const record = { summary: [
      { kind: "procedure", text: "Multiply `43 x 2` as on [6a].", cites: ["kumon:C:6a"] },
      { kind: "progression", text: "Then larger numbers.", cites: [], guess: true },
      { kind: "introduces", text: "Not a guess.", cites: [], guess: "yes" },
      { kind: "x" }, "bad", { text: "  " },
    ] };
    const v = buildCurriculumView(L3, { ...EMPTY, methods: [{ topic_number: 6, status: "approved", record }] });
    expect(v.topics[5].method).toEqual({ status: "approved", sentences: [
      { kind: "procedure", text: "Multiply `43 x 2` as on [6a].", cites: ["6a"], guess: false },
      { kind: "progression", text: "Then larger numbers.", cites: [], guess: true },
      { kind: "introduces", text: "Not a guess.", cites: [], guess: false },
    ] });
    expect(methodSentences(null)).toEqual([]);
    expect(methodSentences({ summary: "x" })).toEqual([]);
  });

  it("each stage shows exactly the topics its count counts", () => {
    const pick = fc.subarray([...L3.topics.map((t) => t.number)]);
    fc.assert(fc.property(pick, pick, fc.subarray(L3.openers.map((o) => o.sheet)), fc.boolean(), (s, c, sent, skip) => {
      const rows: CurriculumRows = {
        methods: [],
        signoffs: [...s.map((n) => sign("savar", "topic", n)), ...c.map((n) => sign("cedric", "topic", n)),
          ...(skip ? CURRICULUM_FOUNDERS.map((f) => sign(f, "prior_review_skip")) : [])],
        sheets: sent.map((sheet_code) => ({ level: "3", sheet_code, status: "sent" as const, updated_at: AT, updated_by_email: "" })),
      };
      const v = buildCurriculumView(L3, rows);
      expect(filterTopics(v.topics, "openers")).toHaveLength(v.counts.openers);
      expect(filterTopics(v.topics, "methods").reduce((n, t) => n + t.gaps, 0)).toBe(v.counts.methods);
      expect(filterTopics(v.topics, "savar")).toHaveLength(v.counts.savar);
      expect(filterTopics(v.topics, "cedric")).toHaveLength(v.counts.cedric);
      expect(filterTopics(v.topics, "ready")).toHaveLength(v.counts.ready);
      expect(v.counts.ready).toBeLessThanOrEqual(Math.min(v.counts.savar, v.counts.cedric));
      for (const stage of CURRICULUM_STAGES) for (const t of filterTopics(v.topics, stage)) expect(v.topics).toContain(t);
    }));
  });
});

describe("words", () => {
  it.each([[0, "Complete"], [1, "1 gap"], [3, "3 gaps"]])("%i gaps read %j", (n, text) => expect(gapText(n)).toBe(text));

  it("writes topic runs", () => {
    expect(topicRuns("3", [11, 13, 14, 15, 16, 17, 18, 19, 20])).toBe("3-11 and 3-13 to 3-20");
    expect(topicRuns("3", [1])).toBe("3-1");
    expect(topicRuns("3", [5, 1, 2, 9])).toBe("3-1 to 3-2, 3-5 and 3-9");
    expect(topicRuns("3", [])).toBe("");
  });

  it("splits a sentence into text, math and page tokens, and joins back to the same text", () => {
    expect(sentenceParts("[1a] opens with `3 + 2 =` and `43 × 2`.")).toEqual([
      { kind: "page", text: "1a" }, { kind: "text", text: " opens with " }, { kind: "math", text: "3 + 2 =" },
      { kind: "text", text: " and " }, { kind: "math", text: "43 × 2" }, { kind: "text", text: "." },
    ]);
    fc.assert(fc.property(fc.string(), (s) => {
      const back = sentenceParts(s).map((p) => (p.kind === "math" ? `\`${p.text}\`` : p.kind === "page" ? `[${p.text}]` : p.text)).join("");
      expect(back).toBe(s);
    }));
  });
});

describe("the API's actions", () => {
  const parse = (body: unknown) => parseCurriculumAction(body, curriculumLevel);

  it("accepts each action on Level 3", () => {
    expect(parse({ action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "cedric", expectedUpdatedAt: null }))
      .toEqual({ ok: true, action: { action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "cedric", expectedUpdatedAt: null } });
    expect(parse({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-level", level: "3", approved: false, expectedUpdatedAt: null })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-prior-skip", level: "3", approved: true, expectedUpdatedAt: null })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-missing-sheet", level: "3", sheetCode: "191a", sent: true }))
      .toEqual({ ok: true, action: { action: "toggle-missing-sheet", level: "3", sheetCode: "191a", sent: true } });
  });

  it("keeps a note on a single sign-off and the time the page saw, microseconds and all", () => {
    expect(parse({ action: "toggle-level", level: "3", approved: true, note: "Checked on paper.", expectedUpdatedAt: null }))
      .toEqual({ ok: true, action: { action: "toggle-level", level: "3", approved: true, note: "Checked on paper.", expectedUpdatedAt: null } });
    expect(parse({ action: "toggle-topic", level: "3", topic: 2, approved: true, note: "x".repeat(NOTE_MAX), expectedUpdatedAt: null }).ok).toBe(true);
    const pg = "2026-11-29T20:00:00.123456+00:00";
    expect(parse({ action: "approve-all-topics", level: "3", expectedUpdatedAt: pg }))
      .toEqual({ ok: true, action: { action: "approve-all-topics", level: "3", expectedUpdatedAt: pg } });
  });

  it.each([
    // Extra or contradictory keys, a note of the wrong type or length, a note where none is taken.
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: null, approved: false },
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: null, topicNumber: 4 },
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: null, sheetCode: "101a" },
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: null, note: "all" },
    { action: "approve-all-topics", level: "3" },
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: "yesterday" },
    { action: "toggle-topic", level: "3", topic: 1, approved: true, expectedUpdatedAt: null, note: { text: "x" } },
    { action: "toggle-topic", level: "3", topic: 1, approved: true, expectedUpdatedAt: null, note: "x".repeat(NOTE_MAX + 1) },
    { action: "toggle-topic", level: "3", topic: 1, approved: true, expectedUpdatedAt: null, sheetCode: "101a" },
    // Every sign-off sends the time it saw.
    { action: "toggle-topic", level: "3", topic: 1, approved: true },
    { action: "toggle-level", level: "3", approved: true },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "101a", sent: true, note: "sent" },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "101a", sent: true, founder: "savar" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: null, __proto__: { x: 1 } },
    Object.assign(Object.create({ inherited: true }), { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: null }),
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: 5 },
  ])("refuses the strict body %j", (body) => expect(parse(body).ok).toBe(false));

  it.each([
    null, [], "x", {}, { action: "toggle-topic", level: "4", topic: 1, approved: true, expectedUpdatedAt: null },
    { action: "toggle-topic", level: "3", topic: 21, approved: true, expectedUpdatedAt: null },
    { action: "toggle-topic", level: "3", topic: "1", approved: true, expectedUpdatedAt: null }, { action: "toggle-topic", level: "3", topic: 1, expectedUpdatedAt: null },
    { action: "toggle-level", level: "3", approved: "yes", expectedUpdatedAt: null }, { action: "toggle-missing-sheet", level: "3", sheetCode: "111a", sent: true },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "101a" }, { action: "delete", level: "3" },
    { action: "approve-all-topics", level: "3", founder: "luis", expectedUpdatedAt: null },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-11-29T20:00:00+16:00" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-11-29T20:00:00-16:00" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-11-29T20:00:00+15:60" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-11-29T20:00:00.1234567Z" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-11-29T20:00:00" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: "2026-02-31T20:00:00Z" },
    { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: " 2026-11-29T20:00:00Z " },
  ])("refuses %j", (body) => expect(parse(body).ok).toBe(false));

  it("compares stored times to the microsecond, in either spelling", () => {
    expect(stampMicros("2026-11-29T20:00:00.123456+00:00") - stampMicros("2026-11-29T20:00:00.123455+00:00")).toBe(1);
    expect(stampMicros("2026-11-29 20:00:00.5+00")).toBe(stampMicros("2026-11-29T20:00:00.500000Z"));
    expect(stampMicros("2026-11-29T12:00:00-08:00")).toBe(stampMicros("2026-11-29T20:00:00Z"));
    expect(stampMicros("2026-11-29T20:00:00+15:59")).toBe(stampMicros("2026-11-29T04:01:00Z"));
    expect(stampMicros("2026-11-29T20:00:00-15:59")).toBe(stampMicros("2026-11-30T11:59:00Z"));
    expect(stampMicros("2026-11-29T20:00:00.000Z")).toBe(Date.parse("2026-11-29T20:00:00.000Z") * 1000);
    expect(stampMicros("yesterday")).toBeNaN();
    expect(stampMicros("2026-11-29T20:00:00+16:00")).toBeNaN();
    expect(stampMicros("2026-11-29T20:00:00.1234567Z")).toBeNaN();
    expect(stampMicros("2026-02-31T20:00:00Z")).toBeNaN();
    // Preserves the original PostgreSQL timestamp string verbatim without Date normalization.
    const pg = "2026-11-29 20:00:00.123456+00";
    const ok = parse({ action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: pg });
    expect(ok).toEqual({ ok: true, action: { action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: pg } });
    // Two times in one millisecond: Date would call them the same.
    expect(sameStamp("2026-11-29T20:00:00.123456+00:00", "2026-11-29T20:00:00.123457+00:00")).toBe(false);
    expect(sameStamp("2026-11-29T20:00:00.123456+00:00", "2026-11-29 20:00:00.123456+00")).toBe(true);
    expect(sameStamp(null, null)).toBe(true);
    expect(sameStamp(null, AT)).toBe(false);
    expect(latestStamp(["2026-11-29T20:00:00.123456+00:00", "2026-11-29T20:00:00.123457+00:00", "2026-11-29T20:00:00.1234+00:00"])).toBe("2026-11-29T20:00:00.123457+00:00");
    expect(latestStamp([])).toBeNull();
  });

  it("compares Approve all with the latest topic row, and a single sign-off with its own row", () => {
    const later = "2026-11-30T09:00:00.000Z";
    const stamps = [{ scope: "topic" as const, topic_number: 3, updated_at: AT }, { scope: "topic" as const, topic_number: 7, updated_at: later },
      { scope: "level" as const, topic_number: 0, updated_at: "2026-12-01T00:00:00.000Z" }];
    expect(storedStampFor({ scope: "topic", topics: [1, 2, 3] }, stamps)).toBe(later);
    expect(storedStampFor({ scope: "topic", topics: [3] }, stamps)).toBe(AT);
    expect(storedStampFor({ scope: "topic", topics: [4] }, stamps)).toBeNull();
    expect(storedStampFor({ scope: "level", topics: [0] }, stamps)).toBe("2026-12-01T00:00:00.000Z");
    expect(storedStampFor({ scope: "prior_review_skip", topics: [0] }, stamps)).toBeNull();
  });

  it("gives the view each founder's stored times, withdrawn rows too", () => {
    const later = "2026-11-30T09:00:00.000Z";
    const v = buildCurriculumView(L3, { ...EMPTY, signoffs: [sign("savar", "topic", 2), { ...sign("savar", "topic", 5, false), updated_at: later }, sign("cedric", "level")] });
    expect(v.topicStamps).toEqual({ savar: later, cedric: null });
    expect(v.topics[4].stamps).toEqual({ savar: later, cedric: null });
    expect(v.topics[4].signed.savar).toBeNull();
    expect(v.levelStamps).toEqual({ savar: null, cedric: AT });
    expect(v.priorStamps).toEqual({ savar: null, cedric: null });
  });

  it("plans one row for a toggle and 20 for approve all", () => {
    expect(signoffSave({ action: "toggle-level", level: "3", approved: true, note: "ok", expectedUpdatedAt: AT }, "savar", L3))
      .toEqual({ scope: "level", founder: "savar", topics: [0], approved: true, note: "ok", expectedUpdatedAt: AT });
    expect(signoffSave({ action: "toggle-topic", level: "3", topic: 4, approved: false, expectedUpdatedAt: null }, "savar", L3))
      .toEqual({ scope: "topic", founder: "savar", topics: [4], approved: false, note: "", expectedUpdatedAt: null });
    const all = signoffSave({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }, "cedric", L3);
    expect(all).toMatchObject({ scope: "topic", founder: "cedric", approved: true, note: "" });
    expect(all.topics).toEqual(L3.topics.map((t) => t.number));
  });
});

describe("the memory store", () => {
  const actor = { id: "u1", email: "savar@example.invalid" };
  const save = (topics: number[], approved: boolean, expectedUpdatedAt: string | null, note = "") =>
    ({ scope: "topic" as const, founder: "savar" as const, topics, approved, note, expectedUpdatedAt });

  it("compares and saves in one step, keeps notes, and reads sheets and admin names", async () => {
    const { store } = memoryCurriculumStore({ names: { u1: "Savar" } });
    const first = await store.saveSignoffs("3", save([2], true, null), actor, AT);
    expect(first).toEqual({ status: "saved", updatedAt: AT });
    expect(await store.saveSignoffs("3", save([2], false, null, "Withdrawn"), actor, "2026-11-30T00:00:00.000Z")).toEqual({ status: "stale" });
    expect(await store.saveSignoffs("3", save([2], false, AT, "Withdrawn"), actor, "2026-11-30T00:00:00.000Z")).toEqual({ status: "saved", updatedAt: "2026-11-30T00:00:00.000Z" });
    // Approve all keeps each row's note.
    expect(await store.saveSignoffs("3", save([1, 2], true, "2026-11-30T00:00:00.000Z"), actor, "2026-11-30T01:00:00.000Z")).toMatchObject({ status: "saved" });
    await store.saveSheet("3", "101a", "sent", actor, AT);
    await store.saveSheet("3", "101a", "needed", actor, AT);
    const rows = await store.read({ level: "3", source: "kumon", sourceLevel: "C" });
    expect(rows.signoffs.find((s) => s.topic_number === 2)).toMatchObject({ approved: true, note: "Withdrawn", updated_at: "2026-11-30T01:00:00.000Z" });
    expect(rows.signoffs).toHaveLength(2);
    expect(await store.openerSheets("3", ["101a", "121a"])).toEqual([{ sheet_code: "101a", status: "needed" }]);
    expect(rows.sheets).toHaveLength(1);
    expect(await store.openerSheets("4", ["101a"])).toEqual([]);
    expect(await store.adminName("u1")).toBe("Savar");
    expect(await store.adminName("toString")).toBeNull();
  });

  it("a delayed write with an older clock still gets the latest time, so a stale Approve all is refused", async () => {
    const { store, state } = memoryCurriculumStore();
    // Tab A withdraws topic 3 at 10:00 and approves topic 4 at 10:20; the page shows 10:20 as the latest.
    await store.saveSignoffs("3", save([3], false, null), actor, "2026-11-30T10:00:00.000Z");
    const seen = await store.saveSignoffs("3", save([4], true, null), actor, "2026-11-30T10:20:00.000Z");
    expect(seen).toEqual({ status: "saved", updatedAt: "2026-11-30T10:20:00.000Z" });
    // A slow request from tab B (its clock read 10:15) lands after: it withdraws topic 5.
    const late = await store.saveSignoffs("3", save([5], false, null), actor, "2026-11-30T10:15:00.000Z");
    expect(late.status).toBe("saved");
    const lateAt = late.status === "saved" ? late.updatedAt : "";
    expect(stampMicros(lateAt)).toBeGreaterThan(stampMicros("2026-11-30T10:20:00.000Z"));
    // Tab A, which last saw 10:20, presses Approve all: refused, and topic 5 stays withdrawn.
    expect(await store.saveSignoffs("3", save(L3.topics.map((t) => t.number), true, "2026-11-30T10:20:00.000Z"), actor, "2026-11-30T10:30:00.000Z"))
      .toEqual({ status: "stale" });
    expect(state.signoffs.find((s) => s.topic_number === 5)?.approved).toBe(false);
    // With the time it sees after a refresh, it saves.
    expect(await store.saveSignoffs("3", save(L3.topics.map((t) => t.number), true, lateAt), actor, "2026-11-30T10:31:00.000Z")).toMatchObject({ status: "saved" });
  });
});

describe("the page's address", () => {
  const numbers = L3.topics.map((t) => t.number);

  it("reads ?stage= and ?topic=, and anything else is the default", () => {
    expect(parseCurriculumQuery({ stage: "methods", topic: "6" }, numbers)).toEqual({ stage: "methods", topic: 6 });
    expect(parseCurriculumQuery({}, numbers)).toEqual({ stage: "all", topic: null });
    for (const topic of ["0", "21", "6.5", "-1", "06x", "", "toString", ["6", "7"]]) expect(parseCurriculumQuery({ topic }, numbers).topic).toBeNull();
    for (const stage of ["toString", "OPENERS", ["openers"], ""]) expect(parseCurriculumQuery({ stage }, numbers).stage).toBe("all");
  });

  it("writes the address back, so a parsed address gives the same link", () => {
    expect(curriculumHref({})).toBe("/admin/curriculum");
    expect(curriculumHref({ stage: "all", topic: 6 })).toBe("/admin/curriculum?topic=6");
    expect(curriculumHref({ stage: "openers", topic: 13 })).toBe("/admin/curriculum?stage=openers&topic=13");
    for (const stage of CURRICULUM_STAGES) for (const topic of [null, 1, 20]) {
      const q = Object.fromEntries(new URL(curriculumHref({ stage, topic }), "https://x.invalid").searchParams);
      expect(parseCurriculumQuery(q, numbers)).toEqual({ stage, topic });
    }
  });

  it("sends the browser only the cards: no ladder, steps, gaps or sentences", () => {
    const record = { summary: [{ kind: "procedure", text: "A sentence only the detail shows.", cites: [] }] };
    const view = buildCurriculumView(L3, { ...EMPTY, methods: [{ topic_number: 6, status: "approved", record }] });
    const cards = boardView(view);
    const json = JSON.stringify(cards);
    for (const word of ['"ladder"', '"steps":[', '"shapeGaps"', '"sentences"', '"method"', "A sentence only the detail shows", L3.steps[0].neededToFill, L3.ladder[0].step]) expect(json).not.toContain(word);
    for (const t of cards.topics) expect(Object.keys(t).sort()).toEqual(["code", "gapText", "gaps", "methodStatus", "number", "opener", "priorReview", "signed", "stamps", "title", "unicaPages"]);
    expect(cards.topics[5]).toMatchObject({ number: 6, code: "3-6", methodStatus: "approved", gaps: view.topics[5].gaps });
    expect(cards.counts).toEqual(view.counts);
    // The cards are a small part of the whole view.
    expect(json.length).toBeLessThan(JSON.stringify(view).length / 4);
  });
});

describe("the copy message's timer", () => {
  afterEach(() => vi.useRealTimers());

  it("a new schedule cancels the earlier one, so a short timer never clears a later message", () => {
    vi.useFakeTimers();
    const timer = replacingTimer();
    const cleared: string[] = [];
    timer.schedule(() => cleared.push("copied"), 3000);
    timer.schedule(() => cleared.push("failed"), 15000);
    vi.advanceTimersByTime(3000);
    expect(cleared).toEqual([]);
    expect(timer.pending).toBe(true);
    vi.advanceTimersByTime(12000);
    expect(cleared).toEqual(["failed"]);
    expect(timer.pending).toBe(false);
  });

  it("cancel (the card leaving the page) stops the pending timer", () => {
    vi.useFakeTimers();
    const timer = replacingTimer();
    const fn = vi.fn();
    timer.schedule(fn, 3000);
    timer.cancel();
    vi.advanceTimersByTime(20000);
    expect(fn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    timer.cancel();
  });
});
