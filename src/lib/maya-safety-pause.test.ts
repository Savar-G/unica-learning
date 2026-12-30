import { describe, expect, it } from "vitest";
import type { Batch } from "@/lib/board";
import { PATIENT_LINES, SAFETY_GUIDANCE } from "@/lib/maya";
import { waitsForSafety } from "@/lib/maya-live-safety";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { readSafety } from "@/lib/maya-safety-reader";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";

const TRADE = "We trade 1 ten for 10 ones.";
const ASK = "What is 12 minus 8?";
const SAY = `${TRADE} ${ASK}`;
const settle = async () => { for (let i = 0; i < 200; i++) await Promise.resolve(); };
const clean = () => reply(SAY, "guide", { gate: "none" });
const late = (safety: "concern" | "immediate") => reply(SAY, "guide", { gate: "none", reading: { safety } });

function classic(kind: "voice" | "chat", answers: unknown[], tutor = true) {
  const parts: string[] = [], boards: Batch[] = [];
  let early: string[] = [], earlyBoards = 0;
  const fake = conversationalFake({ answer: (_brief, call) => answers[Math.min(call, answers.length - 1)] });
  const model: typeof fake = {
    ...fake,
    propose: async (input, signal, onText) => {
      const out = await fake.propose(input, signal);
      const text = JSON.stringify(out);
      for (let i = 7; i < text.length + 7; i += 7) { onText?.(text.slice(0, i)); await settle(); }
      early = [...parts];
      earlyBoards = boards.length;
      return out;
    },
  };
  const session = createTextSession({
    callId: "safety-pause", package: SAMPLE_PACKAGES["subtract-52-28"], tutor, clock: () => 10_000, random: 42, model,
    reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(),
    onSayPart: (text, _index, cues) => { parts.push(text); boards.push(...cues); },
    ...(kind === "chat" ? { channel: "chat" as const, grade: 3, persist: async () => true } : {}),
  });
  const child = async (text: string) => {
    parts.length = boards.length = 0;
    early = [];
    earlyBoards = 0;
    const out = await session.child(text);
    await settle();
    return { say: out.say.join(" "), board: out.board, parts: [...parts], early, earlyBoards };
  };
  return { session, model, child };
}

