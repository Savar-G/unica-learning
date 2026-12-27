import { describe, expect, it } from "vitest";
import { callKeyterms } from "@/lib/maya-voice";
import { compareRecognition, comparisonReport, digest, inputId, KEY, outcomeOf, recognitionInput, signTest, type ClipResult, type RecognitionResults } from "./maya-recognition-eval";

const input = recognitionInput(KEY.map((k) => ({ id: k.id, file: `${k.id}.wav`, sha256: digest(k.id), speechEndMs: 1000 })));
const script = (id: string) => KEY.find((k) => k.id === id)!.say.filter((s) => typeof s === "string").join(" ");
const clip = (id: string, text = script(id), more: Partial<ClipResult> = {}): ClipResult =>
  ({ id, sha256: digest(id), finals: text ? [{ atMs: 1400, alternatives: [{ text, confidence: 0.9 }] }] : [], costUsd: 0.001, ...more });
const run = (model: RecognitionResults["model"], changed: ClipResult[] = [], more: Partial<RecognitionResults> = {}): RecognitionResults => ({
  evidence: "fixture", model, input: inputId(input), settings: { silenceMs: 400 },
  clips: KEY.map((k) => changed.find((c) => c.id === k.id) ?? clip(k.id)), ...more,
});
const FLUX = "deepgram/flux-general-en";
const ASSEMBLY = "assemblyai/universal-3-6-pro";
const compared = (a: RecognitionResults, b: RecognitionResults) => {
  const c = compareRecognition(input, a, b);
  if (!c.ok) throw new Error(c.problems.join(" "));
  return c;
};
const refused = (a: unknown, b: unknown, from = input) => {
  const c = compareRecognition(from, a, b);
  return c.ok ? "" : c.problems.join(" ");
};
const outcome = (id: string, text: string, more?: Partial<ClipResult>) => outcomeOf(KEY.find((k) => k.id === id)!, clip(id, text, more));

describe("the synthetic clips", () => {
  it("score a perfect transcript as fully right, and most clips are wrong answers", () => {
    const c = compared(run(FLUX), run(ASSEMBLY));
    expect(c.arms.map((a) => a.outcomes["as meant"].length)).toEqual([KEY.length, KEY.length]);
    expect(c.wrongMeant).toBe(12);
    expect(c.arms.map((a) => a.wrongKept)).toEqual([12, 12]);
  });

  it("give the recognizer the same fixed hint words and no script, question or answer", () => {
    expect(input.keyterms).toEqual(callKeyterms(null));
    expect(Object.keys(input).sort()).toEqual(["clips", "keyterms", "suite"]);
    for (const c of input.clips) expect(Object.keys(c).sort()).toEqual(["file", "id", "sha256", "speechEndMs"]);
    for (const [teen, ten] of [["thirteen", "thirty"], ["fifteen", "fifty"], ["sixteen", "sixty"]]) expect(input.keyterms).toEqual(expect.arrayContaining([teen, ten]));
    expect(input.keyterms.join(" ")).not.toMatch(/\d/);
  });
});

describe("the outcome of one clip", () => {
  it.each([
    ["c01", "It's 60.", "as meant"],
    ["c01", "It's sixteen.", "false right answer"],
    ["c05", "I got thirty.", "other wrong reading"],
    ["c08", "Five.", "false right answer"],
    ["c11", "Sixty six.", "false right answer"],
    ["c14", "Fifty.", "other wrong reading"],
    ["c16", "2/6", "as meant"],
    ["c19", "Something else.", "needless check"],
    ["c20", "It's sixteen.", "false right answer"],
    ["c21", "Um, I don't know.", "as meant"],
    ["c21", "", "no words"],
  ])("%s heard as %j is %j", (id, text, expected) => {
    expect(outcome(id, text)).toBe(expected);
  });

  it("counts a right but unsure reading as a needless check, as Maya does", () => {
    expect(outcome("c01", "", { finals: [{ alternatives: [{ text: "It's sixty.", confidence: 0.4 }] }] })).toBe("needless check");
  });
});

