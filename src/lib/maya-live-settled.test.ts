import { describe, expect, it } from "vitest";
import { liveSession } from "@/lib/maya-live";
import { settle, settledLine } from "@/lib/maya-live-settled";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { createTextSession } from "@/lib/maya-text";

const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };

async function lesson(problem: "subtract-52-28" | "add-27-39", ask: string) {
  let now = Date.UTC(2026, 11, 27, 16);
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: SAMPLE_PACKAGES[problem], model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 3 };
  const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await live.start();
  live.say(ask);
  live.replied();
  return live;
}
const events = (live: Awaited<ReturnType<typeof lesson>>) => live.report.events.map((e) => e.kind);
const take = () => lesson("subtract-52-28", "What is 52 minus 28?");
const add = () => lesson("add-27-39", "What is 27 plus 39?");
const fresh = async () => {
  const live = await add();
  live.hear("66");
  live.say("Want to try 18 plus 5?");
  live.replied();
  return live;
};
const NO_VERDICT = /Don't say if any number they said is right or wrong, and don't say a number yourself/;

describe("a child who corrects their own number in one breath", () => {
  it.each(["34, no wait, 24", "34, sorry, 24", "I think 34, actually 24", "34 oops 24", "34, scratch that, 24", "34, make that 24", "34, hold on, 24", "24, no, 34, no, 24", "34 no 26, no wait, 24", "My answer is 34, no, that's wrong, it's 24", "52 minus 28 is 34, no wait, 24", "Twenty... twenty-four"])("has the right answer when the newest number is right: %s", async (line) => {
    const live = await take();
    live.hear(line);
    expect(live.session.solved).toBe("child");
    expect(events(live)).toEqual(["right"]);
  });

  it.each(["24, no wait, 34", "24, sorry, 34", "I think 24, actually 34", "24, make that 34", "52 minus 28 is 24, no wait, 34"])("has one wrong answer when the newest number is wrong, and Maya is not told the first one was right: %s", async (line) => {
    const live = await take();
    const notes = live.hear(line).notes.join(" ");
    expect(live.session.solved).toBeNull();
    expect(events(live)).toEqual(["wrong_answer"]);
    expect(notes).toContain("34");
    expect(notes).not.toMatch(/\b24\b/);
  });

  it("does not record a wrong step the child put right in the same sentence", async () => {
    const live = await add();
    const notes = live.hear("7 plus 9 is 15, no wait, 16").notes.join(" ");
    expect(events(live)).not.toContain("wrong_answer");
    expect(live.session.done).toEqual(["ones"]);
    expect(notes).not.toContain("15");
  });

  it("keeps two separate answers as two attempts", async () => {
    const live = await take();
    live.hear("34");
    live.say("How did you get that?");
    live.replied();
    live.hear("No, 24");
    expect(events(live)).toEqual(["wrong_answer", "right"]);
  });

  it("keeps a corrected question a question", async () => {
    const live = await add();
    expect(live.hear("Is it 56, no, 66").notes.join(" ")).toMatch(/asking if it is 66, or guessing/);
    expect(live.session.solved).toBeNull();
    expect(settle("Is it 56, no, it's 66", () => false)).toEqual({ answer: "It's 66." });
  });

  it.each([["27 plus 39 is 56, no, is it 66", 66, add], ["27 plus 39 is 56, no, is it 66?", 66, add], ["27 plus 39 is 56, no, 66?", 66, add], ["18 plus 5 is 22, no, is it 23", 23, fresh]] as const)("keeps a question about a whole sum a question: %s", async (line, n, start) => {
    const live = await start();
    const before = events(live);
    expect(live.hear(line).notes).toEqual([expect.stringContaining(`asking if it is ${n}, or guessing`)]);
    expect(events(live)).toEqual(before);
  });

  it.each([["33, no wait, 23", "fresh_right"], ["23, no wait, 33", "fresh_wrong"]])("counts once for the fresh question: %s", async (line, kind) => {
    const live = await fresh();
    live.hear(line);
    expect(events(live).slice(2)).toEqual([kind]);
  });

  it("does not take a change to the workbook answer for the fresh answer", async () => {
    const live = await fresh();
    live.hear("66, no wait, 56");
    expect(events(live)).not.toContain("fresh_wrong");
  });
});

