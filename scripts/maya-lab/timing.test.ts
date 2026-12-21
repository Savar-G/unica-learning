import { expect, it } from "vitest";
import { LessonTiming, SpeechPriority, LessonPlayout } from "./timing";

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
  expect(result.arrival).toEqual([560]);
  expect(result.playback).toEqual([160]);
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

it("bounds queued silence without cutting words, a soft onset or a short natural pause", () => {
  const player = new LessonPlayout();
  const speech = tone(100);
  expect(player.prepare(speech, 24000, 0)).toEqual(speech);
  const pause = new Int16Array(80 * 24);
  expect(player.prepare(pause, 24000, 0.1)).toEqual(pause);
  expect(player.prepare(tone(80), 24000, 0.18)).toHaveLength(80 * 24);
  const quiet = new Int16Array(400 * 24);
  expect(player.prepare(quiet, 24000, 0.26).length).toBeLessThan(200 * 24);
  const padded = tone(120);
  padded.fill(0, 0, 24 * 60);
  padded[24 * 60] = 36;
  const trimmed = player.prepare(padded, 24000, 0.41);
  expect(trimmed.length).toBeLessThan(padded.length);
  expect(trimmed).toContain(36);
  expect(trimmed.slice(-60 * 24)).toEqual(padded.slice(-60 * 24));
});

it("keeps the full speech while a delayed stream of silent frames catches up", () => {
  const player = new LessonPlayout();
  let scheduled = 0;
  for (let i = 0; i < 10; i++) {
    scheduled += player.prepare(new Int16Array(2400), 24000, scheduled).length / 24000;
  }
  expect(scheduled).toBe(0);
  expect(player.prepare(tone(100), 24000, scheduled)).toEqual(tone(100));
});

it("identifies audio already queued when the learner stopped speaking", () => {
  const t = new LessonTiming();
  t.audio("mic", tone(200), 24000, 0);
  t.audio("maya", tone(100), 24000, 300, 150);
  const result = t.report(550);
  expect(result.gaps).toEqual([100]);
  expect(result.arrival).toEqual([]);
  expect(result.playback).toEqual([]);
  expect(result.lines.join(" ")).toContain("already queued");
});