describe("the comparison", () => {
  it("leaves a missing or failed clip out of both sides and names no leader", () => {
    const flux = run(FLUX, [clip("c02", undefined, { error: "timed out" })], { evidence: "recorded" });
    flux.clips = flux.clips.filter((c) => c.id !== "c01");
    const c = compared(flux, run(ASSEMBLY, KEY.slice(5, 15).map((k) => clip(k.id, "")), { evidence: "recorded" }));
    expect(c.paired).toBe(KEY.length - 2);
    expect(c.arms[0].missing).toEqual(["c01", "c02"]);
    for (const a of c.arms) expect(Object.values(a.outcomes).flat()).toHaveLength(c.paired);
    expect(c).toMatchObject({ leader: null, why: expect.stringContaining("missing") });
  });

  it("refuses repeated, unknown or changed clips, other inputs, and files that do not pair", () => {
    const flux = run(FLUX);
    const good = run(ASSEMBLY);
    expect(refused({ ...flux, clips: [...flux.clips, clip("c01")] }, good)).toContain("c01 appears twice");
    expect(refused({ ...flux, clips: [{ ...clip("c01"), id: "c99" }] }, good)).toContain("c99 is not in this set");
    expect(refused(run(FLUX, [clip("c01", undefined, { sha256: "other" })]), good)).toContain("c01 heard another sound file");
    expect(refused({ ...flux, input: "other" }, good)).toContain("made from other clips");
    expect(refused(run("assemblyai/universal-3-5-pro"), good)).toContain("one Deepgram file");
    expect(refused({ ...flux, evidence: "recorded" }, good)).toContain("fixture");
    expect(refused({ ...flux, model: "openai/gpt-live" }, good)).toContain("not a Classic model");
    expect(refused({ ...flux, clips: [{ ...clip("c01"), finals: [{ atMs: 1, alternatives: [] }] }] }, good)).toContain("c01 is not readable");
    expect(refused(flux, good, { ...input, keyterms: ["sixty six"] })).toContain("hint words");
    expect(refused(flux, good, { ...input, clips: input.clips.map((c) => ({ ...c, sha256: "same" })) })).toContain("same sound");
  });

  it("names a leader only for complete recorded files with a clear difference", () => {
    const lost = (n: number, text = "") => KEY.slice(0, n).map((k) => clip(k.id, text));
    const recorded = { evidence: "recorded" } as const;
    expect(compared(run(FLUX), run(ASSEMBLY, lost(8)))).toMatchObject({ leader: null, why: expect.stringContaining("Fixture") });
    expect(compared(run(FLUX, [], recorded), run(ASSEMBLY, lost(5), recorded))).toMatchObject({ leader: null, why: expect.stringContaining("chance") });
    expect(compared(run(FLUX, [], recorded), run(ASSEMBLY, lost(6), recorded)).leader).toBe(FLUX);
    expect(compared(run(FLUX, lost(6), recorded), run(ASSEMBLY, [], recorded)).leader).toBe(ASSEMBLY);
    const flattering = compared(run(FLUX, [clip("c11", "Sixty six.")], recorded), run(ASSEMBLY, lost(9), recorded));
    expect(flattering).toMatchObject({ leader: null, why: expect.stringContaining("more false right answers") });
    expect([signTest(0, 0), signTest(1, 1), signTest(5, 0), signTest(6, 0)]).toEqual([1, 1, 0.0625, 0.03125]);
  });

  it("flags an early close without a second outcome, and compares waits on the same clips", () => {
    const finals = [{ atMs: 500, alternatives: [{ text: "Twenty" }] }, { atMs: 1300, alternatives: [{ text: "seven." }] }];
    const slow = clip("c01", undefined, { finals: [{ atMs: 5000, alternatives: [{ text: "It's sixty." }] }] });
    const c = compared(run(FLUX, [clip("c13", undefined, { finals }), slow]), run(ASSEMBLY, [clip("c01", "")]));
    expect(c.arms[0].closedEarly).toEqual(["c13"]);
    expect(c.arms[0].outcomes["as meant"]).toContain("c13");
    expect(Object.values(c.arms[0].outcomes).flat()).toHaveLength(KEY.length);
    expect(c.arms.map((a) => a.delayMs)).toEqual([{ clips: KEY.length - 1, median: 400, p95: 400 }, { clips: KEY.length - 1, median: 400, p95: 400 }]);
  });

  it("totals cost only when every compared clip reports it, and says when timing is absent", () => {
    const bare = run(ASSEMBLY, [clip("c01", undefined, { costUsd: undefined, finals: [{ alternatives: [{ text: "It's sixty." }] }] })]);
    const c = compared(run(FLUX), bare);
    expect(c.arms[0].costUsd).toBeCloseTo(KEY.length * 0.001);
    expect(c.arms[1]).toMatchObject({ costUsd: null, closedEarly: null });
  });

  it("prints fixtures as fixtures, with the limits", () => {
    const report = comparisonReport(compared(run(FLUX), run(ASSEMBLY)));
    expect(report).toMatch(/^FIXTURE, NOT EVIDENCE/);
    expect(report).toContain("Leader: none.");
    expect(report).toContain("cannot say anything about Live calls");
    expect(comparisonReport({ ok: false, problems: ["x"] })).toMatch(/^NOT COMPARED/);
  });
});