describe("a number that is not settled yet", () => {
  it.each(["24, no", "24... wait, no", "24, no, that can't be right", "24 or 34", "34 or 24?", "24 or", "34 no 24", "34 24", "34, 24", "two four", "three four", "24 point", "24, no, thirty...", "Eighty...", "The answer is eighty-", "Eighty, um", "a hundred and", "34, 24, no", "24, 34, wait", "Maybe 34 or 24", "I don't know, 34 or 24?", "Is it 34? Or 24?", "33, 24?", "24, 33, no", "34 or uh 24", "34, um, or, like, 24", "34 or could it be 24?", "34, erm, 24", "Eighty, erm"])("is neither right nor wrong, and Maya gives nothing away: %s", async (line) => {
    const live = await take();
    const { notes } = live.hear(line);
    expect(live.session.solved).toBeNull();
    expect(events(live).filter((kind) => kind !== "stuck")).toEqual([]);
    expect(notes).toEqual([expect.stringMatching(NO_VERDICT)]);
    expect(notes[0]).not.toMatch(/\d/);
    live.say("Take your time.");
    live.replied();
    live.hear("24");
    expect(live.session.solved).toBe("child");
  });

  it.each(["24, no wait", "34 or 24", "24, scratch that", "24, never mind", "34, 24", "34, 24, no", "34, 24?"])("opens a solved question again without a verdict: %s", async (line) => {
    const live = await take();
    live.hear("24");
    live.say("Yes, 24.");
    live.replied();
    expect(live.hear(line).notes).toEqual([expect.stringMatching(NO_VERDICT)]);
    expect(live.session.solved).toBeNull();
  });

  it.each(["16, scratch that", "7 plus 9 is 16, never mind", "Fifty, 66"])("keeps a solved question solved when only a step is taken back: %s", async (line) => {
    const live = await add();
    live.hear("66");
    live.say("Yes, 66.");
    live.replied();
    live.hear(line);
    expect(live.session.solved).toBe("child");
  });

  it.each([["66, scratch that", null], ["27 plus 39 is 66, scratch that", null], ["16, 66, no", null], ["56, 66, no", null], ["23, 66, no", null], ["56 or uh 66", null], ["16 or 66", null], ["23 or 66?", "child"], ["66, 22 or 32?", "child"], ["66, 23, scratch that", "child"], ["66, no, 23", "child"], ["16, scratch that", "child"], ["23, scratch that", "child"]])("opens the workbook question again after the offer only when its own answer is taken back: %s", async (line, solved) => {
    const live = await fresh();
    live.hear(line);
    expect(live.session.solved).toBe(solved);
    live.say("Take your time.");
    live.replied();
    live.hear("23");
    expect(live.report.fresh?.right).toBe(true);
    if (!solved && !line.includes("23")) expect(events(live).slice(2)).toEqual(["fresh_right"]);
  });

  it.each(["56 or uh 66", "16 or 66", "23 or 66?", "22 or, um, 23", "30, 23?", "66, 23, scratch that", "66, 23, no", "56 or could it be 66?", "22 or, erm, 23", "66, 22 or 32?"])("gives nothing away after the offer: %s", async (line) => {
    const live = await fresh();
    expect(live.hear(line).notes).toEqual([expect.stringMatching(NO_VERDICT)]);
    expect(events(live).slice(2)).toEqual([]);
  });

  it.each(["66, scratch that", "23, 66, scratch that", "66, no, 16, scratch that", "56 or uh 66", "56 or could it be 66?", "56 or, erm, 66?", "56, uhm, or 66", "56 or hm 66", "56 or was it 66?", "56 or should it be 66?", "56 or probably 66", "The first one, was it 56 or 66?", "This one is 23, was the first one 56 or 66?"])("keeps the fresh credit when the child then takes back the workbook answer: %s", async (line) => {
    const live = await fresh();
    live.hear("23");
    live.say("Yes, 23.");
    live.replied();
    const { notes } = live.hear(line);
    expect(live.session.solved).toBeNull();
    expect(events(live).slice(2)).toEqual(["fresh_right"]);
    expect(notes).toEqual([expect.stringMatching(NO_VERDICT)]);
  });

  it.each(["66, 23", "66, no, 23", "20, 23"])("keeps both answers when neither is taken back: %s", async (line) => {
    const live = await fresh();
    live.hear("23");
    live.say("Yes, 23.");
    live.replied();
    live.hear(line);
    expect(live.session.solved).toBe("child");
    expect(events(live).slice(2)).toEqual(["fresh_right"]);
  });

  it.each(["66, 23, scratch that", "66, 23, no", "23 or 66?", "30, 23?", "23, no", "23, no wait", "23, scratch that", "33, 23", "22, 23?", "Maybe 22 or 23", "I don't know, 22 or 23?", "The first one was 66, is this one 22 or 32?", "66, 22 or 32?", "66, 22 or could it be 32?", "The first one was 66, is this one 23 or 32?", "23 or could it be 66?", "23 or, erm, 66?", "22 or could it be 23?"])("takes back the fresh credit after Maya replied, and gives no answer away: %s", async (line) => {
    const live = await fresh();
    live.hear("23");
    live.say("Yes, 23.");
    live.replied();
    const { notes } = live.hear(line);
    expect(events(live).slice(2)).toEqual([]);
    expect(live.report.fresh?.right).toBe(false);
    expect(live.session.solved).toBe("child");
    expect(notes).toEqual([expect.stringMatching(NO_VERDICT)]);
    expect(notes[0]).not.toMatch(/\d/);
  });

  it.each(["I don't know, 56 or 66", "Is it 66? No, it's 56", "66, no, 56?", "Not 66, 56", "56, 66?", "25, 66?", "66, 25, no", "56 or uh 66", "16, 66, no", "16, 50, 66, scratch that"])("does not tell Maya that 66 is right when the child has not settled on it: %s", async (line) => {
    const live = await add();
    expect(live.hear(line).notes.join(" ")).not.toMatch(/\b66\b/);
    expect(live.session.solved).toBeNull();
  });

  it("is one answer to the fresh question when the rest of the number follows", async () => {
    const live = await fresh();
    live.hear("Twenty...");
    expect(events(live).slice(2)).toEqual([]);
    live.hear("three");
    expect(events(live).slice(2)).toEqual(["fresh_right"]);
    const wrong = await fresh();
    wrong.hear("Thirty...");
    expect(events(wrong).slice(2)).toEqual([]);
    wrong.hear("three");
    expect(events(wrong).slice(2)).toEqual(["fresh_wrong"]);
  });

  it.each([["33, no wait"], ["22 or 23"], ["Thirty..."]])("gives no independent credit for the fresh question after %s and a word from Maya", async (line) => {
    const live = await fresh();
    live.hear(line);
    live.say("Take your time.");
    live.replied();
    live.hear("23");
    expect(events(live).slice(2)).toEqual([]);
  });
});

