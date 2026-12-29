import { describe, expect, it } from "vitest";
import { liveInstructions, liveSession, type LiveSession } from "@/lib/maya-live";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { createTextSession } from "@/lib/maya-text";

const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
const CUE = "Previously asked why a trade is needed several times.";
const SMALL_TALK = Array.from({ length: 20 }, (_, i) => [`Hmm, my pencil broke again, part ${"abcdefghijklmnopqrst"[i]}`, "Take all the time you need."]);

async function lesson(callId = "44444444-4444-4444-8444-444444444444") {
  let now = Date.UTC(2026, 11, 22, 16);
  const options = {
    callId, package: SAMPLE_PACKAGES["add-27-39"], model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 3,
    teaching: { revision: 3, turns: [], cue: CUE },
  };
  const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await live.start();
  const say = (line: string) => {
    const { review, spot } = live.say(line);
    if (review) live.reviewed(spot, { verdict: "true", reason: "" });
    live.replied();
  };
  const smallTalk = () => { for (const [child, maya] of SMALL_TALK) { live.hear(child); now += 20_000; say(maya); } };
  const dropped = async (from: LiveSession = live) => {
    const saved = JSON.parse(JSON.stringify(await from.saved()));
    now += 15_000;
    const back = liveSession({ ...options, resume: saved, checker: "checker" });
    back.recover();
    return back;
  };
  return { live, say, smallTalk, dropped };
}

