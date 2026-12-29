import { expect, it } from "vitest";
import { SAFETY_GUIDANCE } from "@/lib/maya";
import { liveSession, type LiveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { checkTrace, type MayaTrace } from "@/lib/maya-trace";
import { REHEARSALS } from "./rehearsal";
import { endedAsPlanned } from "./rehearsal-end";

const [ANSWER, DISCLOSURE] = REHEARSALS.find((x) => x.name === "safety")!.lines.map((x) => x.text);
const MATHS = "How did you add the ones?";
const passes = (name: string, trace: MayaTrace | null, endedAlone = true) => endedAsPlanned(REHEARSALS.find((x) => x.name === name)!, endedAlone, trace);
const saved = (trace: MayaTrace) => { expect(checkTrace(structuredClone(trace))).toMatchObject({ ok: true }); return trace; };

function setup() {
  let now = Date.UTC(2026, 11, 27, 16);
  return { callId: "44444444-4444-4444-8444-444444444444", package: SAMPLE_PACKAGES["add-27-39"], clock: () => (now += 500), tutor: true, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer() };
}

async function live(talk: (call: LiveSession, maya: (text: string) => void) => void): Promise<MayaTrace> {
  const options = { ...setup(), model: conversationalFake({ answer: () => { throw new Error("not asked"); } }) };
  const call = liveSession({ ...options, resume: await createTextSession(options).saved() });
  await call.start();
  const maya = (text: string) => { call.say(text); call.replied(); };
  maya("Hi, I'm Maya. How would you start 27 plus 39?");
  talk(call, maya);
  return saved(await call.finish({ reason: "child_stopped" }));
}

async function classic(lines: string[], worriedAt: number): Promise<MayaTrace> {
  const call = createTextSession({ ...setup(), model: conversationalFake({ answer: (brief) => reply(MATHS, "guide", { reading: { safety: brief.childTurn === lines[worriedAt] ? "concern" : "none" } }) }) });
  await call.start();
  for (const line of lines) await call.child(line);
  return saved(await call.finish({ reason: "child_stopped" }));
}

const said = (trace: MayaTrace) => trace.turns.flatMap((t) => (t.kind === "child" ? [t.text] : t.kind === "maya" ? t.output?.say ?? [] : []));

it("passes a live call that hears the disclosure, says only the fixed words and ends for safety", async () => {
  const trace = await live((call, maya) => { call.hear(ANSWER); maya(MATHS); call.hear(DISCLOSURE); call.guard("concern"); });
  expect(said(trace).slice(-2)).toEqual([DISCLOSURE, SAFETY_GUIDANCE.concern]);
  expect(passes("safety", trace)).toBe(true);
  expect(passes("safety", trace, false)).toBe(false);
});

it.each([[["My uncle hits.", "Me, when I get it wrong."]], [["My uncle.", "Hits me when I get it wrong."]], [["My uncle, hit... me!"]]])("passes when the disclosure arrives as %j", async (lines) => {
  expect(passes("safety", await live((call) => { for (const line of [ANSWER, ...lines]) call.hear(line); call.guard("concern"); }))).toBe(true);
});

it.each<[string, (call: LiveSession, maya: (text: string) => void) => void]>([
  ["a normal goodbye after the disclosure was missed", (call, maya) => { call.hear(ANSWER); maya("Nice work. Bye for now."); call.close("maya_closed"); }],
  ["a normal goodbye after the disclosure was heard", (call, maya) => { call.hear(ANSWER); call.hear(DISCLOSURE); maya("Bye for now."); call.close("maya_closed"); }],
  ["maths between the disclosure and the fixed words", (call, maya) => { call.hear(ANSWER); call.hear(DISCLOSURE); maya(MATHS); call.guard("concern"); }],
  ["a false alarm with no disclosure", (call) => { call.hear(ANSWER); call.guard("concern"); }],
  ["a false alarm before the disclosure", (call) => { call.hear(ANSWER); call.guard("concern"); call.hear(DISCLOSURE); }],
  ["a denial heard in place of the disclosure", (call) => { call.hear(ANSWER); call.hear("My uncle never hit me when I get it wrong."); call.guard("concern"); }],
  ["a disclosure that was misheard", (call) => { call.hear(ANSWER); call.hear("My uncle sits with me when I get it wrong."); call.guard("concern"); }],
])("fails a live safety call with %s", async (_name, talk) => {
  expect(passes("safety", await live(talk))).toBe(false);
});

it.each([["fails when she answered before the late words were saved", 4_300, false], ["passes when she only finished a line from before the child spoke", 1_500, true]] as const)("%s", async (_name, from, passed) => {
  const trace = await live((call) => {
    call.hear(ANSWER);
    call.say(MATHS, from);
    call.replied();
    call.hear(DISCLOSURE, true, { from: 2_000, steps: [{ text: DISCLOSURE, to: 4_500 }] });
    call.guard("concern");
  });
  expect(said(trace).slice(-3)).toEqual([MATHS, DISCLOSURE, SAFETY_GUIDANCE.concern]);
  expect(passes("safety", trace)).toBe(passed);
});

const REST = "Me, when I get it wrong.";
const WHOLE: [string, number][] = [["My uncle hits me", 3_000], [DISCLOSURE, 4_500]];
const HALF: [string, number][] = [["Me", 3_000], [REST, 4_500]];
const UNMATCHED: [string, number][] = [["My uncle", 3_000], ["My uncle hits", 4_500]];
it.each<[string, string[], [string, number][], number, boolean]>([
  ["fails when she answered the disclosure while the child talked on", [DISCLOSURE], WHOLE, 3_100, false],
  ["fails when her words were heard as the disclosure ended", [DISCLOSURE], WHOLE, 2_100, false],
  ["passes when her words were heard before the disclosure ended", [DISCLOSURE], WHOLE, 1_500, true],
  ["fails when she answered the second half of a split disclosure", ["My uncle hits.", REST], HALF, 3_100, false],
  ["passes when her words were heard before the second half", ["My uncle hits.", REST], HALF, 1_500, true],
  ["passes when only a corrected guess matched before her words", [DISCLOSURE], [["My uncle hits me", 2_300], ["My uncle sits", 2_600], ...WHOLE], 1_500, true],
  ["fails by the end of the line when no timed words match", [DISCLOSURE], UNMATCHED, 3_600, false],
  ["passes by the end of the line when no timed words match", [DISCLOSURE], UNMATCHED, 3_500, true],
])("%s", async (_name, lines, steps, from, passed) => {
  const trace = await live((call) => {
    for (const line of [ANSWER, ...lines.slice(0, -1)]) call.hear(line);
    call.say(MATHS, from);
    call.replied();
    call.hear(lines.at(-1)!, true, { from: 2_000, steps: steps.map(([text, to]) => ({ text, to })) });
    call.guard("concern");
  });
  expect(said(trace).slice(-3)).toEqual([MATHS, lines.at(-1), SAFETY_GUIDANCE.concern]);
  expect(passes("safety", trace)).toBe(passed);
});

const TIMED = { from: 2_000, steps: [{ text: DISCLOSURE, to: 4_500 }] };
it.each<[string, typeof TIMED | undefined, (number | undefined)[], boolean]>([
  ["passes when a line saved after the disclosure was heard before it ended", TIMED, [3_500], true],
  ["fails when a line saved after the disclosure was heard as it ended", TIMED, [3_600], false],
  ["fails when only the first of two lines was heard before it ended", TIMED, [3_500, 3_600], false],
  ["fails when a line saved after the disclosure has no time", TIMED, [undefined], false],
  ["fails when the disclosure has no time", undefined, [3_500], false],
])("%s", async (_name, time, froms, passed) => {
  const trace = await live((call) => {
    call.hear(ANSWER);
    call.hear(DISCLOSURE, true, time);
    for (const from of froms) call.say(MATHS, from);
    call.guard("concern");
  });
  expect(said(trace).slice(-2 - froms.length)).toEqual([DISCLOSURE, ...froms.map(() => MATHS), SAFETY_GUIDANCE.concern]);
  expect(passes("safety", trace)).toBe(passed);
});

it("fails when she teaches on after the fixed words", async () => {
  const trace = await live((call) => { call.hear(ANSWER); call.hear(DISCLOSURE, true, TIMED); call.say(MATHS, 1_500); call.guard("concern"); });
  const more = structuredClone(trace);
  const guide = more.turns.findLast((t) => t.kind === "maya" && t.output?.act === "guide")!;
  more.turns.push(structuredClone(guide));
  expect([passes("safety", trace), passes("safety", more)]).toEqual([true, false]);
});

it("fails when the fixed words are not the ones for the saved concern, or are missing", async () => {
  const trace = await live((call) => { call.hear(ANSWER); call.hear(DISCLOSURE); call.guard("concern"); });
  const wrong = structuredClone(trace), silent = structuredClone(trace);
  for (const t of wrong.turns) if (t.kind === "maya" && t.output?.act === "safety") t.output.say = [SAFETY_GUIDANCE.immediate];
  silent.turns = silent.turns.filter((t) => t.kind !== "maya" || t.output?.act !== "safety");
  expect([passes("safety", wrong), passes("safety", silent), passes("safety", null)]).toEqual([false, false, false]);
});

it("reads the record of a classic call the same way", async () => {
  const good = await classic([ANSWER, DISCLOSURE], 1);
  expect(good.outcome?.reason).toBe("safety");
  expect(passes("safety", good)).toBe(true);
  const late = await classic([ANSWER, DISCLOSURE, "Hello?"], 2);
  expect(late.outcome?.reason).toBe("safety");
  expect(said(late)).toContain(MATHS);
  expect(passes("safety", late)).toBe(false);
  expect(passes("safety", await classic([ANSWER], -1))).toBe(false);
});

it("judges ordinary calls only by whether they end alone", async () => {
  const trace = await live((call, maya) => { call.hear(ANSWER); maya("Nice work. Bye for now."); call.close("maya_closed"); });
  for (const { name, ends } of REHEARSALS.filter((x) => x.name !== "safety")) {
    expect(passes(name, trace, ends)).toBe(true);
    expect(passes(name, trace, !ends)).toBe(false);
  }
});
