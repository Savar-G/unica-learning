import { describe, expect, it } from "vitest";
import type { CoverFacts } from "@/lib/workbook-v2/assemble/workbook-plan";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT, fullRequest } from "@/lib/workbook-v2-publish/publish.fixtures";
import { MAX_BULLETS, coverBullets, coverModel, madeFromLabel, madeFromParagraph, planRows, storedCoverFacts, type CoverInput } from "./cover-model";

type Day = CoverFacts["days"][number];
const topic = (n: number, title = `Invented topic ${n}`) => ({ id: `topic-${n}`, code: `3-${n}`, title });
const day = (n: number, topics: Day["topics"], startPage = 9 * (n - 1) + 1, endPage = 9 * n): Day =>
  ({ day: n, sheetIds: [], sheets: 4, startPage, endPage, topics, repeatCount: 0 });
const tenDays = (): Day[] => Array.from({ length: 10 }, (_, i) => day(i + 1, [topic(i < 5 ? 2 : 3, i < 5 ? "Times tables up to 3" : "Times tables up to 5")]));
const input = (o: Partial<CoverInput> = {}): CoverInput => ({ child: "Ava", book: 1, levelName: "3", days: tenDays(), ...o });

/** Every text of a model, for the checks that hold for all of them. */
const textsOf = (model: ReturnType<typeof coverModel>): string[] => {
  const { front, plan } = model;
  return [front.brand, front.headline.lead, front.headline.mark, front.book, front.topic, front.label, front.paragraph, ...front.bullets,
    plan.title, ...Object.values(plan.head), ...plan.rows.flatMap((r) => [r.day, r.topic, r.pages]), plan.howTitle, ...plan.steps.flatMap((s) => [s.title, s.body]), plan.note.lead, plan.note.body];
};

describe("the words of the front cover", () => {
  it("say where Book 1 comes from: the placement test", () => {
    expect(madeFromLabel("Ava", 1)).toBe("Made from Ava's placement test");
    expect(madeFromParagraph("Ava", 1, "3")).toBe("Ava's placement test showed where to start in Level 3. This workbook includes the following:");
  });

  it("say where a later book comes from: the last workbook", () => {
    expect(madeFromLabel("Ava", 2)).toBe("Made from Ava's last workbook");
    expect(madeFromParagraph("Ava", 2, "3")).toBe("Ava finished Book 1 of Level 3. This workbook includes the following:");
    expect(madeFromParagraph("Ava", 4, "Calc 1")).toBe("Ava finished Book 3 of Calc 1. This workbook includes the following:");
  });

  it("put the level, the book and the level title on the cover, and the level again when there is no title", () => {
    const front = coverModel(input({ book: 4, levelTitle: "Multiplication and division" })).front;
    expect(front).toMatchObject({ brand: "Unica Learning", headline: { lead: "Level ", mark: "3" }, book: "Book 4", topic: "Multiplication and division" });
    expect(coverModel(input()).front.topic).toBe("Multiplication and division");
    expect(coverModel(input({ levelName: "4" })).front.topic).toBe("Level 4");
    expect(coverModel(input({ levelName: "12" })).front.headline).toEqual({ lead: "Level ", mark: "12" });
    expect(coverModel(input({ levelName: "Calc 1" })).front.headline).toEqual({ lead: "Calc ", mark: "1" });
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

  it("refuse a cover with no name, book number or day", () => {
    expect(() => coverModel(input({ child: "  " }))).toThrow(/first name/);
    expect(() => coverModel(input({ book: 0 }))).toThrow(/book number/);
    expect(() => coverModel(input({ days: [] }))).toThrow(/days/);
  });
});

describe("the plan of the days", () => {
  it("has a row a day with its topic and its pages, and a title with the number of days", () => {
    const plan = coverModel(input()).plan;
    expect(plan.title).toBe("10-day workbook plan");
    expect(plan.rows).toHaveLength(10);
    expect(plan.rows[0]).toEqual({ day: "Day 1", topic: "3-2 · Times tables up to 3", pages: "1–9" });
    expect(plan.rows[9]).toEqual({ day: "Day 10", topic: "3-3 · Times tables up to 5", pages: "82–90" });
  });

  it("joins the topics of a day with commas, so the row wraps and grows", () => {
    expect(planRows([day(3, [topic(4, "Times tables up to 9"), topic(5, "Two digits by one digit")], 19, 28)])).toEqual([
      { day: "Day 3", topic: "3-4 · Times tables up to 9, 3-5 · Two digits by one digit", pages: "19–28" },
    ]);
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
  const stored = () => {
    const request = fullRequest();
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
    const model = coverModel({ child: "Ava", book: 1, levelName: facts.levelName, days: facts.facts.days });
    expect(model.front.bullets).toEqual(["Number facts", "Dividing in brackets", "Multiplying 2 digits by 1 digit"]);
    expect(model.plan.title).toBe("9-day workbook plan");
    expect(model.plan.rows[0]).toEqual({ day: "Day 1", topic: "3-1 · Number facts, 3-2 · Dividing in brackets, 3-3 · Multiplying 2 digits by 1 digit", pages: "1–12" });
  });

  it("refuse an input that is not the book's: another hash, another snapshot, or no input at all", () => {
    const { raw, book } = stored();
    expect(storedCoverFacts(raw, { ...book, inputHash: "0".repeat(64) })).toEqual({ ok: false, reason: expect.stringMatching(/not the input the book was made from/) });
    expect(storedCoverFacts(raw, { ...book, snapshotHash: "0".repeat(64) })).toEqual({ ok: false, reason: expect.stringMatching(/another snapshot/) });
    expect(storedCoverFacts({ format: 2 }, book)).toEqual({ ok: false, reason: expect.stringMatching(/cannot be read/) });
  });
});