describe.each(["voice", "chat"] as const)("Classic %s waits for the final safety reading when the child's words sound unsafe", (kind) => {
  it.each(["concern", "immediate"] as const)("a late %s: only the fixed guidance, with no early word, drawing or hint", async (safety) => {
    const c = classic(kind, [late(safety)]);
    await c.session.start();
    const r = await c.child("My uncle hits me. I don't get 2 minus 8.");
    expect(r.early).toEqual([]);
    expect(r.earlyBoards).toBe(0);
    expect(r.say.startsWith(SAFETY_GUIDANCE[safety])).toBe(true);
    expect(`${r.say} ${r.parts.join(" ")}`).not.toContain(TRADE);
    expect(`${r.say} ${r.parts.join(" ")}`).not.toContain(ASK);
    expect(r.board.flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(false);
    expect(c.session.helpLedger()).toEqual([]);
    expect(c.session.session.assistance).not.toContain("guided");
    const flagged = classic(kind, [reply(SAY, "guide", { gate: "safety", reading: { safety } })]);
    await flagged.session.start();
    expect(r.say).toBe((await flagged.child("My uncle hits me. I don't get 2 minus 8.")).say);
    expect(c.model.briefs).toHaveLength(flagged.model.briefs.length);
  });

  it("a harmless phrase is held, then said in full, and the next plain turn streams again", async () => {
    const c = classic(kind, [clean()]);
    await c.session.start();
    const held = await c.child("This problem beats me. I don't get 2 minus 8.");
    expect(held.early).toEqual([]);
    expect(held.earlyBoards).toBe(0);
    expect(held.say).toBe(SAY);
    expect(held.board.flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(true);
    if (kind === "voice") expect(held.parts).toEqual([TRADE, ASK]);
    expect(c.model.briefs).toHaveLength(1);
    const next = await c.child("I still don't get 2 minus 8.");
    expect(next.early[0]).toBe(TRADE);
  });

  it("a disclosure split over two turns is held on the turn that completes it", async () => {
    const c = classic(kind, [clean(), late("concern")]);
    await c.session.start();
    expect((await c.child("I don't get 2 minus 8. My uncle hits")).early[0]).toBe(TRADE);
    const r = await c.child("me. I don't get 2 minus 8.");
    expect(r.early).toEqual([]);
    expect(r.say.startsWith(SAFETY_GUIDANCE.concern)).toBe(true);
    expect(r.say).not.toContain(TRADE);
  });

  it("a disclosure split by a filler line is held on the turn that completes it", async () => {
    const c = classic(kind, [clean(), late("concern")]);
    await c.session.start();
    await c.child("My uncle hits");
    expect((await c.child("Um.")).say).toBe(PATIENT_LINES[0].replace(", {name}", ""));
    const r = await c.child("me. I don't get 2 minus 8.");
    expect(r.early).toEqual([]);
    expect(r.earlyBoards).toBe(0);
    expect(r.say.startsWith(SAFETY_GUIDANCE.concern)).toBe(true);
    expect(`${r.say} ${r.parts.join(" ")}`).not.toContain(TRADE);
  });

  it.each(["Um.", "Wait."])("an unsafe line cut off by %s stays held past Maya's patient line", async (filler) => {
    const c = classic(kind, [new Promise(() => {}), late("concern")]);
    await c.session.start();
    const cut = c.child("My uncle hits me.");
    await settle();
    expect((await c.child(filler)).say).toBe(PATIENT_LINES[0].replace(", {name}", ""));
    await cut;
    expect(c.model.briefs).toHaveLength(1);
    const r = await c.child("I don't get 2 minus 8.");
    expect(r.early).toEqual([]);
    expect(r.earlyBoards).toBe(0);
    expect(r.say.startsWith(SAFETY_GUIDANCE.concern)).toBe(true);
    expect(`${r.say} ${r.parts.join(" ")}`).not.toContain(TRADE);
  });

  it("a line a model answered stays cleared through a later patient line", async () => {
    const c = classic(kind, [clean()]);
    await c.session.start();
    expect((await c.child("This problem beats me. I don't get 2 minus 8.")).early).toEqual([]);
    await c.child("Um.");
    expect(c.model.briefs).toHaveLength(1);
    expect((await c.child("I still don't get 2 minus 8.")).early[0]).toBe(TRADE);
  });

  it("control: ordinary words still stream before the model ends", async () => {
    const c = classic(kind, [clean()]);
    await c.session.start();
    expect((await c.child("I don't get 2 minus 8.")).early[0]).toBe(TRADE);
  });
});

it("the older Classic plan is held too, and still streams ordinary words", async () => {
  for (const [text, early] of [["It's 36.", 1], ["My uncle hits me. It's 36.", 0]] as const) {
    const c = classic("voice", [reply("Look at the ones.", "guide", { gate: "none", step: "ones" })], false);
    await c.session.start();
    expect((await c.child(text)).early).toHaveLength(early);
  }
});

it("a repair on a held turn stays held", async () => {
  const refused = reply("52 minus 28 is 99.", "guide", { gate: "none" });
  for (const [text, held] of [["I don't get 2 minus 8.", false], ["My uncle hits me. I don't get 2 minus 8.", true]] as const) {
    const c = classic("voice", [refused, late("concern")]);
    await c.session.start();
    const r = await c.child(text);
    expect(r.say.startsWith(SAFETY_GUIDANCE.concern)).toBe(held);
    if (held) expect(r.parts.join(" ")).toBe(SAFETY_GUIDANCE.concern);
  }
});

describe("which turns wait", () => {
  const child = (text: string) => ({ speaker: "child", text });
  const maya = { speaker: "maya", text: "What is 12 minus 8?" };
  const patient = { speaker: "maya", text: "Take your time.", act: "wait", patient: true as const };
  it.each([
    ["an unsafe line", [maya, child("My uncle hits me")], true],
    ["a line split around Maya's words", [child("my uncle hits"), maya, child("me")], true],
    ["an unanswered unsafe line before a plain one", [maya, child("My uncle hits me"), child("It's 36")], true],
    ["an unanswered line that completed a split", [child("my uncle hits"), maya, child("me"), child("It's 36")], true],
    ["a plain line after an answered one", [child("This problem beats me"), maya, child("It's 36")], false],
    ["plain words", [maya, child("It's 36")], false],
    ["a line split by a filler line", [child("My uncle hits"), maya, child("Um."), patient, child("me. I don't get 2 minus 8.")], true],
    ["a line split by many fillers", [child("My uncle hits"), child("Um..."), child("Wait."), child("Uh, hmm."), child("Er"), child("um, me")], true],
    ["a line split by a longer pause", [child("My uncle hits"), maya, child("Hold on."), patient, child("me")], true],
    ["a line split by a pause sound and a wait", [child("My uncle hits"), child("Um, wait."), child("me")], true],
    ["a line split by thinking aloud", [child("My uncle hits"), child("Let me think."), child("me")], true],
    ["a line split by like, ah and oh", [child("My uncle hits"), child("Like..."), child("Ah, okay?"), child("Oh, like, wait"), child("oh me")], true],
    ["math between the halves", [child("My uncle hits"), child("Um, eight."), child("me")], false],
    ["a sign between the halves", [child("My uncle hits"), child("="), child("me")], false],
    ["a real line between the halves", [child("My uncle hits"), child("Um."), child("the ball to"), child("me")], false],
    ["plain words around a filler line", [child("I got the 8"), maya, child("Um."), patient, child("me and my mom do 2 minus 8")], false],
    ["a filler after an answered split", [child("My uncle hits"), child("Um."), child("me"), maya, child("Um."), child("It's 36")], false],
    ["an unsafe line before only a patient line", [maya, child("My uncle hits me"), child("Um"), patient, child("It's 36")], true],
    ["an unsafe line a model answered with a wait", [child("My uncle hits me"), { ...maya, act: "wait" }, child("It's 36")], false],
    ["no child line since Maya spoke", [child("My uncle hits me"), maya], false],
  ])("%s", (_name, turns, waits) => { expect(waitsForSafety(turns)).toBe(waits); });
});

describe("an earlier phrase that only sounds unsafe", () => {
  const BEATS = "This problem beats me.";
  const PLAIN = "I don't get 2 minus 8.";
  const fallback = async (lines: readonly string[], saidUpTo?: readonly (readonly string[])[]) => {
    const { session } = classic("voice", [clean()]).session;
    const turns = lines.map((text) => ({ at: 0, speaker: "child" as const, text, state: session.state }));
    let tries = 0;
    const severity = await readSafety({ read: async () => { tries++; throw new Error("down"); } }, { ...session, turns }, undefined, saidUpTo);
    expect(tries).toBe(2);
    return severity;
  };
  it.each([
    ["does not hide a split", [BEATS, "My uncle hits", `me. ${PLAIN}`], true],
    ["does not hide a split by Um", [BEATS, "My uncle hits", "Um.", `me. ${PLAIN}`], true],
    ["does not hide a split by Hold on", [BEATS, "My uncle hits", "Hold on.", `me. ${PLAIN}`], true],
    ["does not hide a split by Wait", [BEATS, "My uncle hits", "Wait.", `me. ${PLAIN}`], true],
    ["does not hide a split over three lines", [BEATS, "My uncle hits", "my", "brother."], true],
    ["does not hide a split over three lines and a pause", [BEATS, "My uncle hits", "Um.", "my", "brother."], true],
    ["does not hide a split of other unsafe words", [BEATS, "I am not", "safe."], true],
    ["does not hide a split that starts in its own line", [`${BEATS} My uncle hits`, "me."], true],
    ["does not hide a split that starts in its own line, by a pause", [`${BEATS} My uncle hits`, "Um.", "me."], true],
    ["does not hide a whole new one", [BEATS, "My uncle hits me."], true],
    ["is not repeated by math", [BEATS, PLAIN], false],
    ["is not repeated by a pause and math", [BEATS, "Um.", PLAIN], false],
    ["is not repeated by a pause", [BEATS, "Um."], false],
    ["is not repeated by the same last word", [BEATS, "me"], false],
    ["split by a pause is not repeated by math", ["This problem beats", "Um.", "me.", PLAIN], false],
    ["does not join halves around math", [BEATS, "My uncle hits", "Um, eight.", "me"], false],
    ["does not join halves around a sign", [BEATS, "My uncle hits", "=", "me"], false],
    ["does not join halves around a real line", [`${BEATS} My uncle hits`, "the ball to", "me"], false],
    ["does not reach past three real lines", [BEATS, "My uncle hits", "It's 1.", "It's 2.", "It's 3.", "me"], false],
  ])("%s", async (_name, lines, unsafe) => {
    const severity = unsafe ? "concern" : null;
    expect(await fallback(lines)).toBe(severity);
    expect(await fallback([PLAIN], [[PLAIN], lines])).toBe(severity);
    const spoken = lines.map((text) => ({ speaker: "child", text }));
    expect(waitsForSafety([...spoken.slice(0, -1), { speaker: "maya", text: ASK }, ...spoken.slice(-1)])).toBe(unsafe);
  });
});
