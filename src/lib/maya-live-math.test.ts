import { describe, expect, it } from "vitest";
import type { AiClient } from "./ai-client";
import { gaveAnswer, LIVE_MATH_SYSTEM, liveMathReviewer, readLiveMath, type LiveCheck } from "./maya-live-math";

const OWED = [{ id: "1.0", said: "Seven plus nine is fifteen.", truth: "7 + 9 is 16." }, { id: "1.1", said: "Eight plus eight is seventeen.", truth: "8 + 8 is 16." }];
const CHECK: LiveCheck = { question: "27 + 39 = ?", answer: { value: { type: "number", value: 66 } } as unknown as LiveCheck["answer"], steps: [], easier: null, talk: [], before: [], sentence: "", owed: OWED };
const review = (sentence: string, reply: unknown) => liveMathReviewer({ model: "check", json: async () => reply } as unknown as AiClient).review({ ...CHECK, sentence }, new AbortController().signal);
const FIXED = { verdict: "true", reason: "all true", corrects: ["1.0"] };

describe("what the checker says a sentence puts right", () => {
  it("keeps only the ids of mistakes that are open", () => {
    expect(readLiveMath({ ...FIXED, corrects: ["1.0", "9.9", 3] }, OWED)).toEqual({ verdict: "true", reason: "all true", corrects: ["1.0"] });
    expect(readLiveMath({ ...FIXED, corrects: ["1.0", "1.1"] }, OWED).corrects).toEqual(["1.0"]);
    expect(readLiveMath({ ...FIXED, corrects: [] }, OWED)).toEqual({ verdict: "true", reason: "all true" });
    expect(readLiveMath(FIXED)).not.toHaveProperty("corrects");
    expect(readLiveMath({ ...FIXED, corrects: "1.0" }, OWED)).not.toHaveProperty("corrects");
  });

  it.each(["false", "unsure"])("lets a sentence that is %s put nothing right", (verdict) => {
    expect(readLiveMath({ ...FIXED, verdict }, OWED)).not.toHaveProperty("corrects");
  });

  it("takes a said result, and never a question or a sentence that was cut off", async () => {
    expect(await review("Actually, seven plus nine is sixteen.", FIXED)).toMatchObject({ corrects: ["1.0"] });
    for (const line of ["Is seven plus nine sixteen?", "Actually, seven plus…"]) expect(await review(line, FIXED), line).not.toHaveProperty("corrects");
  });
});

describe("a child who gives the whole answer when Maya asked about one step", () => {
  const talk = (line: string) => ["Maya: What does 1 plus 2 plus 3 in the tens come to?", `Child: ${line}`];
  const gave = (line: string, more: string[] = []) => gaveAnswer({ talk: [...talk(line), ...more], answer: 66 });

  it.each(["It's 66.", "Oh wait, it's sixty-six", "Sixty six", "6, so it's 66", "56, no, 66", "It's not 56, it's 66", "I don't know, maybe 66", "I'm not sure but is it 66?", "It's 66. I forgot the ten.", "66 because seven plus nine is sixteen", "It's 66 cause I carried the one"])("tells the check that this is the answer: %s", (line) => {
    expect(gave(line)).toContain("that is the answer to the whole workbook question");
  });
  it("looks past a line without a number, and not past Maya's next words", () => {
    expect(gave("It's 66", ["Child: I forgot the ten"])).toContain("the whole workbook question");
    expect(gave("It's 66", ["Maya: Yes. And 18 plus 5?", "Child: um"])).toBeNull();
  });
  it.each(["It's 56, not 66", "56, not sixty-six", "It isn't 66", "It's not really 66", "I don't think it's 66"])("says when the child turned the answer down: %s", (line) => {
    expect(gave(line)).toContain("they say it is not 66, but it is 66");
  });
  it.each(["It's 56", "6", "56 or 66?", "66 instead of 56", "I forgot the ten", "56 because 66 is too big", "66 plus 10 is 76"])("adds nothing for: %s", (line) => {
    expect(gave(line)).toBeNull();
  });

  it("sends it with the sentence", async () => {
    const seen: Record<string, unknown>[] = [];
    const checker = liveMathReviewer({ model: "check", json: async ({ content }: { content: { text: string }[] }) => { seen.push(JSON.parse(content[0].text)); return { verdict: "true", reason: "all true", corrects: [] }; } } as unknown as AiClient);
    for (const line of ["It's 66", "It's 56"]) await checker.review({ ...CHECK, answer: 66, talk: talk(line), sentence: "That's right!" }, new AbortController().signal);
    expect(seen.map((x) => typeof x.gave)).toEqual(["string", "undefined"]);
    expect(LIVE_MATH_SYSTEM).toContain('"gave"');
  });
});

describe("a step called wrong that the child never gave", () => {
  it("tells the check that this is false, not unsure", () => {
    expect(LIVE_MATH_SYSTEM).toContain('"You got 7 plus 9 wrong" is false, not unsure');
    expect(LIVE_MATH_SYSTEM).toContain("(but a step called wrong as a fact, with nothing that shows it, is false)");
  });
});

describe("asking a child why they think so", () => {
  it("tells the check that this does not call the answer right", () => {
    expect(LIVE_MATH_SYSTEM).toContain("Asking the child for their own reason is not a judgment either");
    expect(LIVE_MATH_SYSTEM).toContain("unless it only asks why the child thinks so (see 2)");
  });
});
