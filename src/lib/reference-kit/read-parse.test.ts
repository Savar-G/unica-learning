import { describe, expect, it } from "vitest";
import { assembleCandidateRecord, sameTopicTitle, splitTopicNumber, validateModelAnswer } from "./read-parse";

describe("validated reader output", () => {
  it("stores Unicode powers, inequalities and named equation solutions with separate printed working", () => {
    const record = validateModelAnswer(JSON.stringify({
      kind: "page", level: "M", sheet: "9a", topic: { title: "Invented equations" },
      examples: [], score_bands: [null, null, null, null, null],
      sections: [{ instruction: "Solve.", scaffolds: [], items: [
        {
          n: 1, form: "horizontal",
          printed: "q^{3} = 343 [Sol] q = □ [handwritten] q = 9",
          expr: { kind: "notation", latex: "q^3 = 343 [Sol] q = □ [handwritten] q = 9" },
          responses: [{ position: "work_area", cue: null, answer: "7", answer_source: "reader" }],
        },
        {
          n: 2, form: "horizontal", printed: "m^{-2} \\geqq 17", expr: { kind: "notation", latex: "m^-2 ≧ 17" },
          responses: [{ position: "work_area", cue: null, answer: "[handwritten] m = 91", answer_source: "reader" }],
        },
        {
          n: 3, form: "horizontal", printed: "44 + 23 = □", expr: { kind: "arith", op: "add", operands: [44, 23] },
          responses: [{ position: "box", cue: null, answer: "[handwritten] 99", answer_source: "reader" }],
        },
        {
          n: 4, form: "horizontal", printed: "Find r and s when r + s = 213.", expr: { kind: "notation", latex: "r + s = 213" },
          responses: [
            { position: "box", cue: "r =", answer: null, answer_source: "unchecked" },
            { position: "box", cue: "s =", answer: null, answer_source: "unchecked" },
            { position: "work_area", cue: null, answer: "213", answer_source: "reader" },
          ],
        },
      ] }],
    }), "sample", "reader-a");
    if (!record.ok || record.record.kind !== "page") throw new Error("invalid invented reading");
    const section = record.record.sections[0];
    expect(section.scaffolds).toEqual([{ kind: "partial_working", applies_to: [1], printed: "[Sol] q = □" }]);
    expect(section.items[0]).toMatchObject({
      printed: "q³ = 343", expr: { latex: "q³ = 343" }, responses: [{ answer: "q = 7" }],
    });
    expect(section.items[1]).toMatchObject({
      printed: "m⁻² ≥ 17", expr: { latex: "m⁻² ≥ 17" }, responses: [{ answer: "unclear" }],
    });
    expect(section.items[2].responses).toMatchObject([{ answer: "67", answer_source: "computed" }]);
    expect(section.items[3].responses.map(response => response.answer)).toEqual([null, null, null]);
    expect(JSON.stringify(record.record)).not.toContain("[handwritten]");
  });
});

