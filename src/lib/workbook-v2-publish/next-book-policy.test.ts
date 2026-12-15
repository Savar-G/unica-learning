import { describe, expect, it } from "vitest";
import { readTestBooklet } from "@/lib/workbook-v2/assemble/level-config";
import { DEFAULT_NEXT_BOOK_POLICY } from "./next-book-policy";

describe("the level test numbers of the next-book policy (UNI-254, D-392)", () => {
  it("passes the level test at the level's sheet mastery bar: 90% at Levels 1 to 6, 80% from Level 7, Calc 1 and Calc 2", () => {
    const passOf = (name: string) => {
      const config = DEFAULT_NEXT_BOOK_POLICY.levelConfig(name);
      const read = config && readTestBooklet(config);
      return read && read.ok ? read.booklet.passPercent : null;
    };
    expect(["1", "3", "6", "7", "10", "12", "Calc 1", "Calc 2"].map(passOf)).toEqual([90, 90, 90, 80, 80, 80, 80, 80]);
  });

  it("gives every level with a pace a booklet of 20 pages and 5 questions a topic until the founders decide them", () => {
    const config = DEFAULT_NEXT_BOOK_POLICY.levelConfig("8");
    expect(config && readTestBooklet(config)).toEqual({ ok: true, booklet: { pages: 20, itemsPerTopic: 5, passPercent: 80 } });
  });
});
