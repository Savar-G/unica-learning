import { describe, expect, it } from "vitest";
import { helloLine, spokenQuestion } from "@/lib/maya";
import { liveSession } from "@/lib/maya-live";
import { stuckSteps } from "@/lib/maya-live-stuck";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { createTextSession } from "@/lib/maya-text";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };

async function lesson(problem: "subtract-52-28" | "add-27-39" | "subtract-83-46") {
  let now = Date.UTC(2026, 11, 27, 16);
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: SAMPLE_PACKAGES[problem], model, clock: () => (now += 7000), runner: "text" as const, tutor: true, childName: "Robin", grade: 3 };
  const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await live.start();
  return live;
}

async function play(problem: "subtract-52-28" | "add-27-39" | "subtract-83-46", lines: readonly string[]) {
  const live = await lesson(problem);
  const heard: string[] = [];
  for (const line of lines) {
    if (line.startsWith("Maya: ")) {
      for (const sentence of line.slice(6).split(/(?<=[.?!]) /)) live.say(sentence);
      live.replied();
    } else heard.push(live.hear(line).notes.join(" "));
  }
  return { heard, last: heard.at(-1)!, live };
}

const STUCK = /They are still stuck/;
const TEN = /For the ones, you could (?:put both groups of loose ones together, bundle 10 of them into 1 ten|open 1 ten into 10 loose ones)/;
const ONES = "Maya: What is 7 plus 9?";
const WHOLE = "Maya: What is 27 plus 39?";

describe("a child who misses the same step twice", () => {
  it.each<[string, "subtract-52-28" | "add-27-39", string[]]>([
    ["two wrong results for the step", "add-27-39", [ONES, "15", "Maya: Not quite. Count on from 9. What is 7 plus 9?", "14"]],
    ["a wrong result, then no idea", "add-27-39", [ONES, "15", "Maya: Try it with your fingers. What is 7 plus 9?", "I don't get it"]],
    ["no idea twice", "add-27-39", [ONES, "I don't know", "Maya: What does 7 need to get to 10?", "I don't know"]],
    ["no idea how to start, then no idea after a hint", "add-27-39", [WHOLE, "I don't know", "Maya: Try the ones first.", "I don't get it"]],
    ["two wrong whole answers", "add-27-39", [WHOLE, "56", "Maya: Look at the ones first. What is 27 plus 39?", "65"]],
    ["two wrong results in a subtraction", "subtract-52-28", ["Maya: What is 12 minus 8?", "6", "Maya: Think about 8 plus something. What is 12 minus 8?", "7"]],
    ["two false sums for the step", "add-27-39", [ONES, "7 plus 9 is 15", "Maya: Count on from 9. What is 7 plus 9?", "7 plus 9 is 14"]],
    ["a false sum for the step after the whole question", "add-27-39", [WHOLE, "I think 9 plus 7 is 15", "Maya: Count on from 9. What is 7 plus 9?", "14"]],
    ["two false whole sums", "add-27-39", [WHOLE, "27 plus 39 is 56", "Maya: Look at the ones first. What is 27 plus 39?", "27 plus 39 is 65"]],
    ["two false sums in a subtraction", "subtract-52-28", ["Maya: What is 12 minus 8?", "12 minus 8 is 6", "Maya: Think about 8 plus something. What is 12 minus 8?", "12 minus 8 is 7"]],
    ["a wrong whole answer, then no idea on the same question", "add-27-39", [WHOLE, "56", "Maya: Look at the ones first. What is 27 plus 39?", "I don't know"]],
    ["a wrong whole answer, then no idea after a hint", "add-27-39", [WHOLE, "56", "Maya: Count on from 9. What do you get now?", "I don't know"]],
    ["no idea, then a wrong whole answer", "add-27-39", [WHOLE, "I don't know", "Maya: Look at the ones first. What is 27 plus 39?", "56"]],
    ["a hint with no question", "add-27-39", [ONES, "15", "Maya: Count on from 9.", "14"]],
  ])("gets a picture of the ten, without the answer: %s", async (_, problem, lines) => {
    const { heard, last } = await play(problem, lines);
    expect(heard[0]).not.toMatch(STUCK);
    expect(last).toMatch(STUCK);
    expect(last).toMatch(TEN);
    const added = last.slice(last.search(STUCK));
    expect(added).toMatch(/If they have their own way that works, stay with it\. Don't say the answer to the whole question/);
    expect(added.match(/\d+/g)?.every((n) => n === "10" || n === "1")).toBe(true);
  });

  it.each([
    ["Maya already showed the ten", [ONES, "15", "Maya: Trade 10 ones for 1 ten. What is 7 plus 9?", "14"]],
    ["the child is on the tens, named before the question", ["Maya: Look at the tens. What do you get?", "I don't know", "Maya: Think of dimes. Now look at the tens. What do you get?", "I don't know"]],
    ["the child counts on", [ONES, "15", "Maya: How did you do it?", "I counted on from 9", "Maya: Start at 9 and go 7 more. What is 7 plus 9?", "14"]],
    ["the child is on the tens", ["Maya: What is 20 plus 30?", "I don't know", "Maya: Think of 2 tens and 3 tens. What is 20 plus 30?", "I don't know"]],
  ])("gets another way, but not that picture: %s", async (_, lines) => {
    const { last } = await play("add-27-39", lines);
    expect(last).toMatch(STUCK);
    expect(last).not.toMatch(TEN);
  });

  it("gets the picture once, so later help can go on to show more", async () => {
    const { heard } = await play("add-27-39", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "14", "Maya: Picture 7 dots and 9 dots. What is 7 plus 9?", "13"]);
    expect(heard.map((x) => TEN.test(x))).toEqual([false, true, false]);
    expect(heard[2]).toMatch(STUCK);
  });
});

