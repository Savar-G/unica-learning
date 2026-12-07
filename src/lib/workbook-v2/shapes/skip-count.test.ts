// What the harness does not say of count.skip: each question has an equal chance, and each choice of blanks shows its step.
import { describe, expect, it } from "vitest";
import { canonicalJson, pick, seedFrom } from "../hash";
import { skipCountRegistration } from "../testing/registrations/count-skip";
import type { LargeSpace } from "../testing/shape-registration";
import { skipCount, type SkipCountLimits } from "./skip-count";

const r = (min: number, max: number) => ({ min, max });
const WIDE: SkipCountLimits = { step: r(2, 10), direction: "either", start: r(0, 100), offStep: "allowed", terms: r(5, 10), blanks: r(1, 5), places: r(1, 10) };

describe("count.skip", () => {
  it.each<[string, SkipCountLimits]>([
    ["some steps and terms", { ...WIDE, step: r(3, 4), start: r(0, 24), terms: r(5, 6), blanks: r(1, 2), offStep: "never", places: r(3, 5) }],
    ["starts between the steps, down", { ...WIDE, direction: "down", step: r(9, 10), start: r(36, 44), terms: r(5, 5), places: r(4, 5) }],
  ])("gives each question of a small part about as often as another: %s", (_name, limits) => {
    const count = (skipCountRegistration.space as LargeSpace).count(limits as never);
    const times = new Map<string, number>();
    for (let i = 0; i < count * 60; i++) {
      const key = canonicalJson(skipCount.generate(limits, seedFrom("often", i)).question);
      times.set(key, (times.get(key) ?? 0) + 1);
    }
    expect(times.size).toBe(count);
    expect(count).toBeGreaterThan(25);
    expect(Math.min(...times.values())).toBeGreaterThan(25);
    expect(Math.max(...times.values())).toBeLessThan(110);
  });

  it("counts the whole space, with the independent count", () => {
    expect(skipCount.count(WIDE)).toBe((skipCountRegistration.space as LargeSpace).count(WIDE as never));
    expect(skipCount.count(WIDE)).toBeGreaterThan(1_000_000);
  });

  it("checks 24,000 distinct keys against parsed limits and rejects invalid blanks and starts", () => {
    const read = skipCount.readLimits({ ...WIDE, offStep: "never" });
    if (!read.ok) throw new Error(read.problem);
    const { limits } = read;
    const space = skipCount.space!(limits);
    const keys = new Set<string>();
    let valid = 0, invalid = 0;
    for (let i = 0; i < 24_000; i++) {
      const { question } = space.at(Math.floor(i * space.count / 24_000), "skip membership");
      keys.add(canonicalJson(question));
      if (skipCount.contains!(question, limits)) valid++;
      if (!skipCount.contains!({ ...question, start: question.start + 1 }, limits)) invalid++;
      if (!skipCount.contains!({ ...question, blanks: [1, 1] }, limits)) invalid++;
    }
    expect([keys.size, valid, invalid]).toEqual([24_000, 24_000, 48_000]);
  });

  it("shows the step in two printed neighbours of each question, also when blanks may stand at the start", () => {
    for (let i = 0; i < 500; i++) {
      const { question, answer } = skipCount.generate(WIDE, `${pick(`shown-${i}`, 1_000_000)}`);
      const printed = Array.from({ length: question.terms }, (_, t) => !question.blanks.includes(t + 1));
      expect(printed.some((is, t) => is && printed[t + 1])).toBe(true);
      expect(answer.parts.map((p) => p.name)).toEqual(question.blanks.map((_, b) => `blank-${b + 1}`));
    }
  });
});
