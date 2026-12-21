import { expect, it } from "vitest";
import { LessonTiming, SpeechPriority } from "./timing";

const tone = (ms: number) => new Int16Array(ms * 24).fill(1000);
it("measures silence up to scheduled speech, separately from reasoning and quiet packet padding", () => {
  const t = new LessonTiming();
  t.audio("maya", tone(300), 24000, 0);
  t.audio("mic", tone(400), 24000, 500);
  t.audio("mic", tone(100), 24000, 1000);
  t.audio("mic", tone(20), 24000, 1500);
  t.reasoning(1540, 321);
  const packet = tone(420);
  packet.fill(0, 0, 24 * 120);
  t.audio("maya", packet, 24000, 1700, 40);
  const result = t.report(3000);
  expect(result.gaps).toEqual([720]);
  expect(result.requests).toEqual([321]);
  expect(result.lines.join(" ")).toContain("160 ms from packet");
});
it("separates overlap, discarded audio and long pauses from response gaps", () => {
  const t = new LessonTiming();
  t.audio("mic", tone(200), 24000, 0);
  t.audio("maya", tone(300), 24000, 150);
  t.audio("mic", tone(200), 24000, 1600);
  t.audio("maya", tone(400), 24000, 10000);
  t.audio("mic", tone(200), 24000, 11000);
  t.audio("maya", tone(400), 24000, 11500);
  expect(t.report(11400)).toMatchObject({ gaps: [], overlaps: 1 });
});

it("yields to sustained speech, ignores a brief click and restores playback after the pause", () => {
  const priority = new SpeechPriority();
  expect(priority.frame(tone(20), 24000)).toBeUndefined();
  expect(priority.frame(new Int16Array(2400), 24000)).toBeUndefined();
  for (let i = 0; i < 5; i++) expect(priority.frame(tone(20), 24000)).toBeUndefined();
  expect(priority.frame(tone(20), 24000)).toBeLessThan(0.25);
  expect(priority.frame(tone(100), 24000)).toBeUndefined();
  expect(priority.frame(new Int16Array(2400), 24000)).toBeUndefined();
  expect(priority.frame(new Int16Array(1920), 24000)).toBe(1);
});