describe("a line that is not a second miss", () => {
  it.each<[string, string[]]>([
    ["wrong and asking for help in one line", [WHOLE, "I don't get it. The answer is 56."]],
    ["wrong, then asking for help before Maya speaks", [WHOLE, "56", "I don't get it"]],
    ["cannot say why, before Maya helped", [WHOLE, "56", "Maya: What makes you think so?", "I don't know"]],
    ["cannot say why, after only a verdict", [WHOLE, "56", "Maya: Not quite. What makes you think so?", "I don't know"]],
    ["says the same number again when asked how", [WHOLE, "56", "Maya: How did you get that?", "56"]],
    ...["How did you get 15?", "What makes you think 15 is right?", "How did you get 15 for 7 plus 9?", "Sorry, I didn't hear you.", "Did you say fifteen?", "15 is not quite right."].map((x): [string, string[]] => [`cannot say why, after only "${x}"`, [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    ["cannot say why 56 is right", [WHOLE, "56", "Maya: What makes you think 56 is right?", "I don't know"]],
    ["gives the same result as a sum when asked how", [ONES, "15", "Maya: How did you get 15?", "7 plus 9 is 15"]],
    ["the tens, named before the question", [ONES, "15", "Maya: Now look at the tens. What do you get?", "I don't know"]],
    ["the tens, named with no question", [ONES, "15", "Maya: Now try 20 plus 30.", "I don't know"]],
    ["a false sum for the step, after a wrong whole answer", [WHOLE, "56", "Maya: Try the ones first. What is 7 plus 9?", "7 plus 9 is 15"]],
    ["false sums Maya's facts do not cover", [WHOLE, "7 plus 3 is 11", "Maya: Use your fingers. What is 7 plus 3?", "7 plus 3 is 12"]],
    ["the next step, after Maya did the first", [ONES, "15", "Maya: 7 plus 9 is 16. What is 20 plus 30 plus 10?", "I don't know"]],
    ["the next step, after the child got the first", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "7 plus 9 is 16", "Maya: What goes in the tens?", "I don't know"]],
    ["a wrong whole answer, then the first step", [WHOLE, "56", "Maya: Let's look at the ones. What is 7 plus 9?", "I don't know"]],
    ["another step", [ONES, "15", "Maya: Let's try the other part. What is 20 plus 30?", "I don't know"]],
    ["a true step", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "16"]],
    ["a number that can be a step", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "50"]],
    ["the start of a number", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "4"]],
    ["a question Maya's facts do not cover", ["Maya: What is 7 plus 3?", "11", "Maya: Use your fingers. What is 7 plus 3?", "12"]],
    ["the right whole answer", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "66"]],
  ])("does not say they are still stuck: %s", async (_, lines) => {
    expect((await play("add-27-39", lines)).last).not.toMatch(STUCK);
  });

  it.each([
    "um", "Okay", "Let me think", "I don't know, let me think", "I don't get it yet, one second", "I can't hear you", "I don't need help", "Show me", "I don't know, just tell me",
    "14, no wait", "14 or 13", "I don't know, 14 or 13?", "Is it 14?", "Is it 66? I don't know",
    "Maybe 14", "I don't know, is it 16?", "Is it 14? I don't know", "Maybe 7 plus 9 is 14", "7 plus 9 is 14, no wait", "7 plus 9 is 14, let me think",
  ])("keeps the count when they say: %s", async (line) => {
    const { heard } = await play("add-27-39", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", line, "Maya: Picture 7 dots and 9 dots. What is 7 plus 9?", "13"]);
    expect(heard[1]).not.toMatch(STUCK);
    expect(heard[2]).toMatch(STUCK);
  });

  const HELP = "Maya: Count on from 9. What is 7 plus 9?";
  it.each([
    "My friend said 7 plus 9 is 15.", "You said 7 plus 9 is 15.", "The book says 7 plus 9 is 15.", "My mom told me that seven plus nine is fifteen", "I asked my friend and she said 7 plus 9 is 15", "I think you said, 7 plus 9 is 15",
  ])("does not count someone else's sum: %s", async (line) => {
    expect((await play("add-27-39", [ONES, line, HELP, "14"])).last).not.toMatch(STUCK);
    expect((await play("add-27-39", [ONES, "15", HELP, line])).last).not.toMatch(STUCK);
  });

  it.each([
    "I said 7 plus 9 is 15", "I counted my fingers and said 7 plus 9 is 15", "My friend and I said 7 plus 9 is 15", "My friend said 7 plus 9 is 16 but I think 7 plus 9 is 15", "My friend said 16, 7 plus 9 is 15",
    "You said 16. 7 plus 9 is 15.", "You said to count on, so 7 plus 9 is 15", "7 plus 9 is 15, but my friend said 7 plus 9 is 16",
  ])("still counts the child's own sum: %s", async (line) => {
    expect((await play("add-27-39", [ONES, line, HELP, "14"])).last).toMatch(STUCK);
    expect((await play("add-27-39", [ONES, "15", HELP, line])).last).toMatch(STUCK);
  });

  it("counts help that brings a new number, and a wrong word with no number", async () => {
    expect((await play("add-27-39", [ONES, "15", "Maya: How did you get 15 when 9 plus 6 is 15?", "I don't know"])).last).toMatch(STUCK);
    const stuck = stuckSteps(SAMPLE_PACKAGES["add-27-39"] as OperationPackage);
    const talk = (...say: string[]) => say.map((x) => ({ kind: "maya" as const, output: { say: [x] } }) as unknown as TraceTurn);
    const miss = { heard: "false", done: [], wrong: { value: null }, lone: null, struggling: false };
    expect(stuck.missed({ ...miss, talk: talk("Is it true?") })).toEqual([]);
    expect(stuck.missed({ ...miss, talk: talk("Is it true?", "Look at both sides.") })).toHaveLength(1);
  });

  it("does not repeat the note while they think after a second miss", async () => {
    const { heard } = await play("add-27-39", [ONES, "15", "Maya: Count on from 9. What is 7 plus 9?", "14", "um", "Maya: Bundle 10 of them.", "Let me think"]);
    expect(heard.map((x) => STUCK.test(x))).toEqual([false, true, false, false]);
  });

  it("counts help only once the child has heard it", async () => {
    const live = await lesson("add-27-39");
    const said = (text: string, from: number) => live.hear(text, true, { from, steps: [{ text, to: from + 500 }] }).notes.join(" ");
    live.say("What is 7 plus 9?", 1000, undefined, 2000);
    live.replied();
    said("15", 4000);
    live.say("Count on from 9.", 5000, undefined, 6000);
    live.replied();
    expect(said("I don't get it", 5500)).not.toMatch(STUCK);
    expect(said("I don't get it", 9000)).toMatch(STUCK);
  });
});

