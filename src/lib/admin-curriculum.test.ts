import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  CURRICULUM_FOUNDERS, CURRICULUM_STAGES, buildCurriculumView, filterTopics, founderFromAdminName, gapText, methodSentences, parseCurriculumAction,
  photoList, remainingOpeners, sentenceParts, signoffWrites, topicRuns, type CurriculumFounder, type CurriculumRows, type SignoffRow,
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
    expect(v.priorReview).toEqual({ first: "3-1", last: "3-5", steps: 17 });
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
    expect(remainingOpeners(L3, [{ ...sheets[0], level: "4" }])).toBe(9);
    expect(v.topics.find((t) => t.number === 11)?.opener).toEqual({ sheet: "101a", status: "sent" });
    expect(photoList(v.openers).split("\n")).toHaveLength(8);
    expect(photoList(v.openers)).toContain("Topic 3-13 (");
    expect(photoList(v.openers)).not.toContain("101a");
  });

  it("reads the method record's sentences and its status", () => {
    const record = { summary: [{ kind: "procedure", text: "Multiply `43 x 2` as on [6a].", cites: ["kumon:C:6a"] }, { kind: "x" }, "bad", { text: "  " }] };
    const v = buildCurriculumView(L3, { ...EMPTY, methods: [{ topic_number: 6, status: "approved", record }] });
    expect(v.topics[5].method).toEqual({ status: "approved", sentences: [{ kind: "procedure", text: "Multiply `43 x 2` as on [6a].", cites: ["6a"] }] });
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
    expect(parse({ action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "cedric" }))
      .toEqual({ ok: true, action: { action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "cedric" } });
    expect(parse({ action: "approve-all-topics", level: "3" })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-level", level: "3", approved: false })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-prior-skip", level: "3", approved: true })).toMatchObject({ ok: true });
    expect(parse({ action: "toggle-missing-sheet", level: "3", sheetCode: "191a", sent: true }))
      .toEqual({ ok: true, action: { action: "toggle-missing-sheet", level: "3", sheetCode: "191a", sent: true } });
  });

  it.each([
    null, [], "x", {}, { action: "toggle-topic", level: "4", topic: 1, approved: true }, { action: "toggle-topic", level: "3", topic: 21, approved: true },
    { action: "toggle-topic", level: "3", topic: "1", approved: true }, { action: "toggle-topic", level: "3", topic: 1 },
    { action: "toggle-level", level: "3", approved: "yes" }, { action: "toggle-missing-sheet", level: "3", sheetCode: "111a", sent: true },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "101a" }, { action: "delete", level: "3" },
    { action: "approve-all-topics", level: "3", founder: "luis" },
  ])("refuses %j", (body) => expect(parse(body).ok).toBe(false));

  it("writes one row for a toggle and 20 for approve all", () => {
    expect(signoffWrites({ action: "toggle-level", level: "3", approved: true }, "savar", L3)).toEqual([{ scope: "level", topic_number: 0, founder: "savar", approved: true }]);
    const all = signoffWrites({ action: "approve-all-topics", level: "3" }, "cedric", L3);
    expect(all.map((r) => r.topic_number)).toEqual(L3.topics.map((t) => t.number));
    expect(all.every((r) => r.scope === "topic" && r.founder === "cedric" && r.approved)).toBe(true);
  });
});

describe("the memory store", () => {
  it("upserts sign-offs and sheets by their keys, and reads admin names", async () => {
    const { store } = memoryCurriculumStore({ names: { u1: "Savar" } });
    const actor = { id: "u1", email: "savar@example.invalid" };
    await store.saveSignoffs("3", [{ scope: "topic", topic_number: 2, founder: "savar", approved: true }], actor, AT);
    await store.saveSignoffs("3", [{ scope: "topic", topic_number: 2, founder: "savar", approved: false }], actor, "2026-11-30T00:00:00.000Z");
    await store.saveSheet("3", "101a", "sent", actor, AT);
    await store.saveSheet("3", "101a", "needed", actor, AT);
    const rows = await store.read({ level: "3", source: "kumon", sourceLevel: "C" });
    expect(rows.signoffs).toEqual([{ level: "3", scope: "topic", topic_number: 2, founder: "savar", approved: false, updated_at: "2026-11-30T00:00:00.000Z", updated_by_email: "savar@example.invalid" }]);
    expect(rows.sheets).toHaveLength(1);
    expect(rows.sheets[0].status).toBe("needed");
    expect(await store.sheets("4")).toEqual([]);
    expect(await store.adminName("u1")).toBe("Savar");
    expect(await store.adminName("toString")).toBeNull();
  });
});
