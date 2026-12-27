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

  it("asks for at most six corrections, the newest ones", async () => {
    const { live, smallTalk, dropped } = await lesson();
    for (let i = 1; i <= 9; i++) { live.reviewed(live.say(`${i} plus 1 is 20.`).spot, { verdict: "false", reason: `${i} plus 1 is ${i + 1}.` }); live.replied(); }
    smallTalk();
    expect((await dropped()).uncorrected().map((x) => x.reason[0])).toEqual(["4", "5", "6", "7", "8", "9"]);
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
