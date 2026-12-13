import { describe, expect, it } from "vitest";
import { LEVEL_MASTERY_PERCENTS, readLevelConfig, readTestBooklet, readTestMarking } from "./level-config";

const pace = { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 };

describe("the level test numbers of a level config (UNI-254, D-392)", () => {
  it("defaults to 20 interior pages, 5 questions a topic and the pass mark of the level's sheets", () => {
    expect(readTestBooklet(pace)).toEqual({ ok: true, booklet: { pages: 20, itemsPerTopic: 5, passPercent: 90 } });
    expect(readTestBooklet({ ...pace, masteryPercent: 80 })).toEqual({ ok: true, booklet: { pages: 20, itemsPerTopic: 5, passPercent: 80 } });
  });

  it("takes a pass mark of 90% at Levels 1 to 6 and 80% from Level 7, Calc 1 and Calc 2 from the mastery line", () => {
    const passOf = (name: string) => {
      const masteryPercent = LEVEL_MASTERY_PERCENTS.find((e) => e.names.includes(name))?.masteryPercent ?? Number.NaN;
      const read = readTestBooklet({ ...pace, masteryPercent });
      return read.ok ? read.booklet.passPercent : null;
    };
    expect(["1", "6", "7", "12", "Calc 1", "Calc 2"].map(passOf)).toEqual([90, 90, 80, 80, 80, 80]);
  });

  it("keeps the numbers a config gives, and readLevelConfig accepts and keeps them", () => {
    const config = { ...pace, testBookletPages: 12, testItemsPerTopic: 4, testPassPercent: 85 };
    expect(readTestBooklet(config)).toEqual({ ok: true, booklet: { pages: 12, itemsPerTopic: 4, passPercent: 85 } });
    const read = readLevelConfig(config);
    expect(read.ok && read.config).toMatchObject({ testBookletPages: 12, testItemsPerTopic: 4, testPassPercent: 85 });
    // A config with none of them reads as before.
    expect(readLevelConfig(pace)).toEqual({ ok: true, config: { ...pace, days: 10, maxItemsPerBook: 2000 } });
  });

  it("marks the test with the pass mark, topic bars of 80% studied and 60% below the start sheet, and 2 practice sheets a topic (UNI-255)", () => {
    expect(readTestMarking(pace)).toEqual({ ok: true, marking: { passPercent: 90, studiedTopicPercent: 80, belowStartTopicPercent: 60, practiceSheetsPerTopic: 2 } });
    const config = { ...pace, testPassPercent: 85, testStudiedTopicPercent: 75, testBelowStartTopicPercent: 50, testPracticeSheetsPerTopic: 3 };
    expect(readTestMarking(config)).toEqual({ ok: true, marking: { passPercent: 85, studiedTopicPercent: 75, belowStartTopicPercent: 50, practiceSheetsPerTopic: 3 } });
    expect(readTestBooklet(config)).toEqual({ ok: true, booklet: { pages: 20, itemsPerTopic: 5, passPercent: 85 } });
  });

  it.each<[string, object, RegExp]>([
    ["a studied topic bar of 0", { testStudiedTopicPercent: 0 }, /studied topic percent of the level test must be a whole number from 1 to 100, not 0/],
    ["a below-start topic bar of 100.5", { testBelowStartTopicPercent: 100.5 }, /below-start topic percent of the level test must be a whole number from 1 to 100, not 100.5/],
    ["6 practice sheets a topic", { testPracticeSheetsPerTopic: 6 }, /practice sheets a missed topic of the level test must be a whole number from 1 to 5, not 6/],
    ["pages that do not make the 4 cover pages a multiple of 4", { testBookletPages: 18 }, /pages of the level test must be a multiple of 4, from 4 to 20, not 18/],
    ["more pages than one sitting holds", { testBookletPages: 24 }, /not 24/],
    ["1 question a topic", { testItemsPerTopic: 1 }, /questions a topic of the level test must be a whole number from 2 to 20, not 1/],
    ["a pass mark over 100", { testPassPercent: 101 }, /pass percent of the level test must be a whole number from 1 to 100, not 101/],
  ])("refuses %s, in readTestBooklet and readLevelConfig", (_name, more, problem) => {
    const read = readTestBooklet({ ...pace, ...more });
    expect(read.ok ? [] : read.problems).toEqual([expect.stringMatching(problem)]);
    const config = readLevelConfig({ ...pace, ...more });
    expect(config.ok ? [] : config.problems).toEqual([expect.stringMatching(problem)]);
  });
});