describe("a wrong fresh answer when the reader hears that someone helped", () => {
  it.each<[string, string[], string[]]>([
    ["on that answer", ["33"], []],
    ["on an answer said in two parts", ["Thirty...", "three", "My dad told me 33"], []],
    ["on an answer said in two parts both times", ["33", "My dad told me thirty...", "three"], []],
    ["on an answer then said in words", ["21", "My dad told me twenty-one"], []],
    ["on an answer then said in split words", ["21", "My dad told me that one is twenty one"], []],
    ["on a new answer said in words", ["33", "My dad told me twenty-one"], ["fresh_wrong"]],
    ["on a new answer after one in two parts", ["Thirty...", "three", "My dad told me 23"], ["fresh_wrong"]],
    ["after Maya asked how", ["33", "Maya: Not quite. How did you get 33?", "My dad told me that one"], []],
    ["on a later answer", ["33", "Maya: Move 2 from the 5 to the 18.", "My dad says it's 23"], ["fresh_wrong"]],
    ["from Maya, who taught after it", ["33", "Maya: Move 2 from the 5 to the 18.", "Oh, you showed me"], ["fresh_wrong"]],
  ])("counts the first try only when the help came later: %s", async (_, lines, want) => {
    const live = await fresh();
    for (const line of lines) if (line.startsWith("Maya: ")) { live.say(line.slice(6)); live.replied(); } else live.hear(line);
    live.helped();
    expect(events(live).slice(2)).toEqual(want);
    expect(live.report.fresh).toMatchObject({ helped: true, tried: true });
    expect(live.session.assistance).toContain("hint");
  });
});

describe("other lines with more than one number", () => {
  it("does not take the fresh answer for a workbook step", () => {
    const [workbook, easy] = [{ question: "27 + 39 = ?", answer: 66, known: new Set([27, 39, 16]) }, { question: "9 + 7 = ?", answer: 16, known: new Set([9, 7]) }];
    expect(settledLine("33, 16, no", workbook, easy, true)).toMatchObject({ hold: "taken_back", reopens: true, revisits: false });
  });
  const isStep = (n: number) => [16, 50, 6, 60, 7, 9, 20, 30, 27, 39].includes(n);
  it.each(["66", "It's 66.", "16, 50, 66", "16, 66", "16, 66?", "56, no, 66?", "66, is it 66?", "7, 9, 16, no", "No, 66", "Not 56, 66", "66, not 56", "I got 16 and 50, so 66", "My mom said 56, no wait, 66", "On the first one 56, no, 66", "I have 56 cards, no, 57", "66 actually", "Sixty", "20 and 30 is fifty...", "Six tens and six ones", "40, 41, 42", "What?", "um"])("are left as they are: %s", (line) => expect(settle(line, isStep)).toBeNull());
  it("stay quick when the line is very long", () => {
    const from = Date.now();
    for (const x of ["no, wait, um, it's ", "34, no, ", "that's "]) settle(`${x.repeat(3000)}x`, isStep);
    expect(Date.now() - from).toBeLessThan(2000);
  });
});
