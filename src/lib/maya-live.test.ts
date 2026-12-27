import { describe, expect, it, vi } from "vitest";
import * as redaction from "@/lib/child-name-redaction";
import { createTextSession } from "@/lib/maya-text";
import { liveInstructions, liveReady, liveSession, type LiveSession } from "@/lib/maya-live";
import * as liveBoard from "@/lib/maya-live-board";
import { allReadings, asSaid, joinedLine, joinedTens, spelled } from "@/lib/maya-live-line";
import type { LiveCheck } from "@/lib/maya-live-math";
import { liveSummary } from "@/lib/maya-live-report";
import { teachingPackage } from "@/lib/maya-teaching";
import { storedPlaceValue } from "@/lib/maya-teaching/place-value-samples";
import { operationResult, workedSteps, type Operation, type QuestionPackage } from "@/lib/question-package";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { learningEvent, SAFETY_GUIDANCE } from "@/lib/maya";
import { checkTrace } from "@/lib/maya-trace";

const ID = "44444444-4444-4444-8444-444444444444";
const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };

async function lesson(problem: keyof typeof SAMPLE_PACKAGES = "subtract-52-28") {
  let now = Date.UTC(2026, 11, 22, 16);
  const options = { callId: ID, package: SAMPLE_PACKAGES[problem], model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 3 };
  const resume = await createTextSession(options).saved();
  const live = liveSession({ ...options, resume, checker: "checker" });
  await live.start();
  return { live, options, wait: (ms: number) => { now += ms; } };
}
const checked = (trace: unknown) => { const r = checkTrace(JSON.parse(JSON.stringify(trace))); expect(r).toMatchObject({ ok: true }); };

const otherReadings = (raw: string) => allReadings({ sentence: spelled(raw), talk: [], before: [] }).slice(1).map((x) => x.sentence);
const readingsOf = (review: LiveCheck | null) => (review ? allReadings(review).slice(1) : []);

