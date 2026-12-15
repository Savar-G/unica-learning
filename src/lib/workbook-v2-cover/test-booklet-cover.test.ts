import { describe, expect, it } from "vitest";
import { testBookletSnapshot } from "@/lib/workbook-v2/assemble/test-booklet-snapshot";
import { lateStartSnapshot } from "@/lib/workbook-v2/testing/late-start";
import { planLayout } from "@/lib/workbook-v2/render/cover";
import { testBookletCoverModel, type TestBookletCoverInput } from "./cover-model";

const group = (n: number, pages: number[]) => ({ topic: { code: `3-${n}`, title: `Invented topic ${n}` }, pages });
const input = (o: Partial<TestBookletCoverInput> = {}): TestBookletCoverInput => ({
  child: "Ava Rose", levelName: "3", items: 100, groups: Array.from({ length: 20 }, (_, i) => group(i + 1, [i + 1])), ...o,
});

describe("the cover of the level test booklet (UNI-254)", () => {
  it("is titled for the level test, with a start and finish time, no score and no time limit", () => {
    const { front, child } = testBookletCoverModel(input());
    expect(child).toBe("Ava");
    expect(front).toEqual({
      brand: "Unica Learning", headline: { lead: "Level ", mark: "3" }, book: "Level test", topic: "Multiplication and division",
      label: "Ava's level test",
      paragraph: "Ava is ready for the Level 3 level test. This test checks each of its topics:",
      bullets: ["20 parts, one for each topic", "100 questions in all", "Start and finish time on page 1", "No time limit and no score on the page"],
    });
  });

  it("lists each part with its topic and its page on the plan page", () => {
    const { plan } = testBookletCoverModel(input({ groups: [group(1, [1]), group(2, [2]), group(19, [17, 18])] }));
    expect(plan.title).toBe("3-part level test");
    expect(plan.head).toEqual({ day: "Part", topic: "Topic", pages: "Pages" });
    expect(plan.rows).toEqual([
      { day: "1", topic: "3-1 · Invented topic 1", short: "3-1 · Invented topic 1", pages: "1" },
      { day: "2", topic: "3-2 · Invented topic 2", short: "3-2 · Invented topic 2", pages: "2" },
      { day: "3", topic: "3-19 · Invented topic 19", short: "3-19 · Invented topic 19", pages: "17–18" },
    ]);
    expect(plan.steps.map((s) => s.title)).toEqual(["1. Time log", "2. Work in order", "3. Scan pages"]);
    expect(plan.note.body).not.toMatch(/Maya/);
  });

  it("takes its parts and pages from the booklet that was made", () => {
    const made = testBookletSnapshot(lateStartSnapshot(), { pages: 20, itemsPerTopic: 5 });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const { plan } = testBookletCoverModel({ child: "Ava", levelName: "2", items: 100, groups: made.groups });
    expect(plan.rows).toHaveLength(20);
    expect(plan.rows.map((r) => r.pages)).toEqual(Array.from({ length: 20 }, (_, i) => `${i + 1}`));
    expect(plan.rows[0].topic).toBe("2-1 · Invented topic 1");
    // The cover's own layout places every part, going on to the inside back when the 20 rows need it.
    expect(planLayout(plan).tables.reduce((a, b) => a + b, 0)).toBe(20);
  });

  it("refuses a cover with no name or no part", () => {
    expect(() => testBookletCoverModel(input({ child: " " }))).toThrow(/first name/);
    expect(() => testBookletCoverModel(input({ groups: [] }))).toThrow(/parts/);
  });
});
