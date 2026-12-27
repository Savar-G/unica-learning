import { describe, expect, it } from "vitest";
import type { AiClient } from "./ai-client";
import { gaveAnswer, gaveStep, LIVE_MATH_SYSTEM, liveMathReviewer, readLiveMath, type LiveCheck } from "./maya-live-math";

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

  it("tells the check that listing multiples is a step a child can skip too", () => {
    expect(LIVE_MATH_SYSTEM).toContain("counting up and listing multiples are steps too");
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

describe("a child who gives the result of one step", () => {
  const steps = [
    { work: "2 ones is too small to take 8: trade 1 ten for 10 ones, so 2 ones become 12; 12 − 8 = 4; write 4 in the ones", result: 4 },
    { work: "1 ten was traded away, so 5 tens are now 4; 4 − 2 = 2; write 2 in the tens", result: 2 },
  ];
  const gave = (line: string, over = steps, asked = "What's next?") => gaveStep({ talk: ["Child: 12 minus 8 is 4", `Maya: ${asked}`, `Child: ${line}`], steps: over, easier: { question: "42 - 7 = ?", answer: 35, steps: [] } });

  it.each(["Two", "2", "It's two.", "Um, two tens", "I think it's 2"])("names the step for: %s", (line) => {
    expect(gave(line)).toBe(`the child said 2, and that is the result of this step: ${steps[1].work}`);
  });
  it.each(["Three", "10", "5", "4 minus 2 is 2", "2 or 3?", "It's not 2", "I don't know"])("adds nothing for: %s", (line) => {
    expect(gave(line)).toBeNull();
  });
  const FITS = "so it is right for what she asked";
  it.each(["What's left in the tens after that trade?", "What are the tens now after that trade?", "Now the tens. What do you get?", "What happens to the tens?"])("says that the tens result fits a loose question about the tens: %s", (asked) => {
    expect(gave("Two", steps, asked)).toContain(FITS);
    expect(gave("Three", steps, asked)).toBeNull();
  });
  it.each(["What's 5 tens minus 1 ten?", "What's next?", "How many tens are in 28?", "What goes in the ones, not the tens?", "Now the tens.", "In 42 minus 7, what happens to the tens?"])("does not say it fits another question: %s", (asked) => {
    expect(gave("Two", steps, asked)).toContain("the result of this step");
    expect(gave("Two", steps, asked)).not.toContain(FITS);
  });
  it("does not say that the ones result fits a question about the tens", () => {
    expect(gave("Four", steps, "What about the tens?")).not.toContain(FITS);
  });
  it("reads only whole results", () => {
    const work = (text: string) => [{ work: text, result: 2 }];
    for (const text of ["1/4 + 1/4 = 2/4", "1 + 1.5 = 2.5", "1000 + 1500 = 2,500", "10 + 10 = 20"]) expect(gave("2", work(text)), text).toBeNull();
    expect(gave("2", work("1 + 1 = 2, then stop"))).toContain("the child said 2");
  });
  it("leaves the whole answer to the other fact, and sends the step with the sentence", async () => {
    const seen: Record<string, unknown>[] = [];
    const checker = liveMathReviewer({ model: "check", json: async ({ content }: { content: { text: string }[] }) => { seen.push(JSON.parse(content[0].text)); return { verdict: "true", reason: "all true", corrects: [] }; } } as unknown as AiClient);
    for (const line of ["24", "2", "3"]) await checker.review({ ...CHECK, answer: 24, steps, talk: ["Maya: What about the tens?", `Child: ${line}`], sentence: "That's right!" }, new AbortController().signal);
    expect(seen.map((x) => x.gave)).toEqual([expect.stringContaining("the whole workbook question"), expect.stringContaining("the result of this step"), undefined]);
    expect(LIVE_MATH_SYSTEM).toContain("which makes it right when she asked about that step in any words");
  });
});
