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
  const gave = (line: string, over = steps, asked = "What's next?") => gaveStep({ talk: ["Child: 12 minus 8 is 4", `Maya: ${asked}`, `Child: ${line}`], steps: over, easier: { question: "42 - 7 = ?", answer: 35, steps: [] }, answer: 24 });

  it.each(["Two", "2", "It's two.", "Um, two tens", "I think it's 2"])("names the step for: %s", (line) => {
    expect(gave(line)).toContain(`the child said 2, and that is the result of this step: ${steps[1].work}`);
  });
  it.each(["Three", "10", "5", "4 minus 2 is 2", "2 or 3?", "It's not 2", "I don't know"])("adds nothing for: %s", (line) => {
    expect(gave(line)).toBeNull();
  });
  const FITS = "is right for what she asked";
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
  it("still finds the child's number and her question after a filler line of hers", () => {
    const talk = ["Maya: What are the tens now after that trade?", "Child: Two", "Maya: Checking that quickly."];
    expect(gaveStep({ talk, steps, easier: null, answer: 24 })).toContain(FITS);
    expect(gaveAnswer({ talk: ["Maya: What's next?", "Child: 24", "Maya: Let me look."], answer: 24 })).toContain("the whole workbook question");
    for (const line of ["What about the ones?", "Twelve minus eight is four."]) expect(gaveStep({ talk: [...talk, `Maya: ${line}`], steps, easier: null, answer: 24 }), line).toBeNull();
  });
  it("names both steps when one number is the ones digit and the tens result", () => {
    const sum = [
      { work: "7 + 9 = 16; trade 10 ones for 1 ten: write 6 and carry 1 to the tens", result: 6 },
      { work: "1 + 2 + 3 = 6; write 6 in the tens", result: 6 },
    ];
    expect(gave("Six", sum)).toBe(`the child said 6, and that is the result of this step: ${sum[1].work}. It is also the digit to write in this step: ${sum[0].work}. So the child's 6 can be either one: saying that it goes in the ones is true, and saying that it goes in the tens is true. But it is not what that sum comes to: 7 + 9 = 16, not 6`);
    expect(gave("Six", sum.slice(0, 1))).toBeNull();
  });
  it("knows that a number can also be the tens left after a trade", () => {
    expect(gave("Four", steps, "What happens to the tens?")).toContain(`It is also how many tens are left right after the trade, before taking away: ${steps[1].work}`);
    expect(gave("Two", steps, "What happens to the tens?")).not.toContain("right after the trade");
  });
  it("says that a two-digit result in the tens counts tens", () => {
    const times = [{ work: "7 × 6 = 42; write 2 in the ones and carry 4", result: 2 }, { work: "7 × 4 + 4 = 32; write 2 in the tens and carry 3", result: 2 }];
    expect(gave("Thirty two", times)).toContain('It counts tens, so "32 tens" and "32 for the tens" are true, and 2 is only the digit to write');
    expect(gave("Forty two", times)).not.toContain("It counts");
  });
  it("knows when the child's own steps make the whole answer", () => {
    const after = (first: string, line: string, over: LiveCheck["steps"], answer: number) => gaveStep({ talk: [`Child: ${first}`, "Maya: What's next?", `Child: ${line}`], steps: over, easier: null, answer });
    const times = [{ work: "7 × 6 = 42; write 2 in the ones and carry 4", result: 2 }, { work: "7 × 4 + 4 = 32; write 2 in the tens and carry 3", result: 2 }, { work: "write the carried 3 in the hundreds", result: 3 }];
    expect(after("Twelve minus eight is four", "Two", steps, 24)).toContain("saying that they got 24 is true");
    expect(after("Six times seven is forty two", "Thirty two", times, 322)).toContain("saying that they got 322 is true");
    expect(after("Twelve minus eight is five", "Two", steps, 24)).not.toContain("saying that they got");
    expect(after("I trade a ten", "Four", steps, 24)).not.toContain("saying that they got");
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

describe("a fair \"Not quite\" that the check calls false", () => {
  const WRONG = { verdict: "false", reason: "The child gave the right tens result." };
  const FALSE = { verdict: "false" };
  const SUM = { question: "27 + 39 = ?", answer: 66, steps: [{ work: "7 + 9 = 16; trade 10 ones for 1 ten: write 6 and carry 1 to the tens", result: 6 }, { work: "1 + 2 + 3 = 6; write 6 in the tens", result: 6 }] };
  const SUB = { question: "52 - 28 = ?", answer: 24, steps: [{ work: "2 ones is too small to take 8: trade 1 ten for 10 ones, so 2 ones become 12; 12 − 8 = 4; write 4 in the ones", result: 4 }, { work: "1 ten was traded away, so 5 tens are now 4; 4 − 2 = 2; write 2 in the tens", result: 2 }] };
  const TIMES = { question: "46 × 7 = ?", answer: 322, steps: [{ work: "7 × 6 = 42; write 2 in the ones and carry 4", result: 2 }, { work: "7 × 4 + 4 = 32; write 2 in the tens and carry 3", result: 2 }, { work: "write the carried 3 in the hundreds", result: 3 }] };
  const first = (x: typeof SUM) => (x === SUM ? "Child: Seven plus nine is sixteen" : x === SUB ? "Child: Twelve minus eight is four" : "Child: Seven times six is forty two");
  const judge = (over: Partial<LiveCheck>, sentence = "Not quite.", reply: unknown = WRONG) => liveMathReviewer({ model: "check", json: async () => reply } as unknown as AiClient).review({ ...CHECK, owed: [], sentence, ...over }, new AbortController().signal);
  const after = (x: typeof SUM, asked: string, line: string, more: Partial<LiveCheck> = {}) => ({ ...x, talk: ["Maya: How would you start?", first(x), `Maya: Yes. ${asked}`, `Child: ${line}`], ...more });
  const TRUE = { verdict: "true", reason: "all true" };

  it.each(["Not quite.", "Not quite!", "Not yet.", "Not quite right.", "That's not it.", "That’s not right.", "That is not quite right yet.", "Close.", "So close!", "Almost.", "Close, but not quite.", "Hmm, not quite.", "Nice try, but not quite."])("stays when code knows the number is wrong: %s", async (sentence) => {
    expect(await judge(after(SUM, "What do the tens make?", "The tens make five."), sentence)).toEqual(TRUE);
  });
  it.each<[typeof SUM, string, string]>([
    [SUM, "What about the tens?", "Five"], [SUM, "So, what does the ten's place make?", "The tens make 5."], [SUM, "What is one plus two plus three tens?", "The tens make five."], [SUM, "What's 1 plus 2 plus 3 for the tens?", "5"], [SUM, "What's seven plus nine?", "Um, fifteen"],
    [SUB, "Now, how many tens?", "I think it's three"], [SUB, "What's left in the tens after that trade?", "Three"], [SUB, "What do you want to do next?", "The tens make three"], [TIMES, "What's 4 times 7?", "Twenty four"],
  ])("knows it for %j after %s: %s", async (x, asked, line) => {
    expect(await judge(after(x, asked, line))).toEqual(TRUE);
  });

  it.each(["Not quite, 3 + 4 is 8.", "Not quite, seven plus nine is fifteen.", "Close, but it's 7.", "Not quite. The tens make seven.", "Five isn't right, it's eight.", "That's not it, you added the ones wrong.", "You got 7 plus 9 wrong.", "Not quite, try again.", "That's right.", "Yes, five."])("still counts when the sentence says more: %s", async (sentence) => {
    expect(await judge(after(SUM, "What do the tens make?", "five"), sentence)).toMatchObject(FALSE);
  });
  it("still counts when she said a sum or asked something just before it", async () => {
    for (const before of [["You said seven plus nine is sixteen."], ["Is that right?"]]) expect(await judge(after(SUM, "What do the tens make?", "five", { before }))).toMatchObject(FALSE);
    expect(await judge(after(SUM, "What do the tens make?", "five", { before: ["Hmm."] }))).toEqual(TRUE);
  });

  it.each<[string, typeof SUM, string, string]>([
    ["the whole answer", SUM, "What do the tens make?", "It's 66"], ["the whole answer in words", SUM, "What do the tens make?", "sixty-six"], ["the step she asked about", SUM, "What do the tens make?", "The tens make six"],
    ["the step as its full amount", SUM, "What do the tens make?", "sixty"], ["the step counted in tens", SUM, "What do the tens make?", "six tens"], ["the step as a sum", SUM, "What do the tens make?", "one plus two plus three"],
    ["the step still being added", SUM, "What do the tens make?", "five plus the one I carried"], ["the step still being added, said shorter", SUM, "What do the tens make?", "five and the extra one"], ["the step with the carry to come", SUM, "What do the tens make?", "five, then I add the carry"],
    ["another right step", SUM, "What do the tens make?", "sixteen"], ["the tens before the carry", SUM, "What do the tens make before the carried 1?", "five"], ["the tens on their own", SUM, "What do the two tens make on their own?", "five"],
    ["what is left to add", SUM, "What's left to add in the tens?", "five"], ["a side sum", SUM, "What's 2 plus 3?", "Five"], ["a side sum in tens", SUM, "What's 2 tens plus 3 tens?", "Five"], ["a side sum with tens at the end", SUM, "What's 2 plus 3 tens?", "Five"], ["a side sum as its full amount", SUM, "What's 20 plus 30?", "five tens"],
    ["another method", SUM, "What's 30 plus 39?", "69"], ["her own example", SUM, "Say we add 14 and 45. What do the tens make?", "five"], ["her own example, counted in tens", SUM, "Say you have 2 tens and get 3 tens. How many is that?", "five tens"],
    ["the tens left after the trade", SUB, "What about the tens?", "four"], ["the tens at the start", SUB, "What about the tens?", "five"], ["the tens result", SUB, "What about the tens?", "two"], ["the tens result as its full amount", SUB, "What about the tens?", "twenty"],
    ["the tens with the carry", TIMES, "What's 4 times 7?", "thirty two"], ["a full amount", TIMES, "What's 4 times 7?", "two hundred and eighty"], ["a fixed number", SUM, "What do the tens make?", "five, no, six"],
  ])("still counts when the child gave %s", async (_, x, asked, line) => {
    expect(await judge(after(x, asked, line))).toMatchObject(FALSE);
  });
  it.each(["6/8", "three quarters", "0.75", "75 hundredths", "3/4"])("still counts for a fraction in another form: %s", async (line) => {
    expect(await judge({ question: "1/2 + 1/4 = ?", answer: { n: 3, d: 4 } as unknown as LiveCheck["answer"], steps: [{ work: "1/2 = 2/4; 2/4 + 1/4 = 3/4", result: 3 }], talk: ["Maya: What's 2 plus 1?", `Child: ${line}`] })).toMatchObject(FALSE);
  });
  it.each(["5/4", "1 1/4", "one and a quarter", "ten eighths", "five"])("still counts for a mixed number in another form: %s", async (line) => {
    expect(await judge({ question: "3/4 + 1/2 = ?", answer: { w: 1, n: 1, d: 4 } as unknown as LiveCheck["answer"], steps: [{ work: "1/2 = 2/4; 3/4 + 2/4 = 5/4 = 1 1/4", result: 5 }], talk: ["Maya: What's 3 plus 1?", `Child: ${line}`] })).toMatchObject(FALSE);
  });

  it("changes nothing when code is not sure", async () => {
    for (const [asked, line] of [["How would you do it?", "five"], ["What do the tens make?", "five or six"], ["What do the tens make?", "not five"], ["What do the tens make?", "five because two and three"], ["What do the tens make?", "I don't know"], ["What's in the ones?", "five"]]) expect(await judge(after(SUM, asked, line)), line).toMatchObject(FALSE);
    expect(await judge({ ...SUM, talk: ["Maya: What do the tens make?", "Child: five"] }), "the ones are not done yet").toMatchObject(FALSE);
    expect(await judge({ ...SUM, talk: [] })).toMatchObject(FALSE);
    expect(await judge(after(SUM, "What do the tens make?", "five", { steps: [] }))).toMatchObject(FALSE);
  });
  it("leaves every other verdict as it was", async () => {
    const five = after(SUM, "What do the tens make?", "five");
    expect(await judge(five, "Not quite.", { verdict: "unsure", reason: "cannot tell" })).toEqual({ verdict: "unsure", reason: "cannot tell" });
    expect(await judge(five, "Not quite.", { verdict: "true", reason: "all true", corrects: [] })).toEqual(TRUE);
    expect(await judge({ ...five, owed: OWED }, "That's not right.", FIXED)).toMatchObject({ corrects: ["1.0"] });
  });
});
