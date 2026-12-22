import { describe, expect, it } from "vitest";
import { createTextSession } from "@/lib/maya-text";
import { liveInstructions, liveReady, liveSession } from "@/lib/maya-live";
import { liveSummary } from "@/lib/maya-live-report";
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

  it("does not hand the maths check a verdict the code does not have", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six");
    live.hear("Seven plus nine is sixteen, so I wrote the");
    live.hear("six");
    expect(live.say("Right, write the 6 in the ones and carry the 1.").review?.childAnswer ?? null).toBeNull();
    live.replied();
    live.hear("The answer is 76");
    expect(live.say("Yes, 76 is right.").review?.childAnswer?.verdict).toBe("wrong");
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

  it("does not treat a question about the child's own number as wrong math", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six.");
    expect(live.say("Fifty-six How did you add them?").review).toBeNull();
    expect(live.say("How did you get to 56?").review).toBeNull();
    for (const claim of ["So it's 56, what next?", "56 is right, isn't it?", "Yes, fifty-six?", "How did you get 57?", "7 plus 9 makes 56?", "57.", "56!"]) expect(live.say(claim).review, claim).not.toBeNull();
  });

  it.each([["I got sixty", "-six."], ["I got sixty.", "six"], ["It's sixty", "- six"]])("reads a number the speech-to-text cut in two as one: %s %s", async (first, second) => {
    const { live } = await lesson("add-27-39");
    live.hear(first);
    live.hear(second);
    expect(live.session.solved).toBe("child");
    expect(live.say("Nice!").review?.childAnswer?.verdict).not.toBe("wrong");
    expect(live.say("How'd you get to sixty six?").review).toBeNull();
    expect(live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : []))).toEqual([first, second]);
  });

  it("reads a line that arrives in three pieces as one before it judges Maya's praise", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six");
    live.say("How did you get 56?");
    for (const part of ["Seven plus nine is sixteen. So I", "wrote the", "six"]) live.hear(part);
    expect(live.say("Nice.").review?.childAnswer?.verdict).not.toBe("wrong");
    expect(live.say("Nice,").review).toBeNull();
    live.replied();
    live.hear("I got 56");
    expect(live.say("Nice.").review?.childAnswer?.verdict).toBe("wrong");
  });

  it("lets Maya say the child's number back, and never gives the answer away in a correction about it", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six");
    for (const echo of ["Fifty six.", "56,", "So, fifty-six."]) expect(live.say(echo).review, echo).toBeNull();
    const wrong = (sentence: string) => live.reviewed(sentence, { verdict: "false", reason: "The sum is 66." })?.ask;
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

  it.each([["Six.", null], ["-six.", "child"]] as const)("does not join an answer to Maya's question with the line before it: %s", async (second, solved) => {
    const { live } = await lesson("add-27-39");
    live.hear("I got sixty.");
    live.say("What digit goes in the ones place?");
    live.replied();
    live.hear(second);
    expect(live.session.solved).toBe(solved);
  });

  it.each(["Your answer checks out, how did you get 56?", "Correct,", "Good thinking, how did you get 56?"])("checks a verdict however it is put: %s", async (sentence) => {
    const { live } = await lesson("add-27-39");
    live.hear("I got fifty-six.");
    expect(live.say(sentence).review).not.toBeNull();
  });

  it("notes any sentence nobody could check", async () => {
    const { live } = await lesson("add-27-39");
    live.say("You carried it properly.");
    live.reviewed("You carried it properly.", { verdict: "unsure", reason: "cannot tell" });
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
    live.say("Robin, 7 plus 9 is 15.");
    const fix = live.reviewed("Robin, 7 plus 9 is 15.", { verdict: "false", reason: "Robin was told 15, but 7 + 9 is 16." })!.ask;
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

  it.each(["I got sixty six.", "66", "I think it's 66", "Maybe 66", "Sixty-six, I think", "The answer's 66", "I think it's 66 because I carried the ten"])("knows that %s is the child's right answer when it checks praise", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear(line);
    const { review } = live.say("Yes, that's right.");
    expect(live.session.solved).toBe("child");
    expect(review?.childAnswer).toEqual({ value: 66, verdict: "right", right: 66 });
    expect(review?.childFacts.join(" ")).not.toMatch(/unknown|cannot tell/);
  });

  it.each(["I don't think it's 66", "I think it's 66 or 76", "I think 66 is wrong", "My friend thinks it's 66", "I think it's 66. No wait, 76", "I think it's 56"])("does not take %s for the right answer", async (line) => {
    const { live } = await lesson("add-27-39");
    live.hear(line);
    expect(live.say("Yes, that's right.").review?.childAnswer?.verdict).not.toBe("right");
    expect(live.session.solved).toBeNull();
  });

  it("checks praise for one step against that step", async () => {
    const { live } = await lesson("add-27-39");
    live.say("What is 7 plus 9?");
    live.replied();
    live.hear("It's 16");
    expect(live.say("Yes, that's right.").review?.childAnswer).toMatchObject({ value: 16, verdict: "right" });
  });

  it.each([["23", "right"], ["22", "wrong"]])("checks praise for %s against the fresh question", async (said, verdict) => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66. Want to try 18 plus 5?");
    live.replied();
    live.hear(said);
    expect(live.say("That's right!").review).toMatchObject({ question: SAMPLE_PACKAGES["add-27-39"].easierExample!.text, answer: 23, childTurn: said, childAnswer: { value: Number(said), verdict, right: 23 } });
  });

  it("does not call a true step of the fresh question wrong", async () => {
    const { live } = await lesson("add-27-39");
    live.hear("66");
    live.say("Yes, 66. Want to try 18 plus 5?");
    live.replied();
    expect(live.hear("8 plus 5 is 13").notes.join(" ")).toMatch(/part of the work/);
    expect(live.say("Yes, 8 plus 5 is 13.").review?.childAnswer).toBeNull();
    live.replied();
    expect(live.hear("So it's 23").notes.join(" ")).toMatch(/23 is right/);
    live.say("Yes! How did you get it?");
    live.replied();
    expect(live.hear("8 plus 5 is 13").notes).toEqual([]);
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
    live.say("Yes, 66. Want to try 18 plus 5?");
    live.hear("22");
    live.say("How did you get that one?");
    live.say("How did you get that one?");
    live.hear("23");
    live.close("maya_closed");
    const s = liveSummary([await live.finish()]);
    expect(s.counts).toMatchObject({ fresh_offered: 1, fresh_wrong: 1, fresh_right: 0, repeat: 1 });
    expect(s.sentences).toBe(3);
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
    expect(live.reviewed("12 minus 8 is 5.", { verdict: "false", reason: "12 minus 8 is 4" })?.ask).toMatch(/Correct it out loud/);
    expect(live.reviewed("12 minus 8 is 5.", { verdict: "true", reason: "all true" })).toBeNull();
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
});