const HINT = "Maya: Count on from 9. What is 7 plus 9?";
const WHOLE_HINT = "Maya: Look at the ones first. What is 27 plus 39?";
const TAKE = "Maya: What is 52 minus 28?";
const hellos = (problem: "subtract-52-28" | "add-27-39") => [helloLine(SAMPLE_PACKAGES[problem].text), spokenQuestion(helloLine(SAMPLE_PACKAGES[problem].text))].map((x) => `Maya: ${x}`);

describe("what counts as a miss, and as help", () => {
  it.each<[boolean, "subtract-52-28" | "add-27-39", string[]]>([
    [true, "add-27-39", [WHOLE, "39 plus 27 is 56", WHOLE_HINT, "39 plus 27 is 65"]],
    [true, "add-27-39", [WHOLE, "56", "Maya: Look at the ones first. What is 39 plus 27?", "I don't know"]],
    [true, "subtract-52-28", [TAKE, "52 minus 28 is 36", "Maya: Look at the ones first. What is 52 minus 28?", "52 minus 28 is 34"]],
    [false, "subtract-52-28", [TAKE, "28 minus 52 is 36", "Maya: Look at the ones first. What is 52 minus 28?", "28 minus 52 is 34"]],
    ...["You said 15. How did you get that?", "You said 15, so how did you get that?", "15, how did you get that?", "You got 15 for 7 plus 9. What makes you think that's right?", "What makes you think it's 15?", "I heard you say 15. How'd you get 15?", "You're very close.", "How did you get 15?"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    [true, "add-27-39", [ONES, "15", "Maya: You said 15, but 9 plus 6 is 15. How did you get that?", "I don't know"]],
    [true, "add-27-39", [ONES, "15", "Maya: You said 15. Count on from 9. How did you get that?", "I don't know"]],
    ...["Try 7 plus 9. What do you get?", "Now try 7 plus 9.", "Add 7 and 9. What do you get?"].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "56", `Maya: ${x}`, "I don't know"]]),
    [true, "add-27-39", [ONES, "15", "Maya: Count on from 9. Now try 7 plus 9.", "14"]],
    [true, "add-27-39", [WHOLE, "56", "Maya: Try 7 plus 9 first. Then what is the whole answer?", "I don't know"]],
    [false, "add-27-39", [ONES, "15", "Maya: Try 7 plus 9 later. Now look at the tens. What do you get?", "I don't know"]],
    ...["I heard you say 7 plus 9 is 15", "I heard my friend say 7 plus 9 is 15", "7 plus 9 is 15, my friend said.", "7 plus 9 is 15, that's what you said", "7 plus 9 is 15, my mom told me"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", HINT, x]]),
    [false, "add-27-39", [WHOLE, "56", WHOLE_HINT, "27 plus 39 is 65, my friend said."]],
    ...["7 plus 9 is 15, that's what I said", "7 plus 9 is 15, my friend and I said", "I'd say 7 plus 9 is 15", "I heard you, but I say 7 plus 9 is 15", "7 plus 9 is 15, my friend said 16", "7 plus 9 is 16, my friend said, but I think 7 plus 9 is 15"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [ONES, "15", HINT, x]]),
    [true, "add-27-39", [WHOLE, "56", WHOLE_HINT, "27 plus 39 is 56, my friend said, but I got 65"]],
    [true, "add-27-39", [WHOLE, "27 plus 39 is 56", WHOLE_HINT, "65"]],
    [true, "add-27-39", ["I added the tens first", WHOLE, "56", WHOLE_HINT, "65"]],
    ...["50", "57", "6"].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "27 plus 39 is 56", WHOLE_HINT, x]]),
    [false, "add-27-39", [ONES, "15", HINT, "Probably 14"]],
    [true, "add-27-39", [ONES, "15", HINT, "Probably 14", "Maya: Picture 7 dots and 9 dots. What is 7 plus 9?", "13"]],
    [true, "add-27-39", [ONES, "15", HINT, "14"]],
    ...["Try 2 plus 3 plus 1, what do you get?", "Try 7 plus 9 later, now look at the tens, what do you get?", "Try 7 plus 9 and then 2 plus 3 plus 1, what do you get?", "Try 7 plus 9, then what is 2 plus 3 plus 1?"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    [true, "add-27-39", [ONES, "15", "Maya: Try 7 plus 9, what do you get?", "14"]],
    [false, "add-27-39", [WHOLE, "56", "Maya: Try 7 plus 9, what do you get?", "I don't know"]],
    ...["Try 7 plus 9, then what is the whole answer?", "Try 7 plus 9, then what is 27 plus 39?", "Try 7 plus 9 first. What is the final answer, and how do you know?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "56", `Maya: ${x}`, "I don't know"]]),
    ...[...["Okay", "Ok", "Alright", "Oh", "Got it", "I see", "Okay so"].map((x) => `${x}, 15. How did you get that?`), "Okay so 15. How did you get that?", "Can you show me how you got 15?", "Can you explain how you got 15?", "What did you do to get 15?", "How did you come up with 15?", "So your answer is 15.", "Did you mean 15?"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    ...["Okay, 15. Count on from 9. What is 7 plus 9?", "Can you show me how you got 15 with your fingers?", "Did you mean 15 or 16?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    ...["Can you try", "Could you add"].flatMap((x): [boolean, "add-27-39", string[]][] => [
      [false, "add-27-39", [ONES, "15", `Maya: ${x} 2 plus 3 plus 1?`, "I don't know"]],
      [true, "add-27-39", [ONES, "15", `Maya: ${x} 7 plus 9?`, "14"]],
    ]),
    ...["Can you try to say why 7 plus 9 is hard?", "Can you add 7 plus 9 is 16?", "Can you try 7 plus 9 or 2 plus 3 plus 1?", "Did you try 7 plus 9?"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "14"]]),
    [true, "add-27-39", [WHOLE, "56", "Maya: Can you try 7 plus 9, then what is the whole answer?", "I don't know"]],
    ...["Is 15 your answer?", "Walk me through how you got 15.", "Hmm, 15. How did you get to 15?", "How did you get to 15?", "Can you show me how you got to 15?", "What did you do to get to 15?"]
      .map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    ...["Walk me through how you got 56.", "Tell me about how you got 56."].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "56", `Maya: ${x}`, "I don't know"]]),
    ...["Start at 9.", "Look at the 9.", "Can you start at 9?", "What does 7 need to get to 10?"].map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    [true, "add-27-39", ["Maya: Let's make 10.", ONES, "15", "Maya: What does 7 need to get to 10?", "I don't know"]],
    ...["Start at 8.", "Can you start at 8?"].map((x): [boolean, "subtract-52-28", string[]] => [true, "subtract-52-28", ["Maya: What is 12 minus 8?", "12 minus 8 is 8", `Maya: ${x}`, "I don't know"]]),
    ...["Okay, can you try", "So, could you add", "Now can you try", "Good try, can you add", "You worked on 7 plus 9, now can you try"].flatMap((x): [boolean, "add-27-39", string[]][] => [
      [false, "add-27-39", [ONES, "15", `Maya: ${x} 2 plus 3 plus 1?`, "I don't know"]],
      [true, "add-27-39", [ONES, "15", `Maya: ${x} 7 plus 9?`, "14"]],
    ]),
    [false, "add-27-39", [ONES, "15", "Maya: Why can you add 7 plus 9?", "14"]],
    ...["Can you try 39 plus 27?", "Could you add 39 plus 27?", "Okay, can you add 39 and 27?", "Can you try 27 plus 39?"].flatMap((x): [boolean, "add-27-39", string[]][] => [
      [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: Count on from 9. ${x}`, "65"]],
      [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: Count on from 9. ${x}`, "Maybe 65"]],
      [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: Count on from 9. ${x}`, "My friend said 39 plus 27 is 65"]],
    ]),
    ...["How did you get to 15 for 7 plus 9?", "Can you show me how you got to 15 for 7 plus 9?", "What did you do to get to 15 for 7 plus 9?"].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [ONES, "15", `Maya: ${x}`, "I don't know"]]),
    [false, "subtract-52-28", ["Maya: What is 12 minus 8?", "12 minus 8 is 8", "Maya: Is 8 your answer?", "I don't know"]],
    ...["Try 39 plus 27, what do you get?", "Try 39 plus 27. What do you get?", "Try 27 plus 39, what do you get?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, "65"]]),
    [false, "add-27-39", [WHOLE, "39 plus 27 is 56", "Maya: Try 7 plus 9, what do you get?", "15"]],
    ...["We have 39 plus 27. How many loose ones?", "Let's look at 39 plus 27 again. How would you start?", "Look at 27 plus 39. What would you do first?", "Look at 39 plus 27. What's your first step?", "We have 39 plus 27. What do you want to try?", "Try 39 plus 27. What do you get? Where would you start?"]
      .flatMap((x) => ["15", "I don't know"].map((y): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, y]])),
    ...["Try 39 plus 27. Where would you start? What do you get?", "Try 39 plus 27. Can you solve it?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, "65"]]),
    ...["How would you start 27 plus 39?", "Where would you start with 39 plus 27?", "What would you do first for 27 plus 39?", "What's the first step in 39 plus 27?", "What’s the first step in 39 plus 27?", "What do you notice about 39 plus 27?", "What is 39 plus 27? How would you start 39 plus 27?", "Count on from 9. How would you start 27 plus 39?", ...["What do you notice?", "What are you thinking?", "What do you know?", "How many ones do you get?", "Can we start with the ones?"].map((x) => `Look at 39 plus 27. ${x}`)]
      .flatMap((x) => ["15", "I don't know"].map((y): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, y]])),
    ...["Try 39 plus 27. What do you get?", "Try 39 plus 27. Can you solve it?", "Try 39 plus 27. What does it come to?", "Count on from 9. How would you do 27 plus 39?"]
      .flatMap((x) => ["15", "I don't know"].map((y): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, y]])),
    ...["How would you start 27 plus 39 and what do you get?", "How would you start? What is 27 plus 39?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x}`, "15"]]),
    [false, "add-27-39", [ONES, "15", "Maya: Okay, why can you add 7 plus 9?", "14"]],
    ...["Can you try SUM again?", "Can you try SUM now?", "Can you try SUM for me?", "Can you please try SUM?", "I see how you did that, can you try SUM?"].flatMap((x): [boolean, "subtract-52-28" | "add-27-39", string[]][] => [
      [true, "add-27-39", [ONES, "15", `Maya: Count on from 9. ${x.replace("SUM", "7 plus 9")}`, "14"]],
      [true, "subtract-52-28", ["Maya: What is 12 minus 8?", "6", `Maya: Count up from 8. ${x.replace("SUM", "12 minus 8")}`, "7"]],
      [false, "add-27-39", [ONES, "15", `Maya: ${x.replace("SUM", "2 plus 3 plus 1")}`, "I don't know"]],
    ]),
    ...["again now", "again for me", "once more", "one more time"].flatMap((x): [boolean, "subtract-52-28" | "add-27-39", string[]][] => [
      [true, "add-27-39", [ONES, "15", `Maya: Count on from 9. Can you try 7 plus 9 ${x}?`, "14"]],
      [false, "add-27-39", [ONES, "15", `Maya: Count on from 9. Can you try 7 plus 9 ${x}?`, "Maybe 14"]],
      [true, "add-27-39", [WHOLE, "56", `Maya: Count on from 9. Can you try 27 plus 39 ${x}?`, "65"]],
      [false, "add-27-39", [WHOLE, "56", `Maya: Can you try 27 plus 39 ${x}?`, "I don't know"]],
      [true, "subtract-52-28", ["Maya: What is 12 minus 8?", "6", `Maya: Count up from 8. Can you try 12 minus 8 ${x}?`, "7"]],
    ]),
    [true, "subtract-52-28", [TAKE, "36", "Maya: Count up from 28. Can you try 52 minus 28?", "34"]],
    [false, "subtract-52-28", [TAKE, "36", "Maya: Count up from 28. Can you try 28 minus 52?", "34"]],
    ...hellos("add-27-39").flatMap((x): [boolean, "add-27-39", string[]][] => [
      [true, "add-27-39", [x, "56", WHOLE_HINT, "65"]],
      [true, "add-27-39", [x, "56", WHOLE_HINT, "I don't know"]],
      [true, "add-27-39", [x, "The answer is 56", WHOLE_HINT, "65"]],
      [true, "add-27-39", [x, "I don't know", WHOLE_HINT, "56"]],
      [false, "add-27-39", [x, "56"]],
      [false, "add-27-39", [x, "Maybe 56", WHOLE_HINT, "65"]],
      [false, "add-27-39", [x, "15", ONES, "14"]],
      [false, "add-27-39", [x, "56", x, "15"]],
    ]),
    ...hellos("subtract-52-28").map((x): [boolean, "subtract-52-28", string[]] => [true, "subtract-52-28", [x, "36", "Maya: Look at the ones first. What is 52 minus 28?", "34"]]),
    ...["For SUM, what do you want to try first?", "For SUM, what would you try?", "Where do you want to start with SUM?", "How do you want to start SUM?", "How would you like to start SUM?", "What is SUM and how would you start?", "How would you start SUM and how do you know?", "How would you start SUM and what's your first step?", "Why can you add SUM?", "Why can you add SUM once more?", "How can you add SUM again?", "How can you add SUM one more time?", "Count on from 9. How can you add SUM one more time?"]
      .flatMap((x) => ["27 plus 39", "39 plus 27"].flatMap((sum) => ["15", "65"].map((y): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x.replace("SUM", sum)}`, y]]))),
    ...["How would you start SUM and what do you get?", "How would you do SUM and what do you get?", "What’s the first step in SUM and what is the answer?", "Where do you want to start with SUM and what does it come to?", "How would you start and what is SUM?", "How would you start SUM and can you tell me what you get?", "How can you add SUM and what do you get?", "Can you try SUM one more time?"]
      .flatMap((x) => ["27 plus 39", "39 plus 27", "39 + 27"].map((sum): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: ${x.replace("SUM", sum)}`, "65"]])),
    ...["Maybe 65", "My friend said 39 plus 27 is 65"].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "39 plus 27 is 56", "Maya: How would you start 39 plus 27 and what do you get?", x]]),
    [false, "add-27-39", [WHOLE, "56", "Maya: How would you add the ones in 27 plus 39 and what do you get?", "15"]],
    ...["Why don't you try 27 plus 39 once more?", "How much is 27 plus 39 one more time?", "What is 27 plus 39 and why?", "I see how you did that, can you try 27 plus 39 one more time?"]
      .map((x): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "56", `Maya: ${x}`, "65"]]),
    [false, "add-27-39", [WHOLE, "56", "Maya: How would you start 27 plus 39 and what is 7 plus 9?", "15"]],
    [true, "add-27-39", [ONES, "15", "Maya: How would you start 7 plus 9 and what do you get?", "14"]],
    [true, "subtract-52-28", [TAKE, "36", "Maya: How would you start 52 minus 28 and what do you get?", "34"]],
    [false, "subtract-52-28", [TAKE, "36", "Maya: How would you start 28 minus 52 and what do you get?", "34"]],
    ...hellos("add-27-39").flatMap((x): [boolean, "add-27-39", string[]][] => [
      ...["56", "The answer is 56", "27 plus 39 is 56", "I don't know"].flatMap((first) => ["65", "I don't know"].map((then): [boolean, "add-27-39", string[]] => [true, "add-27-39", [x, first, "Maya: Count on from 9.", then]])),
      [true, "add-27-39", ["Hi", x, "Hello", x, "56", "Maya: Not quite. Count on from 9.", "65"]],
      [true, "add-27-39", ["I need help with 27 plus 39", x, "56", "Maya: Count on from 9.", "65"]],
      [false, "add-27-39", [x, "56", "Maya: Not quite.", "56"]],
      [false, "add-27-39", [x, "56", "Maya: Count on from 9.", "Maybe 65"]],
      [false, "add-27-39", [x, "56", `${x} Count on from 9.`, "65"]],
      [false, "add-27-39", [x, "I don't know", `${x} Count on from 9.`, "65"]],
      [false, "add-27-39", ["27 plus 39 is 56", `${x} Count on from 9.`, "65"]],
      [false, "add-27-39", [x, "56", "Maya: Count on from 9. How would you start 27 plus 39?", "65"]],
    ]),
    ...hellos("subtract-52-28").flatMap((x) => ["36", "I don't know"].map((first): [boolean, "subtract-52-28", string[]] => [true, "subtract-52-28", [x, first, "Maya: Not quite. You can count up from 28.", "34"]])),
    ...["what answer do you get", "what number do you get", "what total do you get", "what answer did you get", "tell me what number you get"].flatMap((x): [boolean, "subtract-52-28" | "add-27-39", string[]][] => [
      ...["27 plus 39", "39 plus 27"].map((sum): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: How would you start ${sum} and ${x}?`, "65"]]),
      [true, "subtract-52-28", [TAKE, "36", `Maya: How would you start 52 minus 28 and ${x}?`, "34"]],
      [false, "subtract-52-28", [TAKE, "36", `Maya: How would you start 28 minus 52 and ${x}?`, "34"]],
      [false, "add-27-39", [WHOLE, "56", `Maya: How would you add the ones in 27 plus 39 and ${x}?`, "15"]],
    ]),
    ...["what number do you get first", "what number would you start with", "what number do you have to add", "why"].map((x): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "56", `Maya: How would you start 27 plus 39 and ${x}?`, "65"]]),
    ...["what number do you get first", "what number would you start with", "what do you get first"].flatMap((x) => ["27 plus 39", "39 plus 27"].flatMap((sum) => [",", ""].flatMap((comma) => ["15", "I don't know"]
      .map((y): [boolean, "add-27-39", string[]] => [false, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: How would you start ${sum}${comma} and ${x}?`, y]])))),
    ...["what number do you get", "what answer do you get", "what total do you get"].flatMap((x) => ["27 plus 39", "39 plus 27"]
      .map((sum): [boolean, "add-27-39", string[]] => [true, "add-27-39", [WHOLE, "39 plus 27 is 56", `Maya: How would you start ${sum}, and ${x}?`, "65"]])),
    [true, "add-27-39", [WHOLE, "56", "Maya: How would you start 27 plus 39, and what do you get if we start again?", "65"]],
    [false, "subtract-52-28", [TAKE, "36", "Maya: How would you start 52 minus 28, and what number do you get first?", "34"]],
    [true, "subtract-52-28", [TAKE, "36", "Maya: How would you start 52 minus 28, and what number do you get?", "34"]],
    [false, "subtract-52-28", [TAKE, "36", "Maya: How would you start 28 minus 52, and what number do you get?", "34"]],
    ...hellos("subtract-52-28").flatMap((x) => ["I don't know", "36"].flatMap((first): [boolean, "subtract-52-28", string[]][] => [
      ...["38", "48", "Forty-eight.", "Um, 38"].map((y): [boolean, "subtract-52-28", string[]] => [false, "subtract-52-28", [x, first, "Maya: Not quite. You can count up from 28.", y]]),
      ...["34", "36", "The answer is 38", "52 minus 28 is 38"].filter((y) => y !== first).map((y): [boolean, "subtract-52-28", string[]] => [true, "subtract-52-28", [x, first, "Maya: Not quite. You can count up from 28.", y]]),
      [false, "subtract-52-28", [x, first, "Maya: You can count up from 28.", "38", "Maya: Yes, keep going.", "48"]],
      [true, "subtract-52-28", [x, first, "Maya: You can count up from 28.", "38", "Maya: Yes, keep going.", "34"]],
      [true, "subtract-52-28", [x, first, "Maya: Count up from 28. What is 52 minus 28?", "38"]],
      [true, "subtract-52-28", [x, first, "Maya: Not quite. Draw a picture.", "38"]],
    ])),
    ...hellos("add-27-39").flatMap((x) => ["I don't know", "56"].flatMap((first) => ([["49", false], ["59", false], ["56", true], ["65", true], ["The answer is 49", true]] as const).filter(([y]) => y !== first)
      .map(([y, stuck]): [boolean, "add-27-39", string[]] => [stuck, "add-27-39", [x, first, "Maya: Count on from 39.", y]]))),
  ])("still stuck is %s on %s: %j", async (stuck, problem, lines) => {
    expect(STUCK.test((await play(problem, lines)).last)).toBe(stuck);
  });

  it.each([["Count up from 46.", "56", false], ["Count up from 46.", "63", true], ["Count back from 83.", "53", false], ["Count back from 83.", "56", true]] as const)("follows the way Maya said to count: %s %s", async (hint, line, stuck) => {
    expect(STUCK.test((await play("subtract-83-46", ["Maya: What is 83 minus 46?", "I don't know", `Maya: ${hint}`, line])).last)).toBe(stuck);
  });
  it.each([
    ...["Count up from 46 and write down each number.", "Jump up from 46 and write down each number.", "Write down each number as you count up from 46.", "Count by tens from 46 and write down each number.", "Count up from 46, then look back.", "Count up from forty six to eighty three.", "Count on your fingers from 46 and write down each number.", "Count by tens starting at 46 and write down each number.", "Write down each number and count by tens from forty-six."].map((x) => [x, "56", "63"] as const),
    ...["Jump back from 83.", "Count down from 83.", "Count backwards from 83.", "Count by tens back from 83.", "Count from 83 down to 46.", "Count back from 83 and write down each number.", "Count from eighty three down to forty six.", "Count from eighty-three down to forty-six.", "Count by tens, back from 83.", "Count by tens starting at 83 and going back.", "Count on your fingers back from 83.", "Write down each number as you count from eighty three down to forty six."].map((x) => [x, "63", "56"] as const),
  ])("takes the direction from the count or jump: %s", async (hint, onTheWay, off) => {
    for (const first of ["I don't know", "47"]) {
      const last = async (line: string) => (await play("subtract-83-46", ["Maya: What is 83 minus 46?", first, `Maya: ${hint}`, line])).last;
      expect(await last(onTheWay)).not.toMatch(STUCK);
      expect(await last(off)).toMatch(STUCK);
    }
  });

  it.each([
    ...["COUNT. Tell me your final answer.", "COUNT, and tell me your final answer.", "COUNT and tell me your final answer.", "COUNT. Now give me the answer.", "COUNT. Say the total.", "COUNT. Okay, tell me the whole answer now.", "COUNT. So tell me the final answer.", "COUNT. Okay tell me your answer.", "COUNT. Just tell me the answer."].map((x) => [x, true] as const),
    ...["COUNT.", "COUNT. Tell me each number.", "COUNT. Write down each number.", "COUNT. Keep going.", "COUNT. Don't tell me the answer yet.", "COUNT. Don't just tell me the answer.", "COUNT. When you get there, just tell me the answer.", "COUNT. Just tell me each number.", "COUNT. Okay keep going.", "COUNT. When you get there, tell me the answer.", "COUNT until you get there, then tell me the answer.", "Tell me your final answer. COUNT."].map((x) => [x, false] as const),
  ])("hears a number on the way as an answer only when Maya asks for the whole answer: %s %s", async (say, stuck) => {
    for (const [problem, asks, first, count, line] of [["subtract-52-28", TAKE, "36", "Count up from 28", "38"], ["add-27-39", WHOLE, "56", "Count on from 39", "49"]] as const) {
      for (const opening of [...hellos(problem), asks]) {
        for (const miss of [first, "I don't know"]) {
          expect(STUCK.test((await play(problem, [opening, miss, `Maya: ${say.replace("COUNT", count)}`, line])).last)).toBe(stuck);
        }
      }
    }
  });

  it("goes back to counting when Maya gives a new count after asking for the whole answer", async () => {
    const lines = [TAKE, "36", "Maya: Count up from 28.", "38", "Maya: Now give me the answer.", "48"];
    expect((await play("subtract-52-28", lines)).last).toMatch(STUCK);
    expect((await play("subtract-52-28", [...lines.slice(0, -1), "Let me think", "Maya: Count up from 28.", "48"])).last).not.toMatch(STUCK);
  });
});
