import { describe, expect, it } from "vitest";
import { lateStartQueue } from "@/lib/workbook-v2/testing/late-start";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { LEVEL_5_PAGE_LAYOUT } from "@/lib/workbook-v2/build/book-input";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT, fullRequest, lateRequest } from "@/lib/workbook-v2-publish/publish.fixtures";
import type { PublishRequest } from "@/lib/workbook-v2-publish/types";
import { NATIVE_PAGES_PER_DAY, nativeSavedInput, proofOnlyWithoutPins, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import { LEVEL_TITLES, MAX_BULLETS, coverBullets, coverModel, coverName, madeFromLabel, madeFromParagraph, pageRuns, planRows, storedCoverFacts, type CoverDay, type CoverInput } from "./cover-model";

const topic = (n: number, title = `Invented topic ${n}`) => ({ id: `topic-${n}`, code: `3-${n}`, title });
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const day = (n: number, topics: CoverDay["topics"], pages = span(9 * (n - 1) + 1, 9 * n)): CoverDay => ({ day: n, topics, pages });
const tenDays = (): CoverDay[] => Array.from({ length: 10 }, (_, i) => day(i + 1, [topic(i < 5 ? 2 : 3, i < 5 ? "Times tables up to 3" : "Times tables up to 5")]));
const input = (o: Partial<CoverInput> = {}): CoverInput => ({ child: "Ava", book: 1, levelName: "3", days: tenDays(), ...o });

/** Every text of a model, for the checks that hold for all of them. */
const textsOf = (model: ReturnType<typeof coverModel>): string[] => {
  const { front, plan } = model;
  return [front.brand, front.headline.lead, front.headline.mark, front.book, front.topic, front.label, front.paragraph, ...front.bullets,
    plan.title, plan.continued, ...Object.values(plan.head), ...plan.rows.flatMap((r) => [r.day, r.topic, r.short, r.pages]), plan.howTitle, ...plan.steps.flatMap((s) => [s.title, s.body]), plan.note.lead, plan.note.body];
};

describe("the words of the front cover", () => {
  it("say where Book 1 comes from: the placement test", () => {
    expect(madeFromLabel("Ava", 1)).toBe("Made from Ava's placement test");
    expect(madeFromParagraph("Ava", 1, "3")).toBe("Ava's placement test showed where to start in Level 3. This workbook includes the following:");
  });

  it("say where a later book comes from: the last workbook, and not that the child finished it", () => {
    expect(madeFromLabel("Ava", 2)).toBe("Made from Ava's last workbook");
    expect(madeFromParagraph("Ava", 2, "3")).toBe("This book follows Book 1 of Level 3. This workbook includes the following:");
    expect(madeFromParagraph("Ava", 4, "Calc 1")).toBe("This book follows Book 3 of Calc 1. This workbook includes the following:");
  });

  it("put the level, the book and the level title on the cover, and the level again when there is no title", () => {
    const front = coverModel(input({ book: 4, levelTitle: "Multiplication and division" })).front;
    expect(front).toMatchObject({ brand: "Unica Learning", headline: { lead: "Level ", mark: "3" }, book: "Book 4", topic: "Multiplication and division" });
    expect(coverModel(input()).front.topic).toBe("Multiplication and division");
    expect(coverModel(input({ levelName: "4" })).front.topic).toBe("Level 4");
    expect(coverModel(input({ levelName: "Calc 1" })).front.topic).toBe("Calc 1");
    expect(coverModel(input({ levelName: "12" })).front.headline).toEqual({ lead: "Level ", mark: "12" });
    expect(coverModel(input({ levelName: "Calc 1" })).front.headline).toEqual({ lead: "Calc ", mark: "1" });
  });

  it("print Fractions under the book number of a Level 5 book, not the level again", () => {
    expect(LEVEL_TITLES["5"]).toBe("Fractions");
    const front = coverModel(input({ levelName: "5" })).front;
    expect(front).toMatchObject({ headline: { lead: "Level ", mark: "5" }, book: "Book 1", topic: "Fractions" });
    expect(coverModel(input({ levelName: "5", book: 2 })).front).toMatchObject({ book: "Book 2", topic: "Fractions" });
    // A title the caller gives still wins, and a level next to 5 keeps its own fallback.
    expect(coverModel(input({ levelName: "5", levelTitle: "Invented title" })).front.topic).toBe("Invented title");
    expect(coverModel(input({ levelName: "6" })).front.topic).toBe("Level 6");
  });

  it("print only the first word of the name, in composed letters, never a last name", () => {
    expect(coverName("  Ava \n\t Rose\r\n ")).toBe("Ava");
    expect(coverName("Ava-Rose Lee")).toBe("Ava-Rose");
    expect(coverName("Zoe\u0301")).toBe("Zo\u00e9");
    const front = coverModel(input({ child: "Ava\n\nRose", book: 2 })).front;
    expect(front.label).toBe("Made from Ava's last workbook");
    expect(coverModel(input({ child: " Ava\tRose " })).child).toBe("Ava");
    expect(() => coverModel(input({ child: "\n\t " }))).toThrow(/first name/);
  });

  it("keep a long name whole", () => {
    const front = coverModel(input({ child: " Maximiliana-Rose " })).front;
    expect(front.label).toBe("Made from Maximiliana-Rose's placement test");
    expect(front.paragraph.startsWith("Maximiliana-Rose's placement test showed")).toBe(true);
  });

  it("list one bullet for a book of one topic, and the first 5 distinct titles in book order for more", () => {
    expect(coverBullets([day(1, [topic(4)]), day(2, [topic(4)])])).toEqual(["Invented topic 4"]);
    const many = [day(1, [topic(1), topic(2)]), day(2, [topic(2), topic(3), topic(4)]), day(3, [topic(5), topic(6), topic(7)])];
    expect(coverBullets(many)).toEqual(["Invented topic 1", "Invented topic 2", "Invented topic 3", "Invented topic 4", "Invented topic 5"]);
    expect(coverBullets(many)).toHaveLength(MAX_BULLETS);
    // Two topics with one title are one bullet.
    expect(coverBullets([day(1, [topic(1, "Same title"), topic(2, "Same title")])])).toEqual(["Same title"]);
  });

  it("refuse a cover with no name, book number or day, or a day with no topic or page", () => {
    expect(() => coverModel(input({ child: "  " }))).toThrow(/first name/);
    expect(() => coverModel(input({ book: 0 }))).toThrow(/book number/);
    expect(() => coverModel(input({ days: [] }))).toThrow(/days/);
    expect(() => coverModel(input({ days: [day(1, [])] }))).toThrow(/topics and pages/);
    expect(() => coverModel(input({ days: [day(1, [topic(1)], [])] }))).toThrow(/topics and pages/);
  });
});

describe("the plan of the days", () => {
  it("has a row a day with its topic and its pages, and a title with the number of days", () => {
    const plan = coverModel(input()).plan;
    expect(plan.title).toBe("10-day workbook plan");
    expect(plan.continued).toBe("10-day workbook plan, continued");
    expect(plan.rows).toHaveLength(10);
    expect(plan.rows[0]).toEqual({ day: "Day 1", topic: "3-2 · Times tables up to 3", short: "3-2 · Times tables up to 3", pages: "1–9" });
    expect(plan.rows[9]).toEqual({ day: "Day 10", topic: "3-3 · Times tables up to 5", short: "3-3 · Times tables up to 5", pages: "82–90" });
  });

  it("joins the topics of a day with commas, and has the codes and the first title for a plan that needs the room", () => {
    expect(planRows([day(3, [topic(4, "Times tables up to 9"), topic(5, "Two digits by one digit"), topic(6)], span(19, 28))])).toEqual([
      { day: "Day 3", topic: "3-4 · Times tables up to 9, 3-5 · Two digits by one digit, 3-6 · Invented topic 6", short: "3-4 · Times tables up to 9, 3-5, 3-6", pages: "19–28" },
    ]);
  });

  it("prints the page numbers that the pages print: one run, or the runs of a day that jumps", () => {
    expect(pageRuns(span(1, 12))).toBe("1–12");
    // A book that starts late in the level prints its bank pages.
    expect(pageRuns(span(341, 348))).toBe("341–348");
    // A repeat of an earlier sheet is a second run.
    expect(pageRuns([...span(41, 48), 13, 14])).toBe("41–48, 13–14");
    expect(pageRuns([13, 14, 41, 42, 43, 44, 7, 8])).toBe("13–14, 41–44, 7–8");
    expect(pageRuns([5])).toBe("5");
    expect(planRows([day(4, [topic(2), topic(5)], [...span(41, 48), 13, 14])])[0].pages).toBe("41–48, 13–14");
  });

  it("has no em dash and no word of its own outside the model", () => {
    for (const text of textsOf(coverModel(input({ book: 2, levelTitle: "Multiplication and division" })))) {
      expect(text).not.toMatch(/\u2014/);
      expect(text.trim()).not.toBe("");
    }
  });
});

describe("the cover facts of a stored book", () => {
  const tokens = (count: number) => Array.from({ length: 2 * count }, (_, i) => `cover${String(i).padStart(19, "0")}`);
  const stored = (request: PublishRequest = fullRequest()) => {
    const made = allocationOf(request, { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens(request.sheets.length), allocatedAt: "2026-12-01T00:00:00Z", parentId: PARENT });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const { allocation, inputHash } = made.candidate;
    return {
      raw: JSON.parse(new TextDecoder().decode(made.input)) as unknown,
      book: { snapshotId: allocation.snapshotId, snapshotHash: allocation.snapshotHash, inputHash, pagesPerDay: allocation.pagesPerDay },
    };
  };

  it("are made again from the saved input with the plan that made the book", () => {
    const { raw, book } = stored();
    const facts = storedCoverFacts(raw, book);
    if (!facts.ok) throw new Error(facts.reason);
    expect(facts.levelName).toBe("3");
    expect(facts.facts.interiorPages).toBe(108);
    expect(facts.facts.days.map((d) => [d.day, d.startPage, d.endPage])).toEqual(Array.from({ length: 9 }, (_, i) => [i + 1, 12 * i + 1, 12 * i + 12]));
    expect(facts.facts.days[0].topics.map((t) => t.code)).toEqual(["3-1", "3-2", "3-3"]);
    // This Book 1 starts at bank page 1, so its printed pages are its places in the booklet.
    expect(facts.days.map((d) => [d.day, d.pages[0], d.pages.at(-1)])).toEqual(Array.from({ length: 9 }, (_, i) => [i + 1, 12 * i + 1, 12 * i + 12]));
    const model = coverModel({ child: "Ava", book: 1, levelName: facts.levelName, days: facts.days });
    expect(model.front.bullets).toEqual(["Number facts", "Dividing in brackets", "Multiplying 2 digits by 1 digit"]);
    expect(model.plan.title).toBe("9-day workbook plan");
    expect(model.plan.rows[0]).toEqual({
      day: "Day 1", topic: "3-1 · Number facts, 3-2 · Dividing in brackets, 3-3 · Multiplying 2 digits by 1 digit", short: "3-1 · Number facts, 3-2, 3-3", pages: "1–12",
    });
  });

  it("print the bank pages of a book that starts late in the level, not its places in the booklet", () => {
    const { raw, book } = stored(lateRequest(lateStartQueue(18), [4, 4, 4, 4, 4, 4, 4, 2], 8));
    const facts = storedCoverFacts(raw, book);
    if (!facts.ok) throw new Error(facts.reason);
    // Topic 18 starts at sheet 171 of the level, on bank page 341; the booklet starts at its page 1.
    expect(facts.facts.days[0]).toMatchObject({ startPage: 1, endPage: 8 });
    const rows = coverModel({ child: "Ava", book: 2, levelName: facts.levelName, days: facts.days }).plan.rows;
    expect(rows.map((r) => r.pages)).toEqual(["341–348", "349–356", "357–364", "365–372", "373–380", "381–388", "389–396", "397–400"]);
  });

  it("uses the physical worksheet footers in the Level 5 plan even when the bank starts at page 141", () => {
    const side = (id: string) => ({
      template: "book-lcm-1x8", instruction: "Find the least common multiple.",
      rowFit: "balanced", rows: [{ id, shape: "lcm.pair", items: 2, limits: { numbers: { min: 2, max: 6 }, form: "shared-factor" } }],
    });
    const snapshot = {
      format: 1, id: "late-fractions", level: { id: "level-5", name: "5" },
      topics: [{ id: "late-topic", code: "5-8", title: "Common multiples", sheets: ["first", "next"] }],
      sheets: [{ id: "first", firstPage: 141, front: side("first-front"), back: side("first-back") },
        { id: "next", firstPage: 143, front: side("next-front"), back: side("next-back") }],
    };
    const request = {
      bookId: "proof-book", childId: "proof-child", pageLayout: LEVEL_5_PAGE_LAYOUT,
      sheets: snapshot.sheets.map(({ id }) => ({ sheetId: id, attempt: 1, startsDay: true, qr: { front: id + "-front", back: id + "-back" } })),
    };
    const planned = planBook({ snapshot, book: request }, undefined, undefined, { legacyContent: true });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const facts = storedCoverFacts({ format: 1, snapshot, book: request }, {
      snapshotId: planned.snapshot.id, snapshotHash: planned.snapshot.hash, inputHash: planned.inputHash, pagesPerDay: 2,
    });
    if (!facts.ok) throw new Error(facts.reason);
    expect(planned.pages.map(page => page.regions.find(region => region.role === "footer")?.ink[0]))
      .toEqual([3, 4, 5, 6].map(page => expect.objectContaining({ text: `Page ${page}` })));
    expect(coverModel(input({ levelName: "5", days: facts.days })).plan.rows.map(row => row.pages)).toEqual(["3–4", "5–6"]);
  });

  it("does not count a saved practice-only sheet as a repeat in storedCoverFacts (UNI-328)", () => {
    const base = lateRequest([{ sheetId: "topic-20-sheet-3" }, { sheetId: "topic-20-sheet-10" }], [2], 8);
    const repeatAndPractice: PublishRequest = {
      ...base,
      sheets: [
        { sheetId: "topic-20-sheet-3", attempt: 2, day: 1, startsDay: true, reason: "repeat" },
        { sheetId: "topic-20-sheet-10", attempt: 2, day: 1, startsDay: false, reason: "practice" },
      ],
    };
    const { raw, book } = stored(repeatAndPractice);
    const facts = storedCoverFacts(raw, book);
    if (!facts.ok) throw new Error(facts.reason);
    expect(facts.facts.days).toHaveLength(1);
    expect(facts.facts.days[0].sheets).toBe(2);
    expect(facts.facts.days[0].repeatCount).toBe(1);
  });

  it("are planned again for an approved book with no composition (no exact faces), as before", () => {
    const request = fullRequest();
    const approval = {
      id: "synthetic-approval", approvedBy: "11111111-1111-4111-8111-111111111111", digest: "d".repeat(64),
      release: { id: "synthetic-release", name: "synthetic", version: 1, contentHash: "c".repeat(64), manifestHash: "e".repeat(64) },
      issue: { id: "synthetic-issue", authorizedBy: "22222222-2222-4222-8222-222222222222" },
    };
    const made = allocationOf(request, {
      workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens(request.sheets.length), allocatedAt: "2026-12-01T00:00:00Z",
      parentId: PARENT, historyVersion: "1", approval,
    });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const raw = JSON.parse(new TextDecoder().decode(made.input)) as { approval?: { composition?: unknown } };
    expect(raw.approval).toMatchObject({ id: "synthetic-approval" });
    expect(raw.approval?.composition).toBeUndefined();
    const { allocation, inputHash } = made.candidate;
    const facts = storedCoverFacts(raw, { snapshotId: allocation.snapshotId, snapshotHash: allocation.snapshotHash, inputHash, pagesPerDay: allocation.pagesPerDay });
    if (!facts.ok) throw new Error(facts.reason);
    expect(facts.facts.interiorPages).toBe(108);
  });

  it("refuse an input that is not the book's: another hash, another snapshot, or no input at all", () => {
    const { raw, book } = stored();
    expect(storedCoverFacts(raw, { ...book, inputHash: "0".repeat(64) })).toEqual({ ok: false, reason: expect.stringMatching(/not the input the book was made from/) });
    expect(storedCoverFacts(raw, { ...book, snapshotHash: "0".repeat(64) })).toEqual({ ok: false, reason: expect.stringMatching(/another snapshot/) });
    expect(storedCoverFacts({ format: 2 }, book)).toEqual({ ok: false, reason: expect.stringMatching(/cannot be read/) });
  });
});

describe("the cover facts of a book the native publisher saved", () => {
  const native = nativeSavedInput();
  const stored = (o: Partial<{ snapshotId: string; snapshotHash: string; inputHash: string }> = {}) =>
    ({ snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, inputHash: native.inputHash, pagesPerDay: NATIVE_PAGES_PER_DAY, ...o });

  it("has proof-only sides with sealed recipe IDs and exact pins on every sheet", () => {
    for (const sheet of native.saved.snapshot.sheets) {
      for (const side of ["front", "back"] as const) {
        expect(sheet[side]).toMatchObject({ proofOnly: true, presentationRecipeId: expect.stringMatching(/^[0-9a-f]{64}$/) });
      }
    }
    for (const sheet of native.saved.book.sheets) expect(sheet).toMatchObject({ pins: { front: expect.any(Array), back: expect.any(Array) } });
    expect(native.saved.book).toMatchObject({ dayPlan: [2, 3], compositionHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("are made from its saved input, with the snapshot and input hashes of its book row", () => {
    const facts = storedCoverFacts(structuredClone(native.saved), stored());
    if (!facts.ok) throw new Error(facts.reason);
    expect(facts.levelName).toBe("5");
    expect(facts.facts).toMatchObject({ interiorPages: 10, pagesPerDay: NATIVE_PAGES_PER_DAY });
    // The days follow the saved day plan [2, 3]: each day's printed pages are its sheets' bank pages.
    const topic = { id: "topic-7", code: "5-7", title: "Number facts" };
    expect(facts.days).toEqual([
      { day: 1, topics: [topic], pages: [121, 122, 123, 124] },
      { day: 2, topics: [topic], pages: [125, 126, 127, 128, 129, 130] },
    ]);
    expect(coverModel({ child: "Ava", book: 1, levelName: facts.levelName, days: facts.days }).front).toMatchObject({
      headline: { lead: "Level ", mark: "5" }, book: "Book 1", topic: "Fractions",
    });
  });

  it("refuse a tampered input hash or snapshot hash, and another snapshot ID", () => {
    expect(storedCoverFacts(native.saved, stored({ inputHash: "0".repeat(64) }))).toEqual({ ok: false, reason: expect.stringMatching(/not the input the book was made from/) });
    expect(storedCoverFacts(native.saved, stored({ snapshotHash: "0".repeat(64) }))).toEqual({ ok: false, reason: expect.stringMatching(/names another snapshot/) });
    expect(storedCoverFacts(native.saved, stored({ snapshotId: "another-snapshot" }))).toEqual({ ok: false, reason: expect.stringMatching(/names another snapshot/) });
  });

  it("refuse a saved input whose snapshot was changed after the book row was written, even in a sealed field", () => {
    const other = withFirstFront(native.saved, (front) => ({ ...front, presentationRecipeId: "f".repeat(64) }));
    expect(storedCoverFacts(other, stored())).toEqual({ ok: false, reason: expect.stringMatching(/names another snapshot/) });
  });

  it.each([
    ["a recipe ID on a side that is not proof-only", (front: Record<string, unknown>) => { const rest = { ...front }; delete rest.proofOnly; return rest; }, /presentation recipe ID/],
    ["a recipe ID in upper-case hex", (front: Record<string, unknown>) => ({ ...front, presentationRecipeId: "A".repeat(64) }), /presentation recipe ID/],
    ["a recipe ID that is too short", (front: Record<string, unknown>) => ({ ...front, presentationRecipeId: "a".repeat(63) }), /presentation recipe ID/],
    ["a recipe ID that is not text", (front: Record<string, unknown>) => ({ ...front, presentationRecipeId: 7 }), /presentation recipe ID/],
    ["proofOnly false", (front: Record<string, unknown>) => ({ ...front, proofOnly: false }), /proofOnly must be true/],
    ["another unknown field on a sealed side", (front: Record<string, unknown>) => ({ ...front, proofNote: "invented" }), /unknown field "proofNote"/],
    ["proofOnly as text", (front: Record<string, unknown>) => ({ ...front, proofOnly: "true" }), /proofOnly must be true/],
  ])("refuse %s before it plans a book", (_, change, reason) => {
    expect(storedCoverFacts(withFirstFront(native.saved, change), stored())).toEqual({ ok: false, reason: expect.stringMatching(reason) });
  });

  it("refuse a proof-only side with no exact pins", () => {
    const unpinned = structuredClone(native.saved);
    delete unpinned.book.sheets[0].pins;
    expect(storedCoverFacts(unpinned, stored())).toEqual({ ok: false, reason: expect.stringMatching(/needs the approved pins/) });
    // A proof-only side on a sheet that takes no pins can never print its exact questions, so no book is planned.
    expect(storedCoverFacts(proofOnlyWithoutPins(), stored())).toEqual({ ok: false, reason: expect.stringMatching(/the proof-only side needs its exact pins/) });
  });
});