describe("assembleCandidateRecord", () => {
  it("stores the level in upper case, so that two page ids never differ only in letter case", () => {
    const lower = assembleCandidateRecord({ kind: "page", level: "m", sheet: "1a" }, "sample", "codex");
    const upper = assembleCandidateRecord({ kind: "page", level: "M", sheet: "1a" }, "sample", "claude");
    expect(lower.extraErrors).toEqual([]);
    expect((lower.candidate as { source_ref: string }).source_ref).toBe("sample:M:1a");
    expect((upper.candidate as { source_ref: string }).source_ref).toBe("sample:M:1a");
  });

  it("stores the level in upper case when the reader gives the whole page id", () => {
    const given = assembleCandidateRecord({ kind: "page", source_ref: "sample:m:1a" }, "sample", "codex");
    expect(given.extraErrors).toEqual([]);
    expect((given.candidate as { source_ref: string }).source_ref).toBe("sample:M:1a");
  });

  it("refuses a level whose upper case form would be other letters", () => {
    const sharp = assembleCandidateRecord({ kind: "page", level: "\u00df", sheet: "1a" }, "sample", "codex");
    expect(sharp.extraErrors.map((e) => e.path)).toEqual(["level"]);
  });

  it("reports a level with other characters as an error for the retry", () => {
    const bad = assembleCandidateRecord({ kind: "page", level: "M-2", sheet: "1a" }, "sample", "codex");
    expect(bad.extraErrors.map((e) => e.path)).toEqual(["level"]);
  });

  it("folds a topic number that a reader still writes into the end of the title, once", () => {
    const topicOf = (topic: Record<string, unknown>) =>
      (assembleCandidateRecord({ kind: "page", level: "M", sheet: "1a", topic }, "sample", "codex")
        .candidate as { topic: Record<string, unknown> }).topic;

    expect(topicOf({ title: "Sample Topic With Remainders", number: 2 })).toEqual({
      title: "Sample Topic With Remainders 2",
    });
    expect(topicOf({ title: "Sample Topic With Remainders 2", number: 2 })).toEqual({
      title: "Sample Topic With Remainders 2",
    });
    expect(topicOf({ title: "Facts up to 3", number: 3 })).toEqual({ title: "Facts up to 3" });
    expect(topicOf({ title: "Sample Exercise (2)", number: 2 })).toEqual({ title: "Sample Exercise (2)" });
    expect(topicOf({ title: "Sample Exercise(2)", number: 2 })).toEqual({ title: "Sample Exercise(2)" });
    expect(topicOf({ title: "Sample Practice #2", number: 2 })).toEqual({ title: "Sample Practice #2" });
    expect(topicOf({ title: "Sample Practice No.2", number: 2 })).toEqual({ title: "Sample Practice No.2" });
    expect(topicOf({ title: "Sample Gas: NO2", number: 2 })).toEqual({ title: "Sample Gas: NO2 2" });
    expect(topicOf({ title: "Sample Exercise (12)", number: 2 })).toEqual({ title: "Sample Exercise (12) 2" });
    expect(topicOf({ title: "Facts up to 13", number: 3 })).toEqual({ title: "Facts up to 13 3" });
    expect(topicOf({ title: "Sample Topic" })).toEqual({ title: "Sample Topic" });
    expect(topicOf({ title: "unclear", number: 2 })).toEqual({ title: "unclear", number: 2 });
    // A null or sentinel number is not folded; validation still sees it.
    expect(topicOf({ title: "Sample Topic", number: null })).toEqual({ title: "Sample Topic", number: null });
    expect(topicOf({ title: "Sample Topic", number: "unclear" })).toEqual({
      title: "Sample Topic",
      number: "unclear",
    });
  });
});


describe("the number at the end of a topic title", () => {
  it.each<[string, string, string | null]>([
    ["Sample Topic 2", "Sample Topic", "2"],
    ["Sample Topic #2", "Sample Topic", "2"],
    ["Sample Topic No.2", "Sample Topic", "2"],
    ["Sample Topic No. 2", "Sample Topic", "2"],
    ["Sample Topic(2)", "Sample Topic", "2"],
    ["2", "", "2"],
    ["Sample Gas: NO2", "Sample Gas: NO2", null],
    ["Sample Topic 1/2", "Sample Topic 1/2", null],
    ["Sample Topic 1.5", "Sample Topic 1.5", null],
    ["Sample Topic", "Sample Topic", null],
  ])("splits %j", (title, name, number) => {
    expect(splitTopicNumber(title)).toEqual({ name, number });
  });

  it("compares two titles by their name and their number", () => {
    expect(sameTopicTitle("Sample Topic No.2", "sample  topic (2).")).toBe(true);
    expect(sameTopicTitle("Sample Topic 2", "Sample Topic 3")).toBe(false);
    expect(sameTopicTitle("Sample Topic 2", "Sample Topic")).toBe(false);
    expect(sameTopicTitle("Sample Topic 2", "Other Topic 2")).toBe(false);
  });
});
