import { describe, expect, it } from "vitest";
import { FIXED_SEQUENCES, fixedSequenceFailures, fuzzFailures, testProblems } from "./checks";
import { inventedSetup, simSetup, takeTest, type Taken } from "./simulate";

const invented = inventedSetup();
const setup = simSetup();

describe("fixed answer sequences", () => {
  it("are descent, climb and climb-known-key, and all three give the UNI-305 results on the real engine", () => {
    expect(FIXED_SEQUENCES.map((s) => s.name)).toEqual(["descent", "climb", "climb-known-key"]);
    expect(fixedSequenceFailures(invented)).toEqual([]);
  });

  it("fails a sequence whose result differs from what UNI-305 expects", () => {
    const climb = FIXED_SEQUENCES.find((s) => s.name === "climb")!;
    const wrong = [{ ...climb, expect: { ...climb.expect, start: "L9.t0", questions: 39 } }];
    expect(fixedSequenceFailures(invented, wrong)).toEqual(["climb: start L10.t0, expected L9.t0", "climb: questions 40, expected 39"]);
  });
});

describe("random-child rule check", () => {
  it("finds no broken rule on the real engine, on the launch ladder", () => {
    expect(fuzzFailures(setup, 60, 7)).toEqual([]);
  });

  const honest = (): Taken => takeTest(invented, 6, 1, (t) => t < 100);

  it("passes an honest test", () => {
    expect(testProblems(honest(), invented)).toEqual([]);
  });

  it.each<[string, (taken: Taken) => Taken, RegExp]>([
    ["a question served twice", (t) => ({ ...t, asked: [...t.asked, t.asked[0]] }), /served twice/],
    ["a 16th question on a key topic", (t) => ({ ...t, onKey: 16 }), /16 questions on a key topic/],
    ["a 9th question on another topic", (t) => ({ ...t, onOther: 9 }), /9 questions on another topic/],
    [
      "a level probed twice",
      (t) => ({ ...t, result: { ...t.result, levels: [...t.result.levels, t.result.levels.find((l) => l.by === "probe")!] } }),
      /probed twice/,
    ],
    [
      "a gap at or above the start",
      (t) => ({ ...t, result: { ...t.result, gapTopics: [{ levelId: "L12", topicId: "L12.t19", source: "hole" }] } }),
      /gap L12\.t19 is not below the start/,
    ],
    ["an early sign without a step-2 or step-3 stop", (t) => ({ ...t, result: { ...t.result, status: "early-sign", cutStep: null } }), /early sign/],
    ["a Clear with a start topic", (t) => ({ ...t, result: { ...t.result, status: "clear" } }), /Clear/],
  ])("flags %s", (_name, doctor, problem) => {
    expect(testProblems(doctor(honest()), invented).join("\n")).toMatch(problem);
  });
});