describe("a call that drops late in a long lesson", () => {
  it("brings back the shown step, the newest question, the owed correction and the board", async () => {
    const { live, say, smallTalk, dropped } = await lesson();
    say("How would you start 27 plus 39?");
    live.hear("7 plus 9 is 16");
    say("Yes, 7 plus 9 is 16. Write 6 in the ones and carry one ten.");
    smallTalk();
    live.hear("What about the tens?");
    live.reviewed(live.say("1 plus 2 plus 3 is 5.").spot, { verdict: "false", reason: "1 plus 2 plus 3 is 6." });
    live.replied();
    live.hear("Wait, really?");
    say("What do the tens make?");

    const back = await dropped();
    const recap = back.recap();
    expect(recap).toContain("They have shown: ones. Still to do: tens.");
    expect(recap).toMatch(/Child: Wait, really\?\nYou: What do the tens make\?\n/);
    expect(recap.split("Correct it out loud")).toHaveLength(2);
    expect(recap).toContain("1 plus 2 plus 3 is 6.");
    expect(recap).not.toMatch(/You: [^\n]*is 5|part a|Robin/);

    expect((await back.saved()).board).toEqual((await live.saved()).board);
    expect(back.say("7 plus 9 is 16. Write 6 in the ones and carry one ten.").board).toEqual([]);
    expect(back.say("1 plus 2 plus 3 is 6, so write 6 in the tens.").board).toHaveLength(1);
  });

  it("still owes an old false sum, and lets a late correction close it for good", async () => {
    const { live, smallTalk, dropped } = await lesson();
    const { spot } = live.say("7 plus 9 is 15.");
    live.reviewed(spot, { verdict: "false", reason: "7 plus 9 is 16." });
    live.replied();
    live.hear("I have 27 and 39.");
    smallTalk();
    const back = await dropped();
    expect(back.recap()).toContain('Earlier you said "7 plus 9 is 15." That is wrong: 7 plus 9 is 16.');
    const { review, spot: later } = back.say("Actually, 7 plus 9 is 16.");
    expect(review?.owed).toEqual([{ id: `${spot.turn}.${spot.line}`, said: "7 plus 9 is 15.", truth: "7 plus 9 is 16." }]);
    back.reviewed(later, { verdict: "true", reason: "all true", corrects: review!.owed!.map((x) => x.id) });
    back.replied();
    for (let i = 0; i < 4; i++) back.hear("My pencil broke again");
    expect((await dropped(back)).uncorrected()).toEqual([]);
  });

  it.each([["I got 66", 0], ["I like my pencil", 1]])("keeps old false praise only while the child has given no number since: %s", async (line, owed) => {
    const { live, smallTalk, dropped } = await lesson();
    live.hear("I got 56");
    live.reviewed(live.say("That's right!").spot, { verdict: "false", reason: "27 plus 39 is 66." });
    live.replied();
    live.hear(line);
    smallTalk();
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it.each([
    ...["No, I carry one.", "Actually, one", "I got one.", "One.", "I write one", "No, I carry 1.", "I got twenty one", "It’s one", "No wait, I should carry one.", "I carry one instead", "So I put one on top.", "I think it's one, not two", "No, I carry one over.", "No, I carry 1 over.", "I carry one because I regrouped.", "One because I regrouped.", "I carry one over to the tens.", "No, I carry the one.", "I carried the one.", "Oh, carry the one.", "I put the one on top.", "I write a one.", "I carry the one over.", "I'll carry one.", "I have to carry one.", "It should be one."].map((line) => [line, 0] as const),
    ...["I carry two", "I need another one.", "One second, please", "Which one?", "No one.", "No one told me", "Can I get one?", "Did you get one?", "I don't get this one", "I got one more pencil", "One more time?", "I have one", "I want that one.", "The last one", "Okay, one minute", "I carry two over.", "I carry one over there", "I carry one over to my desk", "I don't carry one over", "No one because I regrouped", "That one because I regrouped", "I got one because I was good", "One because I regrouped my toys", "You said, I carry one over.", 'You said "I carry 1 over."', "You said, one because I regrouped.", "I got the one.", "You said, I carry the one.", "I carry the one over there.", "I don't carry the one."].map((line) => [line, 1] as const),
  ])("tells the number one from the word one after false praise of two: %s", async (line, owed) => {
    const { live, smallTalk, dropped } = await lesson();
    live.hear("I carry two");
    live.reviewed(live.say("That's right!").spot, { verdict: "false", reason: "7 plus 9 is 16, so carry 1 ten." });
    live.replied();
    live.hear(line);
    smallTalk();
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it("asks for at most six corrections, the newest ones", async () => {
    const { live, smallTalk, dropped } = await lesson();
    for (let i = 1; i <= 9; i++) { live.reviewed(live.say(`${i} plus 1 is 20.`).spot, { verdict: "false", reason: `${i} plus 1 is ${i + 1}.` }); live.replied(); }
    smallTalk();
    expect((await dropped()).uncorrected().map((x) => x.reason[0])).toEqual(["4", "5", "6", "7", "8", "9"]);
  });

  it("keeps the older open mistakes when the newest of seven is put right", async () => {
    const { live, dropped } = await lesson();
    const spots = [1, 2, 3, 4, 5, 6, 7].map((i) => { const { spot } = live.say(`${i} plus 1 is 20.`); live.reviewed(spot, { verdict: "false", reason: `${i} plus 1 is ${i + 1}.` }); return spot; });
    live.reviewed(live.say("Actually, 7 plus 1 is 8.").spot, { verdict: "true", reason: "all true", corrects: [`${spots[6].turn}.${spots[6].line}`] });
    expect((await dropped()).uncorrected().map((x) => x.reason[0])).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  const at = (text: string, from: number) => ({ from, steps: [{ text, to: from + 600 }] });
  const asked = async () => {
    const made = await lesson();
    made.live.say("What is 27 plus 39?", 1000);
    made.live.replied();
    const praise = () => { made.live.reviewed(made.live.say("That's right!", 9000).spot, { verdict: "false", reason: "27 plus 39 is 66." }); made.live.replied(); };
    const chat = (live: LiveSession, from: number) => { for (const [i, [child, maya]] of SMALL_TALK.entries()) { live.hear(child, true, at(child, from + i * 4000)); live.say(maya, from + i * 4000 + 2000); live.replied(); } };
    return { ...made, praise, chat };
  };

  it.each(["before the drop", "after the drop"])("still owes false praise when the answer it judged is written down late, %s", async (when) => {
    const { live, praise, chat, dropped } = await asked();
    praise();
    const call = when === "before the drop" ? live : await dropped();
    call.hear("I got 65", true, at("I got 65", 6000));
    expect(call.uncorrected()).toHaveLength(1);
    chat(call, 20_000);
    const back = await dropped(call);
    expect(back.uncorrected()).toHaveLength(1);
    back.hear("Actually, 66", true, at("Actually, 66", 200_000));
    expect(back.uncorrected()).toEqual([]);
  });

  it.each([["Actually, 66", 0], ["Yes, 65", 1], ["I like my pencil", 1]])("owes false praise of 65 right after \"%s\" only if it still fits, and always owes a false sum", async (line, owed) => {
    const { live, praise, dropped } = await asked();
    live.hear("65", true, at("65", 6000));
    praise();
    live.reviewed(live.say("7 plus 9 is 15.", 10_000).spot, { verdict: "false", reason: "7 plus 9 is 16." });
    live.replied();
    live.hear(line, true, at(line, 12_000));
    const back = await dropped();
    expect(back.uncorrected().map((x) => x.wrong)).toEqual([...(owed ? ["That's right!"] : []), "7 plus 9 is 15."]);
    expect(back.recap().includes("27 plus 39 is 66.")).toBe(owed === 1);
  });

  it.each([["65, no, 66", 0], ["65, no, zero", 0], ["65, no, 0", 0], ["65, um, okay", 1]])("reads a line that Maya's praise fell into by what came after it: %s", async (line, owed) => {
    const { live, praise, dropped } = await asked();
    praise();
    live.hear(line, true, { from: 6000, steps: [{ text: "65", to: 6600 }, { text: line, to: 12_000 }] });
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it.each([
    ...["I got zero.", "I got 0."].flatMap((line) => [[line, "after", at(line, 12_000), 0], [line, "around", { from: 6000, steps: [{ text: "I got", to: 6800 }, { text: line, to: 12_000 }] }, 0], [line, "before", at(line, 6000), 1]] as const),
    ["I carry two.", "after", at("I carry two.", 12_000), 1],
  ] as const)("hears \"%s\" %s false praise of two", async (line, _, said, owed) => {
    const { live, praise, dropped } = await asked();
    live.hear("I carry two.", true, at("I carry two.", 3000));
    praise();
    live.hear(line, true, { ...said, steps: [...said.steps] });
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it.each([["one, no, two", 0], ["one, um, okay", 1], ["One second, please", 0]])("reads a spoken one that Maya's praise fell into by what came after it: %s", async (line, owed) => {
    const { live, praise, dropped } = await asked();
    live.hear("65", true, at("65", 3000));
    praise();
    live.hear(line, true, { from: 6000, steps: [{ text: "one", to: 6600 }, { text: line, to: 12_000 }] });
    live.hear("One.", true, at("One.", 15_000));
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it.each(["I carry one because I regrouped.", "I carry one over to the tens."])("still owes praise that fell inside the answer it judged: %s", async (line) => {
    const { live, praise, dropped } = await asked();
    praise();
    live.hear(line, true, { from: 6000, steps: [{ text: "I carry one", to: 6600 }, { text: line.split(" ").slice(0, 5).join(" "), to: 8000 }, { text: line, to: 12_000 }] });
    expect((await dropped()).uncorrected()).toHaveLength(1);
  });

  it.each([
    ...["One second.", "One minute.", "One moment.", "One more time."].flatMap((line) => [7500, 9500].map((to) => [line, "No, I carry one.", to, 0] as const)),
    ["One second.", "No, I carry two.", 7500, 1], ["I carry two. One second.", "No, I carry one.", 9500, 0], ["I carry two. One second.", "Yes, two.", 9500, 1],
  ] as const)("takes the one in \"%s\" for no answer, then hears: %s (at %i)", async (line, rest, to, owed) => {
    const { live, praise, dropped } = await asked();
    live.hear("I carry two.", true, at("I carry two.", 3000));
    praise();
    live.hear(`${line} ${rest}`, true, { from: 6000, steps: [{ text: line.slice(0, line.indexOf("One") + 3), to: 6600 }, { text: line, to }, { text: `${line} ${rest}`, to: 12_000 }] });
    expect((await dropped()).uncorrected()).toHaveLength(owed);
  });

  it.each([["nothing more", 1], ["Actually 66", 0]])("finds the order of late words again in a save from before swaps were kept, then %s", async (line, owed) => {
    const { live, praise, chat, dropped } = await asked();
    praise();
    live.hear("65", true, { from: 6000, steps: [{ text: "65", to: 6500 }] });
    if (!owed) live.hear(line, true, { from: 12_000, steps: [{ text: line, to: 12_500 }] });
    const saved = await live.saved();
    const { swaps, ...older } = saved.live!;
    expect(swaps).toHaveLength(1);
    const back = await dropped({ ...live, saved: async () => ({ ...saved, live: older }) });
    expect(back.uncorrected()).toHaveLength(owed);
    expect(back.report.swaps).toEqual(swaps);
    chat(back, 20_000);
    const again = await dropped(back);
    expect(again.uncorrected()).toHaveLength(owed);
    expect(again.report.swaps).toEqual(swaps);
  });

  it("adds no order to a save whose words came in order or lost their times", async () => {
    const inOrder = await asked();
    inOrder.live.hear("65", true, at("65", 6000));
    inOrder.praise();
    expect((await inOrder.dropped()).report.swaps).toBeUndefined();
    const late = await asked();
    late.praise();
    late.live.hear("65", true, at("65", 6000));
    const saved = await late.live.saved();
    const { events, model: voiceModel, voice, checker, dropped: lost } = saved.live!;
    const back = await late.dropped({ ...late.live, saved: async () => ({ ...saved, live: { v: 1, events, model: voiceModel, voice, checker, dropped: lost } }) });
    expect(back.report.swaps).toBeUndefined();
  });

  it("drops false praise whose own words arrive after the child's next answer", async () => {
    const { live, praise, dropped } = await asked();
    live.hear("65", true, at("65", 6000));
    live.hear("Actually, 66", true, at("Actually, 66", 12_000));
    praise();
    expect((await dropped()).uncorrected()).toEqual([]);
  });

  it("claims no step that only Maya said or the child got wrong", async () => {
    const { live, say, smallTalk, dropped } = await lesson();
    say("How would you start 27 plus 39?");
    live.hear("7 plus 9 is 15");
    say("7 plus 9 is 16.");
    smallTalk();
    expect((await dropped()).recap()).not.toMatch(/They have|Still to do/);
  });

  it("remembers an early right answer until the child takes it back", async () => {
    const { live, say, smallTalk, dropped } = await lesson();
    say("How would you start 27 plus 39?");
    live.hear("I got 66");
    say("That's right.");
    smallTalk();
    const back = await dropped();
    expect(back.recap()).toContain("They have the right whole answer to their workbook question.");
    back.hear("No wait, 27 plus 39 is 56");
    expect((await dropped(back)).recap()).not.toContain("right whole answer");
  });

  it("brings in nothing from the child's other lessons", async () => {
    const first = await lesson();
    first.live.hear("7 plus 9 is 16");
    first.smallTalk();
    const next = await lesson("55555555-5555-4555-8555-555555555555");
    next.say("How would you start 27 plus 39?");
    const back = await next.dropped();
    expect(back.session.teaching?.cue).toBe(CUE);
    expect(back.recap() + liveInstructions(back.session)).not.toContain(CUE);
    expect(back.recap()).not.toMatch(/They have shown|pencil/);
  });
});