describe("the live lesson", () => {
  it("credits the child's own right answer and saves a readable record", async () => {
    const { live } = await lesson();
    live.say("Hi, I'm Maya, an AI tutor.");
    live.say("What would you try first for 52 minus 28?");
    const heard = live.hear("I got 24");
    expect(heard.notes.join(" ")).toMatch(/right whole answer/);
    live.say("Nice, 24 is right.");
    live.close("maya_closed");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome).toMatchObject({ reason: "solved", assistance: "independent" });
    expect(trace.turns.flatMap((t) => (t.kind === "maya" ? t.output?.say : []))).toContain("Nice, 24 is right.");
    expect(learningEvent(live.session, { parentId: "p", childId: "c" })).toBeTruthy();
    expect(liveSummary([trace])).toMatchObject({ calls: 1, solved: 1, independent: 1, childTurns: 1, mayaTurns: 2 });
  });

  it.each(["The tens are four now, so it's 24.", "4 tens and 12 ones, so 24.", "Because the tens are four, it's 24.", "I carried the one and got 24.", "Oh, so it should be 24."])("credits an answer that ends an explanation after a mistake: %s", async (line) => {
    const { live } = await lesson();
    live.say("What's your first idea?");
    live.replied();
    live.hear("I got 34");
    live.say("How did you handle that trade, between the tens and ones?");
    live.replied();
    expect(live.hear(line, true).notes.join(" ")).toMatch(/right whole answer/);
    live.say("Yes, that's it. 24.");
    live.close("maya_closed");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome).toMatchObject({ reason: "solved" });
    expect(live.session.assistance).not.toContain("answer_given");
    expect(live.trace().turns.filter((t) => t.kind === "child").map((t) => t.text)).toEqual(["I got 34", line]);
    expect(live.trace().live?.events.map((e) => e.kind)).toContain("right");
  });

  it.each(["The tens are four now, so it's 34.", "My brother says the tens are four, so it's 24.", "The tens are four now, so it's not 24.", "The tens are four now, so is it 24?"])("does not credit: %s", async (line) => {
    const { live } = await lesson();
    live.say("What's your first idea?");
    live.replied();
    live.hear("I got 34");
    live.say("How did you handle that trade, between the tens and ones?");
    live.replied();
    live.hear(line, true);
    expect(live.session.solved === "child" && !live.session.assistance.includes("hint")).toBe(false);
  });

  it("gives the math check the talk before the sentence, and no verdict of its own", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Hi Robin!");
    live.say("What's your first idea?");
    live.replied();
    live.hear("I got fifty-six");
    live.say("Thanks.");
    const { review, spot } = live.say("Yes, 56 is right.");
    expect(review).toEqual({
      question: SAMPLE_PACKAGES["add-27-39"].text, answer: expect.anything(), steps: expect.anything(), easier: expect.objectContaining({ question: SAMPLE_PACKAGES["add-27-39"].easierExample!.text }),
      talk: [expect.stringMatching(/^Maya: Hi .*What's your first idea\?$/), "Child: I got fifty-six"], before: ["Thanks."], sentence: "Yes, 56 is right.",
    });
    expect(JSON.stringify(review)).not.toMatch(/Robin|wrong|verdict/);
    expect(spot).toEqual({ turn: 3, line: 1 });
  });

  it("never sends the child's saved name in a recap, or lines Maya did not say", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Hi, what is your first idea?");
    live.hear("Let me think");
    live.say("Sure, go ahead.");
    live.replied();
    live.hear("I'm Robin and I got 56");
    expect(live.recap()).not.toMatch(/Robin|Take your time/);
    expect(live.recap()).toMatch(/You: Sure, go ahead\./);
    expect(live.session.turns.map((t) => t.text).join(" ")).not.toMatch(/Take your time/);
  });

  it.each(["Fifty six.", "56.", "56?", "How did you get to 56?", "Sure!", "Go ahead.", "No problem.", "That works.", "7 plus 9 makes 56?", "Correct,"])("checks %s, since it can agree with a wrong number", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("How would you start?");
    live.replied();
    live.hear("Is it 56 or 66?");
    expect(live.say(line).review?.talk.at(-1)).toBe("Child: Is it 56 or 66?");
  });

  it.each([["I got sixty", "-six."], ["I got sixty.", "six"], ["It's sixty", "- six"]])("reads a number the speech-to-text cut in two as one: %s %s", async (first, second) => {
    const { live } = await lesson("add-27-39");
    live.hear(first);
    live.hear(second);
    expect(live.session.solved).toBe("child");
    expect(live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : []))).toEqual([first, second]);
  });

  it.each(["Oh, I forgot the ten. It's sixty -six.", "It's sixty - six", "Sixty- six"])("knows a number the voice service wrote with a stray space: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("What's next?");
    live.replied();
    expect(live.hear(line).notes.join(" ")).toMatch(/right whole answer/);
    expect(live.session.solved).toBe("child");
  });

  it("reads a line that arrives in three pieces as one", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six");
    live.say("How did you get 56?");
    for (const part of ["Seven plus nine is sixteen. So I", "wrote the", "six"]) live.hear(part);
    expect(live.say("Nice.").review?.talk.at(-1)).toBe("Child: six");
    expect(live.report.events.map((e) => e.kind)).not.toContain("right");
  });

  it("never gives the answer away in a correction about the child's number", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six");
    const wrong = (sentence: string) => live.reviewed(live.say(sentence).spot, { verdict: "false", reason: "The sum is 66." })?.ask;
    expect(wrong("Nice work, that's right!")).toMatch(/without telling them the answer/);
    expect(wrong("7 plus 9 is 15.")).toMatch(/with the right number/);
  });

  it("does not join two separate numbers", async () => {
    const { live, wait } = await lesson("add-27-39");
    live.hear("I got sixty");
    wait(8000);
    live.hear("six ones");
    expect(live.session.solved).toBeNull();
  });

  it.each(["Six.", "-six."])("does not join an answer to Maya's question with the line before it: %s", async (second) => {
    const { live } = await lesson("add-27-39");
    live.hear("I got sixty.");
    live.say("What digit goes in the ones place?");
    live.replied();
    live.hear(second);
    expect(live.session.solved).toBeNull();
  });

  it.each(["Your answer checks out, how did you get 56?", "Correct,", "Good thinking, how did you get 56?"])("checks a verdict however it is put: %s", async (sentence) => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six.");
    expect(live.say(sentence).review).not.toBeNull();
  });

  it("notes any sentence nobody could check", async () => {
    const { live } = await lesson("add-27-39");
    live.reviewed(live.say("You carried it properly.").spot, { verdict: "unsure", reason: "cannot tell" });
    expect(live.report.events.map((e) => e.kind)).toContain("unread_math");
  });

  it("checks every sentence that says something about the math", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six.");
    for (const claim of ["Your answer checks out.", "Can you write 56 in the tens column?", "What if you put 56 there?", "You carried it properly.", "That works.", "How did you know that 56 fits?"]) expect(live.say(claim).review, claim).not.toBeNull();
    for (const plain of ["Take your time.", "Hi there!", "What have you tried so far?", "Bye for now!"]) expect(live.say(plain).review, plain).toBeNull();
  });

  it("does not check or trust a sentence the child heard only part of", async () => {
    const { live } = await lesson("add-27-39");
    expect(live.say("Seven plus nine is … the six down.").review).toBeNull();
    expect(live.report.events.map((e) => e.kind)).toEqual(["unread_math"]);
  });

  it("keeps the child's name out of a correction", async () => {
    const { live } = await lesson("add-27-39");
    const fix = live.reviewed(live.say("Robin, 7 plus 9 is 15.").spot, { verdict: "false", reason: "Robin was told 15, but 7 + 9 is 16." })!.ask;
    expect(fix).toContain("7 + 9 is 16");
    expect(fix).not.toMatch(/Robin/);
  });

  it.each([
    ["a hint before the child's first word", ["Hi! Start with the ones."], "It's 66", false],
    ["a made-up sum before the child's first word", ["Hi! What does 7 and 9 make?"], "It's 66", false],
    ["the question read out", ["Let's add 27 and 39. What's your first idea?"], "It's 66", true],
    ["the question and some warmth", ["Hey there! I'm Maya, an AI tutor. We've got 27 plus 39 today. How would you start?"], "It's 66", true],
    ["a way to do it", ["Try doubles."], "It's 66", false],
    ["a way to do it, kindly", ["Hi there! So, maybe make it 30 plus 36."], "It's 66", false],
    ["a way to do it as a question", ["Hi! Could you use a number line?"], "It's 66", false],
    ["only a greeting", ["Hi, I'm Maya.", "What's your first idea for 27 plus 39?"], "It's 66", true],
  ])("credits the child fairly after %s", async (_name, lines, answer, alone) => {
    const { live } = await lesson("add-27-39");
    for (const line of lines) live.say(line);
    live.hear(answer);
    live.close("maya_closed");
    const { outcome } = await live.finish();
    expect(outcome?.assistance === "independent").toBe(alone);
  });

  it("does not count a greeting back as help", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("Hello");
    live.say("Hi there!");
    live.say("What's your first idea?");
    live.hear("It's 66");
    live.close("maya_closed");
    expect((await live.finish()).outcome).toMatchObject({ reason: "solved", assistance: "independent" });
  });

  it("counts any answer to a child's try as help", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got 56");
    live.say("How did you get that?");
    live.hear("Oh, it's 66");
    live.close("maya_closed");
    expect((await live.finish()).outcome?.assistance).toBe("hint");
  });

  it("flags a child who may not be safe before the lesson starts", async () => {
    const options = { callId: ID, package: SAMPLE_PACKAGES["add-27-39"], model, clock: () => Date.UTC(2026, 11, 22, 16), runner: "text" as const, tutor: true };
    const live = liveSession({ ...options, resume: await createTextSession(options).saved() });
    live.guard("concern");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome).toMatchObject({ reason: "safety", safetyFlag: true });
  });

  it("counts an answer Maya gave before the child's first word", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Hi! 27 plus 39 is 66.");
    live.hear("66");
    live.close("maya_closed");
    expect((await live.finish()).outcome?.assistance).not.toBe("independent");
  });

  it.each([
    ["What do you get when you add 27 and 39?", true],
    ["If you put 27 and 39 together, how much do you get?", true],
    ["Can you find the total of 27 and 39?", true],
    ["What do you get when you add 7 and 9?", false],
    ["What do you get when you add 27 and 39 by making tens?", false],
    ["What if you round 27 and 39?", false],
  ])("counts %s as asking the question again: %s", async (line, alone) => {
    const { live } = await lesson("add-27-39");
    live.say("Hi, I'm Maya.");
    live.hear("Hi");
    live.say(line);
    live.hear("66");
    live.close("maya_closed");
    expect((await live.finish()).outcome?.assistance === "independent").toBe(alone);
  });

  it.each([
    ["Could you move one from 27 to 39?", false],
    ["Why don't you move one from 27 to 39?", false],
    ["What do you get if you move one from 27 to 39?", false],
    ["What do you get if you make 39 one bigger?", false],
    ["Could you tell me what comes after 39?", false],
    ["What do you get with 7 and 9?", false],
    ["What do you get for 39 and 27 and 1?", false],
    ["Could you add one more to get a new easy number?", false],
    ["Let's make an easy number first.", false],
    ["Think about the next number.", false],
    ["Find a number to put with it.", false],
    ["You could make 27 and 39 easy.", false],
    ["Look at the ones first.", false],
    ["Look at the first number.", false],
    ["Look at 27 plus 39.", true],
    ["Look at twenty-seven plus thirty-nine.", true],
    ["We've got twenty seven plus thirty nine. What do you think is the first step?", true],
    ["What number did you get?", true],
    ["Which number would you start with?", true],
    ["What's your next step?", true],
    ["Can you tell me more?", true],
    ["Go on, what's your first step?", true],
    ["We're looking at 27 plus 39.", true],
    ["What do you notice about 27 plus 39?", true],
    ["Wanna try 27 + 39?", true],
    ["Take your time, no rush.", true],
    ["Can you make 27 into 30?", false],
    ["What's your first idea?", true],
    ["What's the first thing you'd try?", true],
    ["Wanna try 27 plus 39?", true],
    ["What have you tried so far?", true],
    ["How would you start?", true],
  ])("credits the child alone after %s: %s", async (line, alone) => {
    const { live } = await lesson("add-27-39");
    live.say("Hi, I'm Maya.");
    live.hear("Hi");
    live.say(line);
    live.hear("66");
    live.close("maya_closed");
    expect((await live.finish()).outcome?.assistance === "independent").toBe(alone);
  });

  it.each(["I got sixty six.", "66", "I think it's 66", "Maybe 66", "Sixty-six, I think", "The answer's 66", "I think it's 66 because I carried the ten"])("knows that %s is the child's right answer", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?");
    expect(live.hear(line).notes.join(" ")).toMatch(/right whole answer/);
    expect(live.session.solved).toBe("child");
  });

  it.each(["I don't think it's 66", "I think it's 66 or 76", "I think 66 is wrong", "My friend thinks it's 66", "I think it's 66. No wait, 76", "I think it's 56"])("does not take %s for the right answer", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear(line);
    expect(live.session.solved).toBeNull();
  });

  it.each([["What is 30 plus 39?", "69"], ["What is 7 plus 9?", "It's 16"], ["Now try 20 plus 5.", "25"]])("does not judge an answer to \"%s\" against the workbook question", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/not a value|(?<!not another sum: \d+ is )not right/i);
    expect(live.report.events.map((e) => e.kind)).not.toContain("wrong_answer");
    expect(live.say("Yes, that's right.").review?.talk).toEqual([`Maya: ${asked}`, `Child: ${said}`]);
  });

  it("says a wrong whole answer is wrong when that is what Maya asked for", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea for 27 plus 39?");
    live.replied();
    live.hear("I got 56");
    expect(live.report.events.map((e) => e.kind)).toContain("wrong_answer");
  });

  it.each(["Yes!", "Right!", "Good!", "Yep, 16.", "Go on.", "Nice work."])("does not judge an answer to another sum against the workbook question when Maya said %s first", async (between) => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea for 27 plus 39?");
    live.replied();
    live.hear("I would round it");
    live.say("What's 30 plus 39?");
    live.replied();
    live.hear("Um, 7 and 9 is 16");
    live.say(between);
    live.replied();
    expect(live.hear("69").notes.join(" ")).not.toMatch(/not a value|(?<!not another sum: \d+ is )not right/i);
    expect(live.report.events.map((e) => e.kind)).not.toContain("wrong_answer");
  });

  it.each([["What do you add to 27 to make 39?", "12"], ["What do you get if you take 27 from 39?", "12"], ["What is the difference between 27 and 39?", "12"]])("does not call the right answer to \"%s\" wrong", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/not a value|(?<!not another sum: \d+ is )not right/i);
    expect(live.report.events.map((e) => e.kind)).not.toContain("wrong_answer");
  });

  it.each([["Start at 18 and go back 5.", "13"], ["What is 18 - 5?", "13"], ["What is 18 times 5?", "90"]])("does not take \"%s\" for the question at the end", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/not right|is 23/);
    expect(live.report.events.map((e) => e.kind)).not.toContain("fresh_offered");
  });

  it.each(["Well done…", "Sure…", "Go ahead…", "That's the answer…"])("notes %s, which was cut off before anyone could check it", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say(line);
    expect(live.report.events.map((e) => e.kind)).toEqual(["unread_math"]);
  });

  describe("which spoken sentence takes a mistake back", () => {
    const twoWrong = async () => {
      const made = await lesson("add-27-39");
      const { live } = made;
      const wrong = (text: string, reason: string) => { const { spot } = live.say(text); live.reviewed(spot, { verdict: "false", reason }); return `${spot.turn}.${spot.line}`; };
      return { ...made, ids: [wrong("Seven plus nine is fifteen.", "7 + 9 is 16."), wrong("Seven plus eight plus one is seventeen.", "7 + 8 + 1 is 16.")] };
    };

    it("shows the checker each open mistake, and clears only the one it names", async () => {
      const { live, ids } = await twoWrong();
      const said = live.say("Actually, seven plus nine is sixteen.");
      expect(said.review?.owed).toEqual([{ id: ids[0], said: "Seven plus nine is fifteen.", truth: "7 + 9 is 16." }, { id: ids[1], said: "Seven plus eight plus one is seventeen.", truth: "7 + 8 + 1 is 16." }]);
      live.reviewed(said.spot, { verdict: "true", reason: "all true", corrects: [ids[0]] });
      expect(live.uncorrected().map((x) => x.reason)).toEqual(["7 + 8 + 1 is 16."]);
      checked(await live.finish({ reason: "child_stopped" }));
    });

    it.each(["Actually, sixteen is even.", "Seventeen minus one is sixteen.", "Actually, 27 is odd."])("keeps both open after %s", async (line) => {
      const { live } = await twoWrong();
      live.reviewed(live.say(line).spot, { verdict: "true", reason: "all true" });
      expect(live.uncorrected()).toHaveLength(2);
    });

    it("remembers in a new worker what was put right", async () => {
      const { live, options, ids } = await twoWrong();
      live.reviewed(live.say("Actually, seven plus nine is sixteen.").spot, { verdict: "true", reason: "all true", corrects: [ids[0]] });
      const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
      expect(back.uncorrected().map((x) => x.reason)).toEqual(["7 + 8 + 1 is 16."]);
    });
  });

  it.each(["Try adding from the right.", "Start by adding on the right.", "You have one more to add.", "We have one to add.", "You've got one more to add."])("counts %s as help", async (hint) => {
    const { live } = await lesson("add-27-39");
    live.say(hint);
    live.hear("66");
    live.close("maya_closed");
    expect((await live.finish()).outcome?.assistance).toBe("hint");
  });

  const offered = async () => {
    const made = await lesson("add-27-39");
    made.live.hear("66");
    made.live.say("Yes, 66.");
    made.live.say("Want to try 18 plus 5?");
    made.live.replied();
    return { ...made, fresh: () => made.live.report.events.map((e) => e.kind).filter((k) => /^fresh_(?:right|wrong)$/.test(k)) };
  };

  it.each([
    ["23", ["fresh_right"]], ["It's twenty-three.", ["fresh_right"]], ["I got 23 because I moved 2 to make 20.", ["fresh_right"]], ["18 plus 5 is 23.", ["fresh_right"]], ["I think it's 23", ["fresh_right"]],
    ["22", ["fresh_wrong"]], ["The answer is 13", ["fresh_wrong"]], ["I got 13", []],
    ["I got 24, not 23.", []], ["I got 22. I don't think it's 23.", []], ["22 or 23.", []], ["I got 23, not 24.", []], ["18 plus 2 is 20.", []], ["8 plus 5 is 13", []],
    ["18 minus 5 is 23", []], ["My mom says 18 plus 5 is 23", []], ["23 because my mom told me", []], ["It is 23 because I guessed. I mean 22", []], ["23 or 22? I'm off by one", []], ["My friend said 23", []], ["I got 23 because I used the answer key", []], ["23 because I used Google", []], ["23 because I used Siri", []], ["Is it 23?", []],
  ])("reads the fresh answer %s as %j", async (said, kinds) => {
    const { live, fresh } = await offered();
    const { notes } = live.hear(said);
    expect(fresh()).toEqual(kinds);
    if (!kinds.length) expect(notes).toEqual([expect.stringMatching(/is 23\. Check what they said|asking if it is 23|not clear which number/)]);
  });

  it("does not credit a fresh answer that came after one that was not clear", async () => {
    const { live, fresh } = await offered();
    live.hear("22 or 23.");
    live.say("Which one?");
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it.each(["23 or 22? I'm off by one", "18 minus 5 is 23", "My mom says 18 plus 5 is 23", "My mom told me", "I used the calculator", "Twenty-three and a half"])("does not credit a plain 23 after %s", async (first) => {
    const { live, fresh } = await offered();
    live.hear(first);
    live.say("Go on.");
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it("does not call the fresh answer independent when that sum was worked on earlier", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Try an easier one. 18 plus 5 is 23.");
    live.replied();
    live.hear("Oh. It's 66");
    live.say("Yes, 66.");
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(live.report.events.map((e) => e.kind)).toContain("fresh_offered");
    expect(live.report.events.map((e) => e.kind)).not.toContain("fresh_right");
  });

  it.each([["You need 2 to make 20."], ["Try making a ten.", "Okay"], ["You can get to 20 by adding 2.", "Okay"], ["Start at 18.", "Okay", "Add 5 to it and you get 23.", "Oh"]])("does not call the fresh answer independent after %s %s %s", async (...lines) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    lines.forEach((line, i) => { if (i % 2) { live.replied(); live.hear(line!); } else live.say(line!); });
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(live.report.events.map((e) => e.kind)).toContain("fresh_offered");
    expect(live.report.events.map((e) => e.kind)).not.toContain("fresh_right");
  });

  it("does not call the fresh answer independent when the hint came just before the offer", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    live.say("Try making a ten.");
    live.say("What is 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(live.report.events.map((e) => e.kind)).not.toContain("fresh_right");
  });

  it("lets a true step come before the fresh answer", async () => {
    const { live, fresh } = await offered();
    live.hear("18 plus 2 is 20.");
    live.say("Take your time.");
    live.hear("23");
    expect(fresh()).toEqual(["fresh_right"]);
    expect(live.hear("8 plus 5 is 13").notes).toEqual([]);
  });

  it.each(["Move 2 from the 5 to the 18.", "8 plus 5 is 13.", "Try making a ten.", "What comes after 22?", "Why don't you fill the ten first?"])("does not call the fresh answer independent after %s", async (hint) => {
    const { live, fresh } = await offered();
    live.say(hint);
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it.each([
    ["18 plus 5?"], ["Want one more, eighteen plus five?"], ["Want a quick one to try, 18 plus 5?"], ["Want to try eighteen plus five on your own?"], ["Want to try one more on your own, 18 plus 5?"], ["How about 18 + 5?"],
  ])("sees no hint in the offer %s", async (offer) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Exactly, you carried that 1 ten over and got 66.");
    live.say(offer);
    live.replied();
    live.hear("23");
    expect(live.report.events.map((e) => e.kind)).toContain("fresh_right");
  });

  it("does not call the fresh answer independent when the hint came with the offer", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    live.say("Want to try 18 plus 5?");
    live.say("You can make a ten first.");
    live.replied();
    live.hear("23");
    expect(live.report.events.map((e) => e.kind)).not.toContain("fresh_right");
  });

  it.each([[false, ["fresh_right"]], [true, []]])("remembers the fresh question in a new worker, hinted %s", async (hinted, kinds) => {
    const { live, options } = await offered();
    if (hinted) live.say("Make a ten first.");
    const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    expect(back.hear("23").notes.join(" ")).toMatch(hinted ? /The answer to .* is 23\. Check what they said/ : /23 is right for/);
    expect(back.report.events.map((e) => e.kind).filter((k) => k === "fresh_right")).toEqual(kinds);
  });

  it("puts late words before the praise they came before, and checks it again", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?");
    live.replied();
    live.hear("I got 56", true, { from: 0, steps: [{ text: "I got 56", to: 600 }] });
    live.say("Thanks.", 1500);
    const { spot, review } = live.say("That's right!", 4000);
    expect(review?.talk.at(-1)).toBe("Child: I got 56");
    live.reviewed(spot, { verdict: "false", reason: "27 plus 39 is 66." });
    expect(live.uncorrected()).toHaveLength(1);
    live.replied();
    live.hear("No, 66.", true, { from: 2800, steps: [{ text: "No, 66.", to: 3400 }] });
    const again = live.changed();
    expect(again).toEqual([{ spot, review: expect.objectContaining({ talk: ["Maya: What's your first idea?", "Child: I got 56", "Maya: Thanks.", "Child: No, 66."], before: [], sentence: "That's right!" }) }]);
    expect(live.uncorrected()).toEqual([]);
    expect(live.report.events.map((e) => e.kind)).not.toContain("wrong_math");
    live.reviewed(spot, { verdict: "true", reason: "all true" });
    checked(await live.finish({ reason: "child_stopped" }));
  });

  it.each([
    [["Is it twenty", "Is it twenty four"], 200, "What makes you think 24?", false],
    [["I got sixty", "I got sixty six"], 400, "Yes, that's right!", false],
    [["I got sixty", "I got sixty six."], 800, "Tell me what you did to get sixty six.", false],
    [["I got 5", "I got 56"], 200, "Not quite.", false],
    [["I got sixty", "I got sixty six"], 1400, "Yes, that's right!", true],
    [["I got 56", "I got 56, no, 66"], 400, "Yes, that's right!", true],
  ])("reads a number said in one breath as one number: %j, %i ms apart", async (steps, apart, sentence, doubted) => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?", 0);
    live.replied();
    live.hear(steps[1], true, { from: 3000, steps: [{ text: steps[0], to: 3600, from: 3000 }, { text: steps[1], to: 3600 + apart, from: 3600 }] });
    const { review } = live.say(sentence, Math.max(4000, 3700 + apart));
    expect(review?.talk.at(-1)).toBe(`Child: ${steps[1]}`);
    expect(!!review?.other).toBe(doubted);
  });

  it.each(["66, 66.", "I got sixty six sixty six", "It's 66, 66!", "66! Yes, 66!", "66, bye!", "It's 66. Bye Maya!", "66, thank you.", "66, thanks, bye!", "No, sixty six. Bye Maya!", "I got fifty six No, sixty six"])("reads the right answer in: %s", async (line) => {
    for (const before of [null, "I got 56.", "I got 66."]) {
      const { live } = await lesson("add-27-39");
      live.say("What is 27 plus 39?");
      live.replied();
      if (before) { live.hear(before); live.say("Okay."); live.replied(); }
      live.hear(line);
      expect(live.session.solved).toBe("child");
    }
  });

  it.each(["56, 56.", "56, bye!", "It's 56. Bye Maya!", "fifty six, thanks", "I got 50, 50."])("takes back the right answer after: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?");
    live.replied();
    live.hear("I got 66.");
    live.say("Okay.");
    live.replied();
    live.hear(line);
    expect(live.session.solved).toBeNull();
  });

  it.each([["I got sixty", "six.", 3320, 20_000, "child"], ["I got sixty", "six.", 11_600, 500, null]])("joins two halves of a number by when they were said, not by when they came: %s + %s at %i", async (first, second, from, wait, solved) => {
    const { live, wait: pass } = await lesson("add-27-39");
    live.say("What is 27 plus 39?", 0);
    live.replied();
    live.hear(first, true, { from: 3000, steps: [{ text: first, to: 3300, from: 3000 }] });
    pass(wait);
    live.hear(second, false, { from, steps: [{ text: second, to: from + 280, from }] });
    expect(live.session.solved).toBe(solved);
  });

  it("keeps the verdicts of two sentences with the same words apart", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("7 plus 9 is 16");
    const first = live.say("That's right!").spot;
    live.replied();
    live.hear("So it's 56");
    const second = live.say("That's right!").spot;
    live.reviewed(second, { verdict: "false", reason: "27 plus 39 is 66." });
    live.reviewed(first, { verdict: "true", reason: "all true" });
    expect(live.uncorrected().map((x) => x.spot)).toEqual([second]);
    expect(live.recap("x")).toMatch(/You: That's right!\nChild: So it's 56/);
    checked(await live.finish({ reason: "child_stopped" }));
  });

  it("notes a sentence with math that arrives after the lesson closed", async () => {
    const { live } = await lesson("add-27-39");
    live.close("child_stopped");
    expect(live.say("7 plus 9 is 15.").review).toBeNull();
    live.say("Bye!");
    expect(live.report.events.filter((e) => e.kind === "unread_math").map((e) => e.text)).toEqual(["7 plus 9 is 15."]);
  });

  it("puts held words back in the order they were said", async () => {
    const { live, options } = await lesson("add-27-39");
    live.say("What's your first idea?");
    live.replied();
    live.owes([{ text: "I got 56", at: 0, said: { from: 1000, steps: [{ text: "I got 56", to: 1600 }] } }], [{ text: "Hmm.", from: 50 }, { text: "That's right!", from: 2100 }]);
    const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    expect(back.recover()).toEqual([{ text: "I got 56", at: 0 }]);
    expect(back.report.checking?.at(-1)?.review).toMatchObject({ talk: ["Maya: What's your first idea?", "Maya: Hmm.", "Child: I got 56"], sentence: "That's right!" });
  });

  it("does not count patience as help", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Hi, what is your first idea for 27 plus 39?");
    live.hear("Let me think");
    live.say("Take your time.");
    live.hear("It's 66");
    live.close("maya_closed");
    expect((await live.finish()).outcome).toMatchObject({ reason: "solved", assistance: "independent" });
  });

  it("keeps a readable record when a child says something worrying before Maya speaks", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.guard("concern");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome?.safetyFlag).toBe(true);
  });

  it("counts one try alone for each new question, and repeats by sentence", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    live.say("Want to try 18 plus 5?");
    live.hear("22");
    live.say("How did you get that one?");
    live.say("How did you get that one?");
    live.hear("23");
    live.close("maya_closed");
    const s = liveSummary([await live.finish()]);
    expect(s.counts).toMatchObject({ fresh_offered: 1, fresh_wrong: 1, fresh_right: 0, repeat: 1 });
    expect(s.sentences).toBe(4);
  });

  it("tells the voice only what the code is sure of", async () => {
    const { live } = await lesson();
    expect(live.hear("Why is it 12?").notes.join(" ")).not.toMatch(/Code |confirm it warmly|childAnswer/);
    expect(live.hear("I got 34").notes.join(" ")).toMatch(/34/);
  });

  it("draws a step as Maya says it and counts the help", async () => {
    const { live } = await lesson();
    live.hear("I don't get it");
    const said = [...live.say("We trade 1 ten for 10 ones.").board, ...live.say("Now we have 12 ones.").board];
    live.replied();
    expect(said.length).toBeGreaterThan(0);
    live.hear("24");
    live.close("maya_closed");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome?.assistance).not.toBe("independent");
  });

  it("asks for a new approach when the child stays stuck", async () => {
    const { live } = await lesson();
    live.hear("I don't get it");
    live.say("Try the ones first.");
    expect(live.hear("I still don't understand").notes.join(" ")).toMatch(/different/);
  });

  it("offers the fresh question without taking back the solved one", async () => {
    const { live } = await lesson();
    const easy = SAMPLE_PACKAGES["subtract-52-28"].easierExample!;
    live.hear("It's 24");
    live.say(`Want to try one alone, ${easy.text}`);
    live.hear(`It's ${(easy.answer as { value: number }).value}`);
    live.say("You did that on your own. Bye for now.");
    live.close("maya_closed");
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome?.reason).toBe("solved");
    expect(trace.live?.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["fresh_offered", "fresh_right"]));
  });

  it("stops the math with the fixed words when a child may not be safe", async () => {
    const { live } = await lesson();
    live.say("What do you notice?");
    live.hear("someone hurts me at home");
    const out = live.guard("concern");
    expect(out.say).toEqual([SAFETY_GUIDANCE.concern]);
    expect(live.ended).toBe(true);
    const trace = await live.finish();
    checked(trace);
    expect(trace.outcome).toMatchObject({ reason: "safety", safetyFlag: true });
  });

  it("asks Maya to correct a wrong number and keeps the count", async () => {
    const { live } = await lesson();
    const said = live.say("12 minus 8 is 5.");
    expect(said.review?.sentence).toBe("12 minus 8 is 5.");
    expect(live.reviewed(said.spot, { verdict: "false", reason: "12 minus 8 is 4" })?.ask).toMatch(/Correct it out loud/);
    expect(live.reviewed(said.spot, { verdict: "true", reason: "all true" })).toBeNull();
    const trace = await live.finish({ reason: "child_stopped" });
    checked(trace);
    expect(liveSummary([trace]).counts.wrong_math).toBe(1);
  });

  it("keeps the lesson and its report after a crash, with no child name", async () => {
    const { live, options } = await lesson();
    live.say("What would you try first?");
    live.hear("Robin thinks 36");
    live.log("reply", { ms: 900, text: "Robin" });
    const saved = JSON.parse(JSON.stringify(await live.saved()));
    const trace = await createTextSession({ ...options, resume: saved }).finish({ detail: "the voice worker stopped" });
    checked(trace);
    expect(trace.live?.events.some((e) => e.kind === "reply" && e.ms === 900)).toBe(true);
    expect(JSON.stringify(trace)).not.toContain("Robin");
    const back = liveSession({ ...options, resume: saved });
    back.hear("24");
    expect(back.session.solved).toBe("child");
  });

  it("knows when the child wants to go", async () => {
    const { live } = await lesson();
    expect(live.hear("I want to stop").leaving).toBe(true);
    expect(live.hear("stop").leaving).toBe(false);
    live.close("child_stopped");
    checked(await live.finish());
  });

  it.each(Object.keys(SAMPLE_PACKAGES) as (keyof typeof SAMPLE_PACKAGES)[])("writes complete instructions for %s", async (id) => {
    const s = createTextSession({ callId: ID, package: SAMPLE_PACKAGES[id], model, clock: () => 1, tutor: true }).session;
    if (!liveReady(s)) return;
    const text = liveInstructions(s);
    expect(text).not.toMatch(/undefined|\[object|NaN/);
    expect(text).toContain(s.package!.text);
  });

  const kindsOf = (live: Awaited<ReturnType<typeof lesson>>["live"]) => live.report.events.map((e) => e.kind);

  it.each([["What do 27 and 39 make if we add on one more?", "67"], ["What's 27 plus 39 minus 2?", "64"], ["What do you get if you multiply 27 and 39?", "1053"], ["How many more to get to 30?", "3"]])("does not judge the answer to another question: %s", async (question, answer) => {
    const { live } = await lesson("add-27-39");
    live.say("We've got 27 plus 39.");
    live.replied();
    live.hear("Hmm");
    live.say(question);
    live.replied();
    const { notes } = live.hear(answer);
    expect(kindsOf(live)).not.toContain("wrong_answer");
    expect(notes.filter((x) => !x.includes("If you had asked for this question's own numbers")).join(" ")).not.toMatch(/not the answer|is wrong|not right/i);
  });

  it.each(["What do you get if you multiply 18 and 5?", "What is 18 plus 5 minus 2?", "What do 18 and 5 make with one more?"])("does not take another sum for the fresh one: %s", async (question) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    live.say(question);
    live.replied();
    expect(live.hear("23").notes.join(" ")).not.toMatch(/23 is right/);
    expect(kindsOf(live)).not.toContain("fresh_offered");
  });

  it.each(["What's 8 plus 5?", "How many more to get to 20?"])("does not say the fresh answer is right after %s", async (question) => {
    const { live, fresh } = await offered();
    live.hear("Hmm");
    live.say(question);
    live.replied();
    expect(live.hear("23").notes.join(" ")).toMatch(/Check what they said, and what you asked/);
    expect(fresh()).toEqual([]);
  });

  it.each(["Let's add on one at a time.", "Try adding on one.", "Add on one more.", "Start with 27 and 39 and add on one at a time."])("counts a counting hint as help: %s", async (hint) => {
    const { live } = await lesson("add-27-39");
    live.say(hint);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual(["hint"]);
  });

  it.each([["You used a ten so try getting to twenty first.", false], ["You added two to eighteen to make twenty.", false], ["You used a ten and can do the same by moving two from five.", false], ["Let's add on one at a time.", false], ["You caught the carried ten and fixed it.", true], ["Nice work.", true], ["You carried the ten.", true]])("weighs the words before the fresh offer: %s", async (line, alone) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say(line as string);
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(kindsOf(live).includes("fresh_right")).toBe(alone);
  });

  it.each(["Dad told me 66", "My mom says it's 66", "I used a calculator", "I copied it from the back", "Mummy gave me the answer", "My aunt helped me"])("does not credit the workbook answer after %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?");
    live.replied();
    live.hear(line);
    live.say("Go on.");
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toContain("hint");
  });

  it.each(["Mummy gave me the answer", "My aunt helped me", "I used the answers in the back", "You showed me how to do it", "I used the app", "My gran did it for me"])("does not credit the fresh answer after %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear(line);
    live.say("Go on.");
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it.each(["or 22", "and a half", "Mom told me", "No, 22"])("takes the credit back when the child goes on with: %s", async (more) => {
    const { live, fresh } = await offered();
    live.hear("23");
    expect(fresh()).toEqual(["fresh_right"]);
    expect(live.hear(more).notes.join(" ")).toMatch(/Check what they said/);
    expect(fresh()).toEqual([]);
  });

  it.each(["Bye!", "Yay!", "18 plus 2 is 20.", "Thank you!"])("keeps the credit when the child goes on with: %s", async (more) => {
    const { live, fresh } = await offered();
    live.hear("23");
    live.hear(more);
    expect(fresh()).toEqual(["fresh_right"]);
  });

  it("keeps a spoken take-away as it was said", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("Sixty - six is fifty-four");
    expect(asSaid(live.say("Yes.").review!.talk.at(-1)!)).toBe("Child: Sixty - six is fifty-four");
  });

  it.each(["That works…", "Spot on…", "Absolutely…", "You bet…", "You're spot on…"])("records a cut-off judgement that was not checked: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("56");
    live.say(line);
    expect(kindsOf(live)).toContain("unread_math");
  });

  it.each([
    ["In 27 plus 39, what do the ones make?", "16"], ["What is the ones digit of 27 plus 39?", "6"], ["How many tens do we carry in 27 plus 39?", "1"], ["What's 27 plus 39 without the carry?", "56"], ["What's 27 plus 39 and another one?", "67"],
    ["What if you halve 27 plus 39?", "33"], ["What if we triple 27 plus 39?", "198"], ["What's the average of 27 and 39?", "33"], ["Split 27 plus 39 equally between us.", "33"], ["What do the tens make in 27 plus 39?", "50"], ["Is 27 plus 39 more than 70?", "No, 66 is less"],
  ])("does not call the right answer to a part of the question wrong: %s", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.filter((x) => !x.includes("If you had asked for this question's own numbers")).join(" ")).not.toMatch(/not a value|not the answer|is wrong|not right/i);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each([["What's 18 plus 5 and another one?"], ["What is 18 plus 5?", "And if you go up another one?"], ["What is the ones digit of 18 plus 5?"]])("does not take 23 for the answer to: %s %s", async (...asked) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66.");
    for (const line of asked) live.say(line!);
    live.replied();
    expect(live.hear("23").notes.join(" ")).not.toMatch(/23 is right/);
    expect(kindsOf(live)).not.toContain("fresh_right");
  });

  it("keeps a take-away that came in two pieces, and one Maya says", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("Sixty");
    expect(live.hear("- six is fifty-four.").notes.join(" ")).not.toMatch(/66 is the right/);
    expect(live.session.solved).toBeNull();
    expect(asSaid(live.say("Try sixty - six.").review!.sentence)).toBe("Try sixty - six.");
  });

  it.each([["18 plus 4 is 22", "Go up another one."], ["18 plus 4 is 22", "You need another one."], ["18 plus 4 is 22", "What's the next one?"], ["18 plus 6 is 24", "Go back another one."]])("counts a counting hint for the fresh question: %s, %s", async (first, hint) => {
    const { live, fresh } = await offered();
    live.hear(first);
    live.say(hint);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it.each([["Eighteen and two make twenty.", "Five minus two is three."], ["Use a number line. Start at 18.", "Go up five."], ["Take the 18.", "Count on from there."]])("remembers teaching about the fresh question that was split up: %s %s", async (...lines) => {
    const { live } = await lesson("add-27-39");
    for (const line of lines) live.say(line);
    live.replied();
    live.hear("66");
    live.say("Yes, 66.");
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(kindsOf(live)).toContain("fresh_offered");
    expect(kindsOf(live)).not.toContain("fresh_right");
  });

  it.each([["Mom told me the answer to 27 plus 39", false], ["My dad helped me with the first one", false], ["My dad helped me with the first one", true], ["Mom told me", true]])("takes back solving alone when the child says %s, after the offer %s", async (line, offeredFirst) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    if (offeredFirst) live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toContain("hint");
  });

  it.each(["I got 23 because I added 18 and 5 and got 24", "23 because I added 18 and 5 and got 22", "I got 23 because I know 18 plus 5 is 22"])("does not credit an answer its own reason goes against: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear(line);
    expect(fresh()).toEqual([]);
  });

  it.each([["Or 22", 1400, []], ["and a half", 1400, []], ["No, 22", 1400, []], ["No, 22", 2600, []], ["I took half of it", 2600, ["fresh_right"]]])("takes the credit back for %s at %i ms, for words that only add to the number when the child had not heard the praise", async (more, from, kinds) => {
    const { live, fresh } = await offered();
    live.hear("23", true, { from: 0, steps: [{ text: "23", to: 400 }] });
    live.say("Great!", 800);
    live.replied();
    live.hear(more, true, { from, steps: [{ text: more, to: from + 500 }] });
    expect(fresh()).toEqual(kinds);
  });

  it.each(["I changed my answer to 56.", "56 is my final answer.", "My final answer is 56 for this one.", "I'm going with 56.", "Make that 56.", "I got 56 instead.", "The answer is 57 for the whole thing.", "My final answer is 56, I used to think it was 66.", "My answer is 56 instead of sixty six.", "It should be 56.", "I got 50 for my answer.", "I got 50 for my final answer.", "I added it up again and got 50.", "I did it again and got 50.", "I counted again and it's 50.", "I checked it over again and got 57."])("opens the question again when the child changes the answer: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session).toMatchObject({ solved: null, assistance: [] });
    live.hear("66");
    expect(live.session).toMatchObject({ solved: "child", assistance: [] });
  });

  it.each(["7 plus 9 is 16, so I carried the one.", "I changed 39 to 40 and took one off.", "I went with 40 because it's close to 39.", "The answer is 16 for the ones.", "I thought the answer is 56 but it's 66.", "I just knew it.", "No, I did it in my head.", "40 plus 26.", "It's like 40 and 26.", "My dad yelled at me to hurry up.", "My mom yelled out that dinner is ready.", "He yelled one more time.", "I whispered it to myself.", "I just yelled 66.", "She read 27 plus 39 to me.", "My mom read me 27 plus 39.", "My sister read 66 pages.", "I took 1 from 27 and gave it to 39.", "I took one from 27 and gave the 39 one more.", "Taking 1 from 27 and giving it to the 39.", "First I got 16 altogether, then I carried the one.", "I got 50 in total and then I added 16.", "I added 7 and 9 and that gave me 16.", "7 plus 9 gave me 16.", "Seven and nine gave me sixteen.", "I added the ones, which gave me 16.", "Adding them gave me 16.", "I added the ones again and got 16.", "I got 16 for the answer to the ones."])("keeps the question solved when the child only explains: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session).toMatchObject({ solved: "child", assistance: [] });
  });

  it.each(["And a half.", "Point five.", "Or maybe fifty-six?", "Or 16.", "Or is it 56?", "66 or 56.", "Or 56."])("does not keep an answer the child goes on from before Maya's reply: 66 … %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66", true, { from: 1000, steps: [{ text: "66", to: 1400 }] });
    live.hear(line, true, { from: 2300, steps: [{ text: line, to: 3000 }] });
    expect(live.session.solved).toBeNull();
  });

  it.each([["Seven plus nine is sixteen. Carry the one.", ["hint"]], ["The answer is 66.", ["hint"]], ["How did you get that?", []]])("counts what Maya said after the first right answer once the child opens the question again: %s", async (reply, assistance) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    for (const line of reply.split(/(?<=[.?]) /)) live.say(line);
    live.replied();
    live.hear("No, 56");
    expect(live.session.solved).toBeNull();
    live.hear("66");
    expect(live.session).toMatchObject({ solved: "child", assistance });
  });

  it.each(["I changed my answer to 22", "I'm going with 22", "No, 22.", "My final answer is 20, I carried the one.", "18 plus 5 is 22."])("takes back the credit for the fresh question when the child changes the answer, also after Maya's reply: %s", async (line) => {
    for (const reply of [null, "How did you get that?", "Yes, that's right!"]) {
      const { live, fresh } = await offered();
      live.hear("23");
      if (reply) live.say(reply);
      live.replied();
      live.hear(line);
      expect(fresh()).toEqual([]);
      expect(live.report.fresh?.right).toBe(false);
    }
  });

  it.each(["I took 2 from the 5 to make 20.", "8 plus 5 is 13.", "Because 18 and 2 is 20 and 3 more.", "20.", "I just counted up."])("keeps the credit for the fresh question when the child explains it: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear("23");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(fresh()).toEqual(["fresh_right"]);
  });

  it.each(["Actually, 27 plus 39 is 56", "I meant 56 for the first one", "For 27 plus 39 my final answer is 56.", "No, the first one is 56.", "The first one's 56.", "The first question should be 56.", "Wait, the other one equals 57.", "I got 57 for the first one.", "I want to change the first one to 56.", "Wait, is the first one 56?", "The first one isn't 66.", "The first one was wrong, it's 56.", "For the first one it's 50.", "The first one was 56", "The first one was actually 56.", "I got 56 for the first one, and this one is 23", "I got 56 for the first one and 23 for this one.", "27 plus 39 is 56 and 18 plus 5 is 23", "27 plus 39 is 56, 18 plus 5 is 23.", "This one is 23 but the first one is 56.", "This one is 23. I got 56 for the first one.", "23, and the first one is 56.", "It's 56 for the first one, 23 for the second one.", "For the first one I meant 23", "27 plus 39 is 23", "The first one was 56 because I forgot the ten.", "The first one was 56 I think.", "The first one was fifty-six because I forgot the ten.", "The first one was 56, I think.", "For the first one I got 56 I think.", "I got 56 for the first one and 23 for the second one.", "I got 23 for the first one and 56 for the second one.", "I got 23 for the second one and 56 for the first one."])("opens the workbook question again when the child goes back to it after the fresh one: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear(line);
    expect(live.session.solved).toBeNull();
    live.say("Not quite. What do 7 and 9 make?");
    live.replied();
    live.hear("66");
    expect(live.session.solved).toBe("child");
    expect(live.session.assistance).toContain("hint");
    expect(fresh()).toEqual([]);
  });

  it.each(["It's definitely 22.", "I got 22 this time.", "It's 22, not 23.", "It's 22 instead of 23.", "The whole thing is 20.", "The total is 20.", "It's 20 altogether.", "I got 22 instead of 23.", "I got 22 rather than 23.", "I got 20 for the whole thing.", "It all adds up to 20.", "I got 22 for the second one.", "The second one is 22.", "The first one is 66 but the second one is 22.", "I got 66 for the first one and 22 for the second one.", "I got 56 for the first one and 22 for this one.", "I got 20 for my answer.", "I added it again and got 20."])("takes back the credit for the fresh question for another answer in any words, before and after praise: %s", async (line) => {
    for (const praise of [false, true]) {
      const { live, fresh } = await offered();
      live.hear("23", true, { from: 0, steps: [{ text: "23", to: 400 }] });
      if (praise) { live.say("Great!", 800); live.replied(); }
      live.hear(line, true, { from: 2600, steps: [{ text: line, to: 3400 }] });
      expect(fresh()).toEqual([]);
    }
  });

  const pieces = [["I changed my first answer to 56."], ["For the first one", "I meant 56"], ["27 plus 39", "is 56."], ["For the first one", "um", "I meant 56"], ["23", "For the first one", "I meant 56"], ["23", "27 plus 39", "is 56."], ["The first one", "is 56."], ["23", "No, the first one", "is 56"], ["I meant 56", "for the first one"], ["27 plus", "39 is 56"]];
  const inPieces = (live: LiveSession, said: string[], first = 0) => said.forEach((text, i) => live.hear(text, true, { from: 1000 + (first + i) * 1400, steps: [{ text, to: 1800 + (first + i) * 1400 }] }));

  it.each(pieces.map((x) => [x]))("opens the workbook question again when the child goes back to it, also in pieces: %j", async (said) => {
    const { live } = await offered();
    inPieces(live, said);
    expect(live.session.solved).toBeNull();
  });

  it.each(pieces.filter((x) => x.length > 1).map((x) => [x]))("opens it again also when a new worker hears the last piece: %j", async (said) => {
    const { live, options } = await offered();
    inPieces(live, said.slice(0, -1));
    const next = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    inPieces(next, said.slice(-1), said.length - 1);
    expect(next.session.solved).toBeNull();
  });

  it.each([[["The first one was easy, 23."]], [["This one is like the first one, 23."]], [["23, same as the first one."]], [["The first one is 66", "and this one is 23"]], [["For the first one", "I got 66", "23"]], [["The first one is 66.", "23"]], [["For the first one I got 16 for the ones", "and then 50 for the tens"]], [["In the first one I got 16 and then 50."]], [["For the first one I got 16, then I added 50."]], [["For the first one I got 16 and then I added 50."]], [["In the first one I got 50, and then I added 16."]], [["23", "For the first one", "I added 40 and 26"]], [["23", "For the first one", "I did 27 plus 40 minus 1"]], [["23", "For the first one", "I got 66"]], [["23", "for the first one"]], [["The first one was 66 and this one is 23."]], [["27 plus 39 is 66 and 18 plus 5 is 23."]], [["I got 66 for the first one, and this one is 23."]], [["I did the first one and got 23."]], [["It's like the first one so 23."]], [["The first one was hard but this is 23."]], [["The first one had a 9 and this one has a 5, so 23."]], [["The first one was 27 plus 39."]], [["23. That was easier than the first one."]]])("keeps the workbook answer when the child only says it again before the fresh one: %j", async (said) => {
    const { live } = await offered();
    inPieces(live, said);
    expect(live.session.solved).toBe("child");
  });

  it.each(["I took 2 from 5 and gave it to 18", "First I got 20 altogether, then I added 3.", "I got 13 in total and then I added 10.", "18 plus 2 gave me 20.", "I added 2 and that gave me 20.", "The second one is 23.", "The first one is 66 and the second one is 23.", "I got 66 for the first one and 23 for the second one.", "The second one is 23 and the first one is 66.", "For the second one I got 20 and then added 3."])("keeps the credit for the fresh question when the child only explains it: %s", async (line) => {
    const { live, fresh } = await offered();
    inPieces(live, ["23"]);
    inPieces(live, [line], 5);
    expect(fresh()).toEqual(["fresh_right"]);
    expect(live.session).toMatchObject({ solved: "child", assistance: [] });
  });

  it("does not take the fresh answer for the workbook answer when the child first names the other one", async () => {
    const { live } = await offered();
    live.hear("The first one was easy", true, { from: 1000, steps: [{ text: "The first one was easy", to: 1800 }] });
    live.hear("and this one is 23", true, { from: 2400, steps: [{ text: "and this one is 23", to: 3400 }] });
    expect(live.session.solved).toBe("child");
  });

  it.each(["Dad just read out the answer.", "My brother yelled out the answer.", "She read me the answer.", "She just read out the answer.", "My dad just yelled 66.", "My sister shouted out sixty-six.", "He blurted it out.", "She called out 23.", "My dad just read out 66.", "My sister read me 66.", "He read it out, 66.", "She read out sixty-six to me.", "My brother texted me 66.", "Dad came and gave me 66.", "She gave it to me.", "My sister read it to me, 66.", "Dad sent me 66.", "My friend sent it to me, 23.", "My brother passed me 66."])("counts help the child tells of after Maya's reply, also when the reader misses it: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toContain("hint");
    const again = await offered();
    again.live.hear("23");
    again.live.say("How did you get that?");
    again.live.replied();
    again.live.hear(line);
    expect(again.fresh()).toEqual([]);
  });

  it.each(["Is it 66?", "66?", "Maybe 66?", "Would it be 66?", "It's 66, right?", "I guess it might be 66"])("asks the child why when they only guess the right answer, and tells it as a fact the next time: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    const first = live.hear(line).notes.join(" ");
    expect(live.session.solved).toBeNull();
    expect(first).toMatch(/Don't say yet if it is right.*Ask in a friendly way what makes them think so/);
    expect(first).not.toContain("66 is the right final answer");
    live.say("What makes you think so?");
    live.replied();
    expect(live.hear(line).notes.join(" ")).toContain("66 is the right final answer");
    live.hear("66");
    expect(live.session.solved).toBe("child");
  });

  it("asks the child why when they only guess the answer to the fresh question", async () => {
    const { live } = await offered();
    expect(live.hear("Is it 23?").notes.join(" ")).toMatch(/They are asking if it is 23.*Don't say yet if it is right/);
    expect(live.hear("Is it 23?").notes.join(" ")).toMatch(/is 23\. Check what they said/);
  });

  it("still takes an answer to the fresh question after the workbook question was opened again", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("27 plus 39 is 56");
    live.hear("27 plus 39 is 66");
    expect(live.session.solved).toBe("child");
    live.say("What's 18 plus 5?");
    live.replied();
    expect(live.hear("23").notes.join(" ")).toContain('23 is right for "');
  });

  it.each(["It is…", "You got that…", "Good…", "Great…", "Nice…"])("records a judgement cut off after a number: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("Is it 56?");
    live.say(line);
    expect(kindsOf(live)).toContain("unread_math");
  });

  it.each([
    ["add-27-39", "16"], ["add-27-39", "I got 16"], ["add-27-39", "50"], ["add-27-39", "Um, 57"], ["add-27-39", "It's 67"], ["add-27-39", "36"], ["add-27-39", "40"], ["add-27-39", "6"],
    ["subtract-52-28", "32"], ["subtract-52-28", "22"], ["subtract-52-28", "30"], ["subtract-52-28", "4"],
  ] as const)("does not call a true step on the way a wrong answer: %s, %s", async (problem, said) => {
    const { live } = await lesson(problem);
    live.say(`What's your first idea for ${problem === "add-27-39" ? "27 plus 39" : "52 minus 28"}?`);
    live.replied();
    const { notes } = live.hear(said);
    expect(notes.join(" ")).toMatch(/not the whole answer, but it can be a true step/);
    expect(notes.join(" ")).not.toMatch(/it is wrong|not right|not a value/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each([["add-27-39", "56"], ["add-27-39", "I got 516"], ["add-27-39", "The answer is 58"], ["subtract-52-28", "36"], ["subtract-52-28", "34"], ["subtract-52-28", "80"]] as const)("still calls a wrong answer wrong: %s, %s", async (problem, said) => {
    const { live } = await lesson(problem);
    live.say("What's your first idea?");
    live.replied();
    live.hear(said);
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it("asks for no correction in the recap when it is told there is none to ask for", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("56");
    live.reviewed(live.say("That's right!").spot, { verdict: "false", reason: "27 plus 39 is 66." });
    expect(live.recap()).toContain("27 plus 39 is 66.");
    expect(live.recap("")).not.toContain("27 plus 39 is 66.");
  });

  it.each([["What number do you start with in 27 plus 39?", "27"], ["Which number is first?", "27"], ["Which number is bigger, 27 or 39?", "39"], ["What's the tens digit of 39?", "3"]])("does not call a number of the question a wrong answer: %s %s", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    live.say("Let's look at 27 plus 39.");
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each(["What number do you start with in 18 plus 5?", "Which number is first?"])("does not call 18 a wrong fresh answer after %s", async (asked) => {
    const { live, fresh } = await offered();
    live.say(asked);
    live.replied();
    expect(live.hear("18").notes.join(" ")).not.toMatch(/18 is not right/);
    expect(fresh()).toEqual([]);
  });

  it.each([[["Sixty -", "six is fifty-four"], "Sixty - six is fifty-four"], [["Sixty", "-six is fifty-four"], "Sixty - six is fifty-four"], [["Sixty -six is fifty-four"], "Sixty - six is fifty-four"], [["Twenty-seven plus thirty -nine is sixty-six"], "Twenty-seven plus thirty-nine is sixty-six"], [["I got sixty", "-six."], "I got sixty-six."]])("tells a take-away from a number cut in two: %j", async (lines, whole) => {
    const { live } = await lesson("add-27-39");
    const line = lines.length > 1 ? joinedLine(lines[0], lines[1])! : lines[0];
    live.hear(line);
    expect(asSaid(live.say("Yes.").review!.talk.at(-1)!)).toBe(`Child: ${whole}`);
    const split = await lesson("add-27-39");
    for (const x of lines) split.live.hear(x);
    if (/^Sixty/.test(whole)) expect(split.live.session.solved).toBeNull();
  });

  it.each(["Try one more from there.", "Do one more in your head.", "Do another one from there.", "Start with the first and go up from there."])("counts a hint to count on for the fresh question: %s", async (hint) => {
    const { live, fresh } = await offered();
    live.hear("18 plus 4 is 22");
    live.say(hint);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it("counts a hint to count on for the workbook question", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Start with the first and go up from there.");
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual(["hint"]);
  });

  it.each(["Welcome back!", "What did you come up with?", "Let's go back to the question.", "What's up?"])("does not count everyday words as a hint: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say(line);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["Yes, 23.", "Exactly, 23!"])("gives no credit for a fresh answer Maya already said: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("Is 20 and 3 the same as 19 and 4?");
    live.say(line);
    live.replied();
    live.hear("66");
    live.say("Yes, 66.");
    live.say("Want to try 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(kindsOf(live)).not.toContain("fresh_right");
  });

  it.each(["Dad did it for me", "My brother did it for me", "My dad worked it out for me", "I did it with my mom", "Mom figured it out", "I asked my mom", "My dad and I did it", "I had my dad do it", "Dad was helping me"])("takes back solving alone after: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toContain("hint");
    const { live: next, fresh } = await offered();
    next.hear("23");
    next.say("Great!");
    next.replied();
    next.hear(line);
    expect(fresh()).toEqual([]);
  });

  it.each(["Mom's calling me, bye", "That worked for me", "I did it myself", "My sister had to go", "I want to show my mom", "I did it with paper", "I had a moment to think"])("keeps solving alone after: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["18 plus 5 is 23 because I added 18 and 5 and got 22", "23 because I added 18 and 5 and made 24"])("gives no fresh credit when the reason ends in another number: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear(line);
    expect(fresh()).toEqual([]);
  });

  it.each(["Good…", "It is…"])("records a cut-off judgement when the child's number comes later: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("Hi, what's your first idea?", 0);
    live.replied();
    live.say(line, 2500);
    expect(kindsOf(live)).not.toContain("unread_math");
    live.hear("Is it 56?", true, { from: 1200, steps: [{ text: "Is it 56?", to: 1900 }] });
    live.changed();
    live.changed();
    expect(kindsOf(live).filter((x) => x === "unread_math")).toHaveLength(1);
  });

  it("does not take paper or a moment for a person who helped", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?");
    live.replied();
    live.hear("I need a moment and some paper");
    live.say("Take your time.");
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual([]);
  });

  it.each([["Which number is first?", "The answer is 27", false], ["Which number is first?", "My answer is 27", false], ["Which number is first?", "The answer is 18", true]])("does not call a number of the question wrong after %s %s", async (asked, said, late) => {
    const { live } = await lesson("add-27-39");
    if (late) { live.hear("66"); live.say("Yes, 66."); live.say("Want to try 18 plus 5?"); }
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(live).filter((x) => /wrong/.test(x))).toEqual([]);
  });

  it.each(["27", "39", "16"])("does not call %s wrong in a word problem", async (said) => {
    const made = SAMPLE_PACKAGES["add-27-39"];
    const options = { callId: ID, package: { ...made, text: "Mia has 27 apples and gets 39 more. How many apples does she have now?" }, model, clock: () => 1, runner: "text" as const, tutor: true };
    const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
    await live.start();
    live.say("How many apples does she have now?");
    live.replied();
    expect(live.hear(said).notes.join(" ")).toMatch(/not the whole answer|right for the ones/);
    expect(live.report.events.map((e) => e.kind)).not.toContain("wrong_answer");
  });

  it.each([
    [["Sixty -", "six is equal to fifty-four"], false], [["Sixty -", "six gives you fifty-four"], false], [["Sixty -", "six would be fifty-four"], false], [["And sixty -six is fifty-four"], false], [["Sixty -", "six", "is fifty-four"], false],
    [["Sixty -six is six tens and six ones"], true], [["Sixty -six minus twelve is fifty-four"], true], [["It's sixty -", "six."], true], [["Twenty-seven plus thirty -nine is sixty -six"], true],
  ] as const)("reads a dash as a take-away only when the numbers say so: %j", async (lines, joined) => {
    const line = [...lines].map(String).reduce((x, y) => joinedLine(x, y) ?? `${x} ${y}`);
    const { live } = await lesson("add-27-39");
    live.hear(line);
    const talk = asSaid(live.say("Yes.").review!.talk.at(-1)!);
    expect(/sixty-six/i.test(talk)).toBe(joined);
    if (lines.length === 1) expect(/sixty-six/i.test(asSaid(live.say(line).review!.sentence))).toBe(joined);
  });

  it.each(["Try one more.", "Do one more.", "Try one more now.", "Try another one.", "Try one more and see."])("counts it as a hint when the child is one short: %s", async (hint) => {
    const { live, fresh } = await offered();
    live.hear("18 plus 4 is 22");
    live.say(hint);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
    const first = (await lesson("add-27-39")).live;
    first.hear("27 plus 38 is 65");
    first.say(hint);
    first.replied();
    first.hear("66");
    expect(first.session.assistance).not.toEqual([]);
  });

  it.each(["Dad's helping me", "My mom's helping me", "My teacher did it", "My teacher worked it out", "I asked my teacher", "I used my phone"])("takes back solving alone when the child then says: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toContain("hint");
  });

  it.each(["25", "13", "18", "20", "22"])("gives no fresh credit for: I added 18 and 5 and got %s", async (n) => {
    for (const line of [`23 because I added 18 and 5 and got ${n}`, `18 plus 5 is 23 because I added 18 and 5 and got ${n}`]) {
      const { live, fresh } = await offered();
      live.hear(line);
      expect(fresh()).toEqual([]);
    }
  });

  it("records each cut-off judgement, also with the same words", async () => {
    const { live } = await lesson("add-27-39");
    for (const [at, line] of [[0, "Is it 56?"], [10_000, "Is it 57?"]] as const) {
      live.hear("Hmm", true, { from: at, steps: [{ text: "Hmm", to: at + 300 }] });
      live.say("Good…", at + 2500);
      live.replied();
      live.hear(line, true, { from: at + 1200, steps: [{ text: line, to: at + 1900 }] });
      live.changed();
    }
    expect(kindsOf(live).filter((x) => x === "unread_math")).toHaveLength(2);
  });

  const worked = (text: string, expression: string) => {
    const [operation, easier]: Operation[] = [expression, "3 × 4 − 2"].map((x) => ({ kind: "evaluate", operands: [x] }));
    return { ...SAMPLE_PACKAGES["add-27-39"], text, operation, steps: workedSteps(operation), answer: { value: operationResult(operation), accepted: [], unit: null }, wrongAnswers: [{ value: { type: "number", value: 999 }, cause: "O9", description: "A made-up mistake", step: null }], easierExample: { text: "3 × 4 − 2 = ?", operation: easier, answer: operationResult(easier), steps: workedSteps(easier) } } as QuestionPackage;
  };
  const LONGER = {
    boxes: worked("Jin's shop has 5 boxes with 350 buttons in each. It sells 870 buttons. How many buttons are left?", "5 × 350 − 870"),
    plant: worked("A plant is 30 cm tall and grows 4 cm each week. How tall is it after 3 weeks?", "30 + 4 × 3"),
    place: teachingPackage(storedPlaceValue({ variant: "1.2", n0: 48942, place: "ten thousands" })),
  };
  const longer = async (name: keyof typeof LONGER) => {
    const options = { callId: ID, package: LONGER[name], model, clock: () => 1, runner: "text" as const, tutor: true };
    const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
    await live.start();
    return live;
  };

  it.each([
    ["boxes", "How many boxes?", "5"], ["boxes", "How many buttons in each?", "350"], ["boxes", "How many buttons in each?", "The answer is 350"], ["boxes", "How many did it sell?", "870"], ["boxes", "How many buttons in all the boxes?", "1750"],
    ["plant", "How tall is it to start?", "30"], ["plant", "How tall is the plant at the start?", "It's 30"], ["place", "What number do we have?", "48942"], ["place", "Which digit is it?", "4"],
  ] as const)("does not call a number of a longer question wrong: %s, %s %s", async (name, asked, said) => {
    const live = await longer(name);
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each([["boxes", "890"], ["plant", "102"], ["place", "80"]] as const)("still calls a wrong whole answer to a longer question wrong: %s, %s", async (name, said) => {
    const live = await longer(name);
    live.say("What's the answer?");
    live.replied();
    live.hear(said);
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it.each(["What number is next?", "Which number is next?", "What number do you get next?", "What's next?", "What do you get?", "And then?"])("does not call the next count wrong after: %s", async (asked) => {
    const { live, fresh } = await offered();
    live.hear("18 plus 3 is 21");
    live.say(asked);
    live.replied();
    expect(live.hear("22").notes.join(" ")).not.toMatch(/is not right|is wrong/);
    expect(fresh()).toEqual([]);
    const first = (await lesson("add-27-39")).live;
    first.hear("27 plus 36 is 63");
    first.say(asked);
    first.replied();
    expect(first.hear("64").notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(first)).not.toContain("wrong_answer");
  });

  it.each(["What is the answer to the first step?", "What's your answer for the ones?", "What do you get for the first part?", "What have you got so far?", "Where are you now?", "What's the first step?"])("does not call a right step wrong after: %s", async (asked) => {
    const { live } = await lesson("add-27-39");
    live.say(asked);
    live.replied();
    expect(live.hear("The answer is 16").notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each([
    ["add-27-39", "I'm doing the ones.", "What's your answer so far?", "The answer is 16."], ["add-27-39", "I'm doing the ones.", "What's your answer so far?", "16"], ["add-27-39", "I'm counting on.", "Where are you now?", "28"], ["add-27-39", "I'm counting on.", "What have you got so far?", "I got 28"], ["add-27-39", "I'm counting on.", "What do you think?", "28"], ["add-27-39", "I'm counting on.", "What is 27 plus 39 so far?", "28"], ["add-27-39", "I'm counting on.", "What's the answer now?", "28"],
    ["plant", "I'm working out the growing.", "What's your answer so far?", "The answer is 12"], ["boxes", "I'm doing the boxes.", "What's your answer so far?", "The answer is 1750"], ["place", "I'm finding the ten thousands.", "What's your answer so far?", "The answer is 4"],
  ] as const)("does not call a right step wrong: %s, %s %s %s", async (name, first, asked, said) => {
    const live = name === "add-27-39" ? (await lesson(name)).live : await longer(name);
    live.say("What's your first idea?");
    live.replied();
    live.hear(first);
    live.say(asked);
    live.replied();
    expect(live.hear(said).notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each(["What have you got so far?", "What's your answer so far?", "Where are you now?", "What do you think?"])("does not call a right step of the fresh question wrong after: %s", async (asked) => {
    const { live, fresh } = await offered();
    live.hear("I'm doing the ones.");
    live.say(asked);
    live.replied();
    expect(live.hear("13").notes.join(" ")).not.toMatch(/is not right|is wrong/);
    expect(fresh()).toEqual([]);
  });

  it.each(["What's your answer so far?", "What have you tried so far?", "What do you think so far?", "What is 27 plus 39 so far?", "What's your first idea?", "For 27 plus 39, what have you tried so far?", "What have you tried so far for 27 plus 39?", "What's your first idea for 27 plus 39?", "How would you do 27 plus 39?"])("does not call a right step wrong as the first thing the child says after: %s", async (asked) => {
    for (const first of [null, "Okay"]) {
      const { live } = await lesson("add-27-39");
      if (first) live.hear(first);
      live.say(asked);
      live.replied();
      expect(live.hear("The answer is 16").notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
      expect(kindsOf(live)).not.toContain("wrong_answer");
      const { live: next, fresh } = await offered();
      if (first) next.hear(first);
      next.say(asked.replace("27 plus 39", "18 plus 5"));
      next.replied();
      expect(next.hear(asked.length % 2 ? "The answer is 13" : "I got 20").notes.join(" ")).not.toMatch(/is not right|is wrong/);
      expect(fresh()).toEqual([]);
    }
  });

  it.each([["add", "First I got 5 tens"], ["add", "I got 5 tens before carrying"], ["add", "I got 5"], ["fresh", "I got 3 because I took 2 from 5"], ["fresh", "I got 2 because I subtracted 18 from 20"]])("leaves a step in the child's own words to Maya (%s): %s", async (which, heard) => {
    if (which === "add") {
      const { live } = await lesson("add-27-39");
      live.say("For 27 plus 39, what have you tried so far?");
      live.replied();
      expect(live.hear(heard).notes.join(" ")).not.toMatch(/is wrong|not right|not a value/);
      return expect(kindsOf(live)).not.toContain("wrong_answer");
    }
    const { live, fresh } = await offered();
    live.say("What have you tried so far?");
    live.replied();
    expect(live.hear(heard).notes.join(" ")).not.toMatch(/is not right|is wrong/);
    expect(fresh()).toEqual([]);
  });

  it("still calls a first wrong answer wrong after the child says hello", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("Hi Maya!");
    live.say("Hi! What's your first idea?");
    live.replied();
    live.hear("56");
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it.each([["What's your first idea?", "56"], ["What's the answer?", "56"], ["So, what is your final answer?", "The answer is 50"], ["What is 27 plus 39?", "It's 56"], ["How did you get that?", "27 plus 39 is 56"], ["What number is next?", "27 plus 39 is 56"]])("still calls a wrong whole answer wrong: %s %s", async (asked, said) => {
    const { live } = await lesson("add-27-39");
    if (!/idea/.test(asked)) { live.say("What's your first idea?"); live.replied(); live.hear(/plus/.test(said) ? "20 and 30 is 50" : "Hmm, I'm not sure."); }
    live.say(asked);
    live.replied();
    live.hear(said);
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it("tells Maya to check what she asked when it is not sure which question a number answers", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("27 plus 36 is 63");
    live.say("What number is next?");
    live.replied();
    const notes = live.hear("64").notes.join(" ");
    expect(notes).toContain("They said 64. The answer to the whole question is 66. Check what you had asked before you judge what they said, and don't tell them the answer.");
  });

  it.each(["What number is next?", "Which number is next?", "What number do you get next?", "Try one.", "Do one.", "Now add one.", "Count one.", "What's next?", "Do one more with me.", "Try one more for me.", "Do one more for the last step.", "Keep going.", "Go on.", "And then?", "Not yet.", "Are you sure?", "How did you get 23?"])("counts it as a hint when the child is one count short: %s", async (hint) => {
    const { live, fresh } = await offered();
    live.hear("18 plus 4 is 22");
    live.say(hint);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it.each(["Take your time.", "I'm listening.", "How did you get that?", "Tell me how you got that.", "Can you say that again?"])("keeps fresh credit when Maya only waits or asks how: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear("18 plus 4 is 22");
    live.say(line);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual(["fresh_right"]);
  });

  it.each(["What's next?", "Keep going.", "Go on."])("counts it as a hint in the workbook question after a step: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("7 plus 9 is 16");
    live.say(line);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual(["hint"]);
  });

  it.each(["Try again.", "No.", "Are you sure?", "What's next?"])("counts it as a hint, also when the child hesitated in between: %s", async (hint) => {
    const { live, fresh } = await offered();
    for (const line of ["18 plus 4 is 22", "Hmm"]) live.hear(line, true);
    live.say(hint);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
    const { live: first } = await lesson("add-27-39");
    first.say("What's your first idea?");
    first.replied();
    for (const line of ["I got 65", "Hmm"]) first.hear(line, true);
    first.say(hint);
    first.replied();
    first.hear("66");
    expect(first.session.solved).toBe("child");
    expect(first.session.assistance).toContain("hint");
  });

  it.each([["Do I carry?", "Yes."], ["Do I subtract?", "No."], ["Do I add the ones first?", "Yes."], ["Should I carry a one?", "Sure."], ["Do I add or take away?", "Put the numbers together."], ["so do I start with the ones", "Yeah, go ahead."], ["Do I carry?", "Yes, what's next?"], ["Do I carry?", "Yes, can you tell me your answer?"], ["Do I subtract?", "No, what's your first idea?"], ["I carry, right", "Yes."], ["I should carry.", "Yes."], ["Can you hear me? Do I carry?", "Yes."], ["Do I add or take away?", "Put the numbers together, okay?"], ["Do I carry?", "… Yes!"], ["Do I carry?", "Why don't you do that?"], ["Do I carry?", "How about we do that?"], ["Do I carry?", "Can you do that for me?"], ["Do I carry?", "What if you do?"], ["Do I carry or am I all done?", "Yes."], ["Can you hear me, do I carry?", "Yes."], ["Can you hear me, is it the left side?", "Yes."], ["I should start on the right", "Yes."], ["I should put them together", "Yes!"], ["I should count on", "Exactly."], ["I counted on", "Yes."], ["I added", "Yes."], ["I started on the left", "Not quite."], ["I should count on", "Great idea!"], ["Do I carry?", "Where does it go?"], ["Do I carry?", "Where does that go?"], ["Do I carry?", "What do you get when you do that?"], ["Do I carry?", "What do you do with the one?"], ["Can you hear me and do I start on the right?", "Yes."], ["Can you hear me and should I count on?", "Yes."], ["I go up", "Yes!"], ["I go from right to left?", "Yes."], ["I go from left to right?", "No."], ["I go to the left?", "Yes."], ["I do it from the left?", "Yes."], ["I do the right then the left.", "Yes."], ["I should start on the right", "Let's start there."], ...["Great, what's your next step?", "Nice, take your time.", "Great, how did you get that?", "Great, what's your answer?", "Great, what's 27 plus 39?", "Okay, yes!", "I like that idea.", "Sounds like a good idea!", "You can do that.", "Let's go with that.", "Do that.", "Try that.", "Keep going.", "That's one way."].map((x) => ["I count on", x])])("counts an answer to a question about the method as help: %s %s", async (question, answer) => {
    const { live, fresh } = await offered();
    live.hear(question);
    live.say(answer);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
    const { live: first } = await lesson("add-27-39");
    first.hear(question);
    first.say(answer);
    first.replied();
    first.hear("66");
    expect(first.session.assistance).toContain("hint");
  });

  it.each([["Do I carry?", "What do you think?"], ["Can you hear me?", "Yes, I can hear you."], ["What's your name?", "I'm Maya."], ["Do I carry?", "Why do you think that?"], ["Let me think", "Sure, take your time."], ["Can you hear me, Maya?", "Yes, I can hear you."], ["Hi Maya", "Great!"], ["I'm ready", "Great!"], ["Do I carry?", "Good question. What would you try first?"], ["Do I carry?", "Can you tell me more?"], ["Do I carry?", "What's 27 plus 39?"], ["Yeah let's do it", "Great!"], ["Um, let me think.", "Sure, take your time."], ["Okay, I'm ready!", "Great! What's your first idea?"], ["What did you say?", "What's 27 plus 39?"]])("keeps credit when Maya gives nothing away: %s %s", async (question, answer) => {
    const { live } = await lesson("add-27-39");
    live.hear(question);
    live.say(answer);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["Try one on your own.", "Take your time.", "What's your next step?", "Ready for the next question?"])("keeps fresh credit after: %s", async (line) => {
    const { live, fresh } = await offered();
    live.hear("yes");
    live.say(line);
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual(["fresh_right"]);
  });

  it.each(["took 1 from 27 to make 40", "added 7 and 9 and got 16", "added 20 and 30 and 10 and got 60", "added 7 and 9 and got 2", "multiplied 27 by 39", "added 27 and 27 and got 54", "took 7 from 9 and got 46", "added 27 and 39 and got 56"])("keeps solving alone, whatever the child's own reason is: 66 because I %s", async (why) => {
    const { live } = await lesson("add-27-39");
    live.hear(`66 because I ${why}`);
    expect(live.session.solved).toBe("child");
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["added 8 and 5 and got 3", "took 8 from 5 and got 13", "multiplied 18 by 5", "subtracted 23", "made 23 and carried 2", "added 8 and 5 and got 13", "took 2 from the 5 and made 20", "moved 2 and made 20", "added 2 and got 20 and then 3 is 23", "counted up 5 from 18", "added eight and five and got thirteen and then added ten and got twenty-three", "added 18 and 2 and got 20 and then added 3 and got 23", "added 8 and 5 and got 13 and then added 10", "added 8 and 5 and got 13 and wrote 3 and carried 1", "added 8 and 5 and got 13 and carried the ten", "used 8 and 5 and got 13", "counted on 5", "added 8 and 5 and got 13 and then I got 23"])("gives fresh credit, whatever the child's own reason is: 23 because I %s", async (why) => {
    const { live, fresh } = await offered();
    live.hear(`23 because I ${why}`);
    expect(fresh()).toEqual(["fresh_right"]);
  });

  it.each(["My teacher just explained this one to me", "My tutor explained this one to me", "My tutor went over this with me", "I got the answer on my phone", "I used my mom's phone", "I looked it up online", "Someone else did it", "I had some help", "I found it in the book", "The answer was already written there", "I typed it in my tablet", "My dad is telling me the answer.", "Mom was giving me the answer.", "Dad is showing me how.", "My teacher taught me how to do this one.", "I got a hint.", "I used your help.", "I used the back of the book.", "It was written on the page."])("takes back all credit for solving alone after: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(line);
    expect(live.session.assistance).toContain("hint");
    const { live: next, fresh } = await offered();
    next.hear("23");
    next.say("Great!");
    next.replied();
    next.hear(line);
    expect(fresh()).toEqual([]);
  });

  it.each([
    ["Twenty -four plus sixteen is forty", "Twenty-four plus sixteen is forty"], ["Thirty -nine plus twenty-one is sixty", "Thirty-nine plus twenty-one is sixty"], ["Sixty -six is fifty-four plus twelve", "Sixty-six is fifty-four plus twelve"],
    ["Twenty -four, sixteen", "Twenty-four, sixteen"], ["Twenty -four is sixteen", "Twenty - four is sixteen"], ["Twenty -four, that's sixteen", "Twenty - four, that's sixteen"], ["Sixty -six is 54.", "Sixty - six is 54."],
    ["Sixty -six is fifty four.", "Sixty - six is fifty four."], ["Twenty -four is sixteen less than forty.", "Twenty-four is sixteen less than forty."], ["Twenty -four is 16 + 8.", "Twenty-four is 16 + 8."], ["Twenty -four is 16.5 plus 7.5.", "Twenty-four is 16.5 plus 7.5."], ["Twenty -four is 10 plus 6.", "Twenty - four is 10 plus 6."], ["Twenty -four is 14 more than 10.", "Twenty-four is 14 more than 10."], ["Twenty -four is 1.6 tens.", "Twenty-four is 1.6 tens."],
  ])("reads the dash in: %s", (line, read) => expect(joinedTens(line)).toBe(read));

  it.each<[string, string[]]>([
    ["Twenty -four is just sixteen.", ["Twenty minus four is just sixteen."]], ["Twenty -four gives us sixteen.", ["Twenty minus four gives us sixteen."]],
    ["Twenty -four is sixteen left, and thirty -six is thirty plus six.", ["Twenty minus four is sixteen left, and thirty-six is thirty plus six.", "Twenty-four is sixteen left, and thirty minus six is thirty plus six.", "Twenty minus four is sixteen left, and thirty minus six is thirty plus six."]],
    ["Twenty - four is sixteen.", ["Twenty-four is sixteen."]], ["Twenty-four is sixteen dollars.", []], ["Sixty-six is right.", []], ["7 plus 9 is 16.", []],
  ])("finds the other ways to read a dash that stands apart in: %s", (line, others) => expect(otherReadings(line).toSorted()).toEqual(others.toSorted()));

  it("reads each of four dashes both ways", () => {
    const others = otherReadings("Twenty -seven plus thirty -nine is seventy -four, which gives us sixty -six.");
    expect(others).toHaveLength(15);
    expect(others).toContain("Twenty-seven plus thirty-nine is seventy minus four, which gives us sixty-six.");
  });

  it("keeps the other readings of a dash when the sentence is checked again", async () => {
    const { live, options } = await lesson("add-27-39");
    live.say("What's your first idea?", 1000);
    const first = live.say("Twenty -four is just sixteen.", 5000);
    expect(readingsOf(first.review).map((x) => x.sentence)).toEqual(["Twenty minus four is just sixteen."]);
    live.hear("I got 56", true, { from: 2000, steps: [{ text: "I got 56", to: 2600 }] });
    expect(live.changed().map((x) => readingsOf(x.review).map((y) => y.sentence))).toEqual([["Twenty minus four is just sixteen."]]);
    const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    back.hear("no wait", true, { from: 2700, steps: [{ text: "no wait", to: 3000 }] });
    expect(back.changed().map((x) => readingsOf(x.review).map((y) => y.sentence))).toEqual([["Twenty minus four is just sixteen."]]);
  });

  const timed = (text: string, from: number) => ({ from, steps: [{ text, to: from + 800 }] });
  it("reuses the same words only within one recovery and starts fresh after a failure", async ({ onTestFinished }) => {
    const { live, options } = await lesson("add-27-39");
    const line = "I'm Robin and I got 56";
    live.hear(line, true, timed(line, 1000));
    live.say("Did you get 56?", 3000);
    live.say("How did you get 56?", 4000);
    const back = liveSession({ ...options, resume: await live.saved() });
    const parse = vi.spyOn(liveBoard, "numbersIn");
    const hide = vi.spyOn(redaction, "hideName");
    onTestFinished(() => { parse.mockRestore(); hide.mockRestore(); });
    const reads = () => [parse, hide].map((spy) => spy.mock.calls.filter(([text]) => text === line).length);
    hide.mockImplementationOnce(() => { throw new Error("redaction failed"); });
    expect(() => back.recover()).toThrow("redaction failed");
    expect(reads()).toEqual([1, 1]);
    expect(back.recover()).toEqual([]);
    expect(reads()).toEqual([2, 2]);
    expect(back.recover()).toEqual([]);
    expect(reads()).toEqual([3, 3]);
    expect(back.changed()).toEqual([]);
    expect(back.recap()).not.toContain("Robin");
  });

  it.each([["Do I carry?", "Yes!", true], ["Do I carry?", "What do you think?", false], ["Can you hear me?", "Yes!", false]])("counts Maya's answer to a question whose words came after it: %s %s", async (line, answer, helped) => {
    const { live } = await lesson("add-27-39");
    live.say("What's your first idea?", -3000);
    live.replied();
    live.say(answer, 1000);
    live.hear(line, true, timed(line, 0));
    live.hear("66", true, timed("66", 5000));
    expect(live.session.assistance).toEqual(helped ? ["hint"] : []);
    const { live: later, fresh } = await offered();
    later.say(answer, 1000);
    later.hear(line, true, timed(line, 0));
    later.hear("23", true, timed("23", 5000));
    if (helped) expect(fresh()).toEqual([]);
  });

  it.each([["Um."], ["Hmm."], ["Um Maya?"]])("counts Maya's answer when a filler came after the question: %s", async (filler) => {
    const { live } = await lesson("add-27-39");
    for (const x of ["Do I carry?", filler]) live.hear(x);
    live.say("Yes!");
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual(["hint"]);
    const { live: later, fresh } = await offered();
    for (const x of ["Do I carry?", filler]) later.hear(x);
    later.say("Yes!");
    later.replied();
    later.hear("23");
    expect(fresh()).toEqual([]);
    const { live: late } = await lesson("add-27-39");
    late.say("Yes!", 1200);
    late.hear(`Do I carry? ${filler}`, true, { from: 200, steps: [{ text: "Do I carry?", to: 1000 }, { text: `Do I carry? ${filler}`, to: 2400 }] });
    late.hear("66", true, timed("66", 5000));
    expect(late.session.assistance).toEqual(["hint"]);
  });

  it("keeps credit when the right answer's own words come after Maya's praise", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Yes!", 1200);
    live.hear("66", true, timed("66", 0));
    expect(live.session.assistance).toEqual([]);
  });

  it.each([["Twenty -four plus seven is twenty-three.", 24], ["Twenty -four plus eight is 24.", 24], ["Twenty -four plus eight is twenty-four.", 24]])("does not call a take-away with an unclear dash wrong: %s", async (heard, n) => {
    for (const question of ["What's your first idea?", "What is 27 plus 39?", "What have you tried so far?"]) {
      const { live } = await lesson("add-27-39");
      live.say(question);
      live.replied();
      const notes = live.hear(heard).notes.join(" ");
      expect(notes).not.toMatch(/that is false|is wrong|is not right/);
      expect(notes).toContain(`${n} in their words can also mean 20 minus 4`);
      expect(kindsOf(live)).not.toContain("wrong_answer");
    }
  });

  it.each([
    ...["Twenty -seven plus seven is twenty.", "Thirty -nine plus five is twenty-six.", "Twenty -seven plus 39 is 52.", "27 plus thirty -nine is 48.", "27 plus 39 is seventy -four.", "I got fifty -six", "It's fifty - six.", "20 - 4 + 8 = 24", "20 -4 plus 8 is 24", "30 minus 5 plus 8 is 33"].map((x) => ["add-27-39", "What is 27 plus 39?", x] as const),
    ...["Fifty -two minus twenty-eight is 20.", "52 minus 28 is thirty -six.", "It's thirty -six.", "The answer is thirty - six."].map((x) => ["subtract-52-28", "What is 52 minus 28?", x] as const),
  ])("leaves a line with an unclear dash to Maya, without exceptions: %s %s %s", async (id, question, heard) => {
    for (const ask of ["What's your first idea?", question, "What have you tried so far?"]) {
      const { live } = await lesson(id);
      live.say(ask);
      live.replied();
      const notes = live.hear(heard).notes.join(" ");
      expect(notes).not.toMatch(/that is false|is wrong|is not right|not true|probably|smaller digit/);
      expect(kindsOf(live)).not.toContain("wrong_answer");
      if (/ty ?-/.test(heard)) expect(notes).toContain("in their words can also mean");
    }
  });

  it("never calls a true sum wrong, however its dash is written", async () => {
    const tens: Record<number, string> = { 20: "twenty", 30: "thirty", 40: "forty", 50: "fifty", 60: "sixty", 70: "seventy" };
    const units = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const word = (n: number, dash = "-") => (n < 10 ? units[n] : `${tens[n - (n % 10)]}${n % 10 ? dash + units[n % 10] : ""}`);
    const called: string[] = [];
    for (const x of [20, 30, 50]) for (const u of [2, 4, 7]) for (const y of [7, 8, 28, 39]) for (const sign of [1, -1]) {
      const r = x - u + sign * y;
      if (r <= 0 || (r > 9 && r < 20)) continue;
      for (const heard of [`${word(x + u, " -")} ${sign > 0 ? "plus" : "minus"} ${word(y)} is ${word(r)}.`, `${word(x + u, " - ")} ${sign > 0 ? "plus" : "minus"} ${word(y)}, it's ${word(r, " - ")}.`]) {
        for (const [id, ask] of [["add-27-39", "What is 27 plus 39?"], ["subtract-52-28", "What's your first idea?"]] as const) {
          const { live } = await lesson(id);
          live.say(ask);
          live.replied();
          const notes = live.hear(heard).notes.join(" ");
          if (kindsOf(live).includes("wrong_answer") || /that is false|is wrong|is not right|not true/.test(notes)) called.push(`${id}: ${heard}`);
        }
      }
    }
    expect(called).toEqual([]);
  });

  it("keeps a dash unclear in a line that ends with an answer", async () => {
    for (const [heard, reading] of [["Thirty -five plus eight, it's thirty - three.", "Child: Thirty minus five plus eight, it's thirty-three."], ["It's twenty - four.", "Child: It's twenty minus four."]]) {
      for (const lead of ["it's", "that's", "it is", "I got", "the answer is"]) {
        const { live } = await lesson("add-27-39");
        live.hear(heard.replace(/it's/i, lead));
        const { review } = live.say("That's right!");
        expect(readingsOf(review).flatMap((x) => x.talk)).toContain(reading.replace(/it's/i, lead));
      }
    }
  });

  it("gives no fresh credit when a step's words come after Maya answered it", async () => {
    for (const reply of ["What's your next step?", "What did you get?", "Great, what's your next step?", "What's 18 plus 5?"]) {
      const { live, fresh } = await offered();
      live.say(reply, 1200);
      live.hear("8 plus 5 is 13", true, timed("8 plus 5 is 13", 0));
      live.replied();
      live.hear("23", true, timed("23", 5000));
      expect(fresh()).toEqual([]);
    }
  });

  it("takes credit back when that question arrives after the right answer, and not for a question asked later", async () => {
    const { live } = await lesson("add-27-39");
    live.say("Yes!", 1000);
    live.hear("66", true, timed("66", 5000));
    expect(live.session.assistance).toEqual([]);
    live.hear("Do I carry?", true, timed("Do I carry?", 0));
    expect(live.session.assistance).toEqual(["hint"]);
    const { live: after } = await lesson("add-27-39");
    after.hear("66", true, timed("66", 0));
    after.say("Yes!", 3000);
    after.hear("Did I need to carry?", true, timed("Did I need to carry?", 2000));
    expect(after.session.assistance).toEqual([]);
  });

  it.each(["I don't know the answer yet, I got 5 tens first.", "My answer for the tens before carrying is 50.", "I got 5 tens first, but that's not the answer.", "The answer isn't 50"])("never calls a step wrong because the child says the word answer: %s", async (heard) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?");
    live.replied();
    expect(live.hear(heard).notes.join(" ")).not.toMatch(/it is wrong|is not right for/);
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each(["The answer is 50", "My final answer is 50.", "I think the answer is 50", "the whole answer is 50"])("still counts a plain wrong answer: %s", async (heard) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?");
    live.replied();
    live.hear(heard);
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it("does not tell Maya that a true sum is wrong for the first step", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What have you tried so far?");
    live.replied();
    expect(live.hear("I added 20 and 30 and got 50").notes.join(" ")).not.toMatch(/not right for the step/);
  });

  it("keeps both readings of a dash heard earlier in the talk, and after the worker comes back", async () => {
    const { live, options } = await lesson("add-27-39");
    live.say("What is twenty -four plus two?", 1000);
    live.replied();
    live.hear("18", true, timed("18", 4000));
    const said = (review: LiveCheck | null) => readingsOf(review).flatMap((x) => x.talk.filter((y) => y.includes(" minus ")));
    expect(said(live.say("That's right!", 6000).review)).toEqual(["Maya: What is twenty minus four plus two?"]);
    const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    expect(said(back.say("That's right!", 6500).review)).toEqual(["Maya: What is twenty minus four plus two?"]);
    const minus = ["Child: Twenty minus four is just sixteen."];
    const { live: child } = await lesson("add-27-39");
    child.hear("Twenty -four is just sixteen.");
    expect(said(child.say("That's right!").review)).toEqual(minus);
    const { live: open } = await lesson("add-27-39");
    expect(said(open.say("That's right!", 6000, [timed("Twenty -four is just sixteen.", 1000)]).review)).toEqual(minus);
    const { live: plain } = await lesson("add-27-39");
    plain.hear("Twenty-four is just sixteen.");
    expect(said(plain.say("That's right!").review)).toEqual([]);
  });

  it("keeps two cut-off judgements with the same words after the worker comes back", async () => {
    const run = async (restart: boolean) => {
      const { live, options } = await lesson("add-27-39");
      let now = live;
      const cut = (at: number, line: string) => {
        now.hear("Hmm", true, { from: at, steps: [{ text: "Hmm", to: at + 300 }] });
        now.say("Good…", at + 2500);
        now.replied();
        return () => { now.hear(line, true, { from: at + 1200, steps: [{ text: line, to: at + 1900 }] }); now.changed(); };
      };
      cut(0, "Is it 56?")();
      const second = cut(10_000, "Is it 57?");
      if (restart) { now = liveSession({ ...options, resume: await now.saved(), checker: "checker" }); now.recover(); }
      second();
      return kindsOf(now).filter((x) => x === "unread_math").length;
    };
    expect([await run(false), await run(true)]).toEqual([2, 2]);
  });

  it("counts one cut-off judgement once after the worker comes back, whichever of two alike it was", async () => {
    const run = async (restart: boolean) => {
      const { live, options } = await lesson("add-27-39");
      let now = live;
      now.say("Good…", 1000);
      now.replied();
      now.hear("Is it 57?", true, { from: 5000, steps: [{ text: "Is it 57?", to: 5700 }] });
      now.say("Good…", 9000);
      now.replied();
      if (restart) { now = liveSession({ ...options, resume: await now.saved(), checker: "checker" }); now.recover(); }
      now.hear("Is it 56?", true, { from: 8000, steps: [{ text: "Is it 56?", to: 8700 }] });
      now.changed();
      return kindsOf(now).filter((x) => x === "unread_math").length;
    };
    expect([await run(false), await run(true)]).toEqual([1, 1]);
  });

  it("takes back credit for solving alone when the reader hears that someone helped", async () => {
    const { live, fresh } = await offered();
    live.hear("23");
    expect(fresh()).toEqual(["fresh_right"]);
    live.helped();
    expect(fresh()).toEqual([]);
    expect(live.session.assistance).toContain("hint");
    const { live: early, fresh: later } = await offered();
    early.helped();
    early.hear("23");
    expect(later()).toEqual([]);
  });

  it.each([
    ["add-27-39", ["I'm doing 27 plus 5 first.", "I got 32."]], ["add-27-39", ["I'll take one off 27 to make the 39 into 40.", "26."]], ["add-27-39", ["I'm counting on.", "28."]], ["subtract-52-28", ["I'll count back from 52.", "51."]],
  ] as const)("does not call a number wrong when the child first said what they were doing: %s %j", async (id, lines) => {
    const { live } = await lesson(id);
    live.say(id === "add-27-39" ? "What is 27 plus 39?" : "What is 52 minus 28?");
    live.replied();
    const notes = lines.flatMap((x) => live.hear(x).notes).join(" ");
    expect(kindsOf(live)).not.toContain("wrong_answer");
    expect(notes).not.toMatch(/it is wrong|is not right for|that is false/);
  });

  it.each([
    ["add-27-39", "I'm doing 27 plus 5 first.", "What's your answer?", "I got 32."], ["add-27-39", "I'll take one off 27 to make the 39 into 40.", "What's the answer?", "26."], ["add-27-39", "I'm counting on.", "What's the answer?", "28."],
    ["add-27-39", "I'm just doing the ones first.", "What's the answer?", "The answer is 16."], ["add-27-39", "20 and 30 is 50.", "What's the answer?", "56"], ["subtract-52-28", "I'll count back from 52.", "What's the answer?", "51."],
  ] as const)("does not call a number wrong when Maya asked again after the child said what they were doing: %s %s %s %s", async (id, first, asked, then) => {
    const { live } = await lesson(id);
    live.say(id === "add-27-39" ? "What is 27 plus 39?" : "What is 52 minus 28?");
    live.replied();
    live.hear(first);
    live.say(asked);
    live.replied();
    const notes = live.hear(then).notes.join(" ");
    expect(kindsOf(live)).not.toContain("wrong_answer");
    expect(notes).toMatch(id === "add-27-39" ? /The answer to the whole question is 66|true step on the way/ : /The answer to the whole question is 24|true step on the way/);
    expect(notes).not.toMatch(/it is wrong|is not right for|that is false/);
  });

  it.each([["I'm counting on.", "19."], ["I'm doing the ones.", "The answer is 13."]])("does not call a fresh number wrong when Maya asked again after the child said what they were doing: %s %s", async (first, then) => {
    const { live, fresh } = await offered();
    live.hear(first);
    live.say("What's the answer?");
    live.replied();
    expect(live.hear(then).notes.join(" ")).not.toMatch(/is not right/);
    expect(fresh()).toEqual([]);
  });

  it.each(["66", "16", "50", "23", "I carried six"])("does not take words said before the child heard the fresh question as its answer: %s", async (late) => {
    for (const [mark, from] of [[6600, 6400], [7200, 6400], [6600, 7400]]) {
      const { live } = await lesson("add-27-39");
      live.hear("66", true, timed("66", 1000));
      live.say("Can you say that again?", 3000);
      live.replied();
      live.say("What's 18 plus 5?", mark);
      const { notes } = live.hear(late, true, timed(late, from));
      expect(kindsOf(live).filter((x) => /^fresh_(?:right|wrong)$/.test(x))).toEqual([]);
      expect(notes.join(" ")).not.toMatch(/is (?:not )?right for "/);
      expect(live.session.assistance).toEqual([]);
      live.hear("23", true, timed("23", 12_000));
      expect(kindsOf(live).filter((x) => /^fresh_(?:right|wrong)$/.test(x))).toEqual(/six|23/.test(late) ? [] : ["fresh_right"]);
    }
  });

  it.each(["66", "16", "50", "23", "I carried six"])("does not judge %s by a fresh question the child had only half heard", async (late) => {
    for (const [mark, to] of [[6200, 6800], [4800, 6800], [5400, 6200]]) {
      const { live } = await lesson("add-27-39");
      live.hear("66", true, timed("66", 1000));
      live.say("Can you say that again?", 2500, [], 2700);
      live.replied();
      live.say("Okay, so what's eighteen plus five?", mark, [], to);
      const { notes } = live.hear(late, true, timed(late, 6800));
      expect(kindsOf(live)).toContain("fresh_offered");
      expect(kindsOf(live).filter((x) => /^fresh_(?:right|wrong)$|^wrong_answer$/.test(x))).toEqual([]);
      expect(notes.join(" ")).not.toMatch(/is (?:not )?right for "/);
      expect(live.session.solved).toBe("child");
      expect(live.session.assistance).toEqual([]);
      live.hear("23", true, timed("23", 12_000));
      expect(kindsOf(live).filter((x) => /^fresh_(?:right|wrong)$/.test(x))).toEqual(late === "23" ? [] : late === "I carried six" ? expect.any(Array) : ["fresh_right"]);
    }
  });

  it.each(["No wait, it's 56.", "Actually, 56."])("does not keep the workbook question solved when the child changes that answer over a fresh question: %s", async (late) => {
    const { live } = await lesson("add-27-39");
    live.hear("66", true, timed("66", 1000));
    live.say("Okay, so what's eighteen plus five?", 4800, [], 6800);
    live.hear(late, true, timed(late, 6800));
    expect(live.session.solved).toBeNull();
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each(["What's seven plus nine?", "Tell me seven plus nine.", "And what comes next?"])("does not call a number wrong when the child had only half heard: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?", 1000, [], 1400);
    live.replied();
    live.say(line, 5000, [], 5800);
    const { notes } = live.hear("The answer is 17.", true, timed("The answer is 17.", 6200));
    expect(kindsOf(live)).not.toContain("wrong_answer");
    expect(notes.join(" ")).toMatch(/Check what you had asked/);
    const { live: whole } = await lesson("add-27-39");
    whole.say("What is 27 plus 39?", 1000, [], 1400);
    whole.hear("The answer is 17.", true, timed("The answer is 17.", 6200));
    expect(kindsOf(whole)).toContain("wrong_answer");
  });

  it("gives the checker the order in which the child heard things, and both orders when it is not clear", async () => {
    const talk = async (mark: number, to: number, question = "What's 7 plus 9?") => {
      const { live } = await lesson("add-27-39");
      live.say("What is 27 plus 39?", 1000, [], 1400);
      live.replied();
      live.say(question, mark, [], to);
      live.hear("66", true, { from: 6400, steps: [{ text: "66", to: 7000 }] });
      live.replied();
      const review = live.say("That's right!", 9000, [], 9200).review!;
      return [review.talk, review.other?.talk, review.other?.order];
    };
    const before = ["Maya: What is 27 plus 39?", "Child: 66", "Maya: What's 7 plus 9?"], after = ["Maya: What is 27 plus 39?", "Maya: What's 7 plus 9?", "Child: 66"];
    expect(await talk(6200, 6600)).toEqual([before, undefined, undefined]);
    expect(await talk(4000, 5000)).toEqual([after, undefined, undefined]);
    expect(await talk(5000, 6000)).toEqual([after, before, true]);
    expect(await talk(5700, 6000)).toEqual([before, after, true]);
    expect((await talk(5000, 6000, "Mm-hm, okay."))[1]).toBeUndefined();
  });

  it.each(["66", "I got 66", "It's 66"])("reads a quiet right answer as right when Maya's next question came while the child spoke: %s", async (said) => {
    for (const from of [3800, 4200, 4600, 5000, 5400, 5800]) {
      const { live } = await lesson("add-27-39");
      live.say("What is 27 plus 39?", 1000, [], 1400);
      live.replied();
      live.say("What's seven plus nine?", 5000, [], 6000);
      const notes = live.hear(said, true, timed(said, from)).notes.join(" ");
      expect(kindsOf(live), String(from)).not.toContain("wrong_answer");
      expect(notes, String(from)).not.toMatch(/it is wrong|is not right|that is false/);
      expect(live.session.solved).not.toBe("maya");
    }
  });

  it.each([["66", "seven plus nine"], ["16", "seven plus nine"], ["15", "seven plus eight"]])("gives the checker both orders when Maya's question is heard while the child says %s and talks on (%s)", async (answer, sum) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?", 1000, [], 1400);
    live.replied();
    live.say(`Okay, what's ${sum}?`, 4600, [], 6800);
    live.hear(answer, true, { from: 6400, steps: [{ text: answer, to: 7000 }] });
    live.hear("I think", true, { from: 8400, steps: [{ text: "I think", to: 9000 }] });
    live.replied();
    const review = live.say("That's right!", 10_500, [], 10_700).review!;
    const [first, asked, child, more] = ["Maya: What is 27 plus 39?", `Maya: Okay, what's ${sum}?`, `Child: ${answer}`, "Child: I think"];
    expect([review.talk, review.other?.talk]).toEqual(expect.arrayContaining([[first, asked, child, more], [first, child, asked, more]]));
    expect(review.other?.order).toBe(true);
  });

  it.each(["16", "66"])("puts a line that began before Maya's question at the time its number was said: %s", async (answer) => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?", 1000, [], 1400);
    live.replied();
    live.say("What's seven plus nine?", 5000, [], 6000);
    const line = `Um, I think it's ${answer}`;
    live.hear(line, true, { from: 5000, steps: [{ text: "Um,", to: 5200 }, { text: "Um, I think it's", to: 7400 }, { text: line, to: 8000 }] });
    live.replied();
    const review = live.say("That's right!", 10_000, [], 10_200).review!;
    expect(review.talk.slice(1)).toEqual(["Maya: What's seven plus nine?", `Child: ${line}`]);
    expect(review.other).toMatchObject({ order: true, talk: ["Maya: What is 27 plus 39?", `Child: ${line}`, "Maya: What's seven plus nine?"] });
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it("keeps the mark of a sentence's last word for a new worker", async () => {
    const { live, options } = await lesson("add-27-39");
    live.say("What is 27 plus 39?", 1000, [], 1400);
    live.replied();
    live.owes([], [{ text: "What's 7 plus 9?", from: 5000, to: 6000 }]);
    const back = liveSession({ ...options, resume: JSON.parse(JSON.stringify(await live.saved())) });
    back.recover();
    back.hear("The answer is 17.", true, timed("The answer is 17.", 6400));
    expect(back.report.marks?.maya.map((x) => x.to)).toEqual([1400, 6000]);
    expect(kindsOf(back)).not.toContain("wrong_answer");
  });

  it("judges an answer by the question the child had heard, not one that was still coming", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What's 7 plus 9?", 1000);
    live.replied();
    live.say("What's the answer?", 5200);
    live.hear("17", true, timed("17", 5000));
    expect(kindsOf(live)).not.toContain("wrong_answer");
  });

  it.each([["18 plus 1 is 19.", "19."], ["I'm counting on.", "19."]])("does not call a fresh number wrong when the child first said what they were doing: %s %s", async (first, then) => {
    const { live, fresh } = await offered();
    live.hear(first);
    live.hear(then);
    expect(fresh()).toEqual([]);
  });

  it("still calls a wrong answer wrong after small talk", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What is 27 plus 39?");
    live.replied();
    live.hear("Hmm, let me think.");
    live.hear("56");
    expect(kindsOf(live)).toContain("wrong_answer");
  });

  it("gives no fresh credit after a reply to a child's question that repeats the sum", async () => {
    const { live, fresh } = await offered();
    live.hear("Do I carry?");
    live.say("Yes, what's 18 plus 5?");
    live.replied();
    live.hear("23");
    expect(fresh()).toEqual([]);
  });

  it("counts a reply to a wrong try as help when its words come late", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What's your next step?", 1200);
    live.hear("27 plus 38 is 65.", true, timed("27 plus 38 is 65.", 0));
    live.hear("66", true, timed("66", 5000));
    expect(live.session.assistance).toEqual(["hint"]);
  });

  it.each([
    ["I carry, right?", "Okay, take your time."], ["I add the ones first?", "Okay, what's your next step?"], ["I carry, right?", "Uh-huh, go on."], ["Am I all done after I do the first part?", "No."],
    ["I'm all done after I find the last digit?", "No."], ["I just do the first part then stop now?", "No."], ["Do I carry?", "Sure."], ["Do I carry?", "Correct."],
  ])("counts an answer to a question about the method as help: %s %s", async (child, maya) => {
    const { live } = await lesson("add-27-39");
    live.hear(child);
    live.say(maya);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual(["hint"]);
  });

  it.each([["Can you hear me?", "Yes, I can hear you."], ["Hi Maya!", "Hi, good to meet you."], ["Can I go to the bathroom?", "Sure, take your time."], ["Okay, let me think.", "Okay, take your time."], ["Can you say that again?", "Sure, what is 27 plus 39?"]])("keeps credit after small talk: %s %s", async (child, maya) => {
    const { live } = await lesson("add-27-39");
    live.hear(child);
    live.say(maya);
    live.replied();
    live.hear("66");
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["I carried 6 and wrote 1.", "I added 7 and 9 and got 15.", "I carried 1 to the ones.", "20 and 30 is 60, then I added the ones.", "I subtracted them.", "I forgot to carry the 1."])("keeps solving alone when the child's own steps before the answer were wrong: %s", async (why) => {
    for (const waits of [false, true]) {
      const { live } = await lesson("add-27-39");
      live.hear(why);
      if (waits) { live.say("Take your time."); live.replied(); }
      live.hear("So I got 66.");
      expect(live.session.solved).toBe("child");
      expect(live.session.assistance).toEqual([]);
    }
  });

  it.each([
    "7 plus 9 is 16.", "I'm doing 27 plus 5 first, that's 32.", "7 plus 9 is 16, I carried the 1 and 1 plus 2 plus 3 is 6.", "I wrote 6 and carried the 1.", "I took 1 from 27 to make 40.", "I'm on question 5.", "For number 3 I got 66.", "I'm counting on from 39.",
    "I wrote it down.", "20 plus 30 is 50, plus 10 is 60.", "39 and 1 more is 40.", "It's 5 o'clock.", "I'm 8.", "I put 7 and 9 together and got 16.", "I wrote 27 and 39.", "16 is 7 plus 9.", "The ones are 7 and 9.", "I had 16 for the ones.", "I put the 1 on top of the tens.", "I carried 10 ones to the tens.", "Do I multiply?",
  ])("keeps solving alone when what came before the answer is true, or not about the math: %s", async (why) => {
    const { live } = await lesson("add-27-39");
    live.hear(why);
    live.hear("66");
    expect(live.session.solved).toBe("child");
    expect(live.session.assistance).toEqual([]);
  });

  it.each(["I carried 6 and wrote 1.", "I added 7 and 9 and got 15", "I wrote 6 in the hundreds and carried 1.", "I know 7 plus 9 is 15.", "Can we do one more?", "That was an easy one.", "I got 7 plus 9 is 16 and carried the 1.", "I wrote 6 and carried 1.", "Is there another one?"])("keeps solving alone after: %s", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.hear(line);
    expect(live.session.solved).toBe("child");
    expect(live.session.assistance).toEqual([]);
  });

  it.each([
    ["add-27-39", "66", "30 plus 39 is 69, take away 3 is 66."], ["add-27-39", "66", "7 and 9 is 16 and 20 and 30 is 50."], ["add-27-39", "66", "I took 1 off 27 and added it to 39."], ["subtract-52-28", "24", "52 minus 20 is 32, minus 8 is 24."],
    ["subtract-52-28", "24", "28 plus 2 is 30 and 22 more is 52."], ["subtract-52-28", "24", "I took 28 away from 52."], ["subtract-52-28", "24", "I counted up from 28."],
  ] as const)("keeps a question solved when the child explains the answer: %s %s %s", async (id, answer, why) => {
    const { live } = await lesson(id);
    live.hear(answer);
    live.say("Yes, that's right. How did you get that?");
    live.replied();
    live.hear(why);
    expect(live.session.solved).toBe("child");
    expect(kindsOf(live).filter((x) => x === "right" || x === "wrong_answer")).toEqual(["right"]);
    live.close("maya_closed");
    expect(live.session.outcome).toMatchObject({ reason: "solved" });
  });

  it.each(["No wait, 20 and 30 is 50 and 6 is 56.", "27 plus 39 is 56.", "It's 56 because 7 and 9 is 16.", "56", "Actually 20 and 30 is 50.", "My answer is 56. Seven plus nine is sixteen.", "It's 56, I carried the 1.", "I got 56, 7 plus 9 is 16.", "I get 56, that's 50 and 6."])("does not keep a question solved when the child changes the answer: %s", async (then) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("How did you get that?");
    live.replied();
    live.hear(then);
    expect(live.session.solved).toBeNull();
  });

  it.each(["I added 8 and 5 and got 13", "I added 8 and 5 and got 12", "I carried 3 and wrote 1", "I got 20 and then 3 more.", "It was easy!", "Thanks!"])("keeps fresh credit when the child then explains it, right or wrong: %s", async (why) => {
    for (const praised of [true, false]) {
      const { live, fresh } = await offered();
      live.hear("23");
      if (praised) { live.say("Yes, 23!"); live.replied(); }
      live.hear(why);
      expect(fresh()).toEqual(["fresh_right"]);
    }
  });

  it.each(["No, 22.", "So it's 22.", "My answer is 20, I carried the one.", "18 plus 5 is 22.", "My mom said so.", "Mom!"])("takes back fresh credit when the child goes on with another answer, or someone else's: %s", async (then) => {
    const { live, fresh } = await offered();
    live.hear("23");
    live.hear(then);
    expect(fresh()).toEqual([]);
  });

  it("gives both readings of an unclear dash for the fresh question", async () => {
    const { live, fresh } = await offered();
    expect(live.hear("It's thirty -six").notes.join(" ")).toContain("36 in their words can also mean 30 minus 6");
    expect(fresh()).toEqual([]);
  });
});
