import { expect, it } from "vitest";
import { LessonTiming, SpeechPriority, LessonPlayout, distribution } from "./timing";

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
  expect(priority.frame(new Int16Array(1920), 24000)).toBeUndefined();
  expect(priority.frame(new Int16Array(480), 24000)).toBe(1);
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

it("keeps adjacent voice frames continuous across jitter and reports a real playback underrun", () => {
  const p = new LessonPlayout();
  let next = 0;
  const starts: number[] = [];
  for (const arrival of [0, 0.12, 0.235, 0.3, 0.432]) {
    const frame = p.schedule(tone(100), 24000, arrival, next)!;
    starts.push(frame.start);
    expect(frame.pcm).toEqual(tone(100));
    expect(frame.gapMs).toBe(0);
    next = frame.start + 0.1;
  }
  for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeCloseTo(0.1);
  const delayed = p.schedule(tone(100), 24000, next + 0.048, next)!;
  expect(delayed.gapMs).toBe(48);
  expect(delayed.start).toBeGreaterThanOrEqual(next + 0.048);
});
it("doesn't classify a transmitted pause or a new utterance as a mid-word drop", () => {
  const p = new LessonPlayout();
  const a = p.schedule(tone(100), 24000, 0, 0)!;
  p.schedule(new Int16Array(12000), 24000, 0.1, a.start + 0.1);
  expect(p.schedule(tone(100), 24000, 0.6, a.start + 0.25)!.gapMs).toBe(0);
});

it("shows long gaps in Maya's speech even when she started with a quick acknowledgement", () => {
  const t = new LessonTiming();
  t.audio("mic", tone(200), 24000, 0);
  t.audio("maya", tone(250), 24000, 700);
  t.audio("maya", tone(300), 24000, 3540);
  t.audio("mic", tone(300), 24000, 4100);
  t.audio("maya", tone(300), 24000, 5800);
  t.underrun(5990, 76);
  const report = t.report(6200);
  expect(report.gaps).toEqual([500, 1400]);
  expect(report.underruns).toBe(1);
  expect(report.lines.filter((l) => l.includes("between Maya phrases"))).toEqual([expect.stringContaining("2590 ms")]);
});

it("detects speech queued entirely beyond the end of a call", () => {
  const t = new LessonTiming();
  t.audio("maya", tone(100), 24000, 1055, 55);
  expect(t.report(1025).lines.join(" ")).toContain("still queued");
});

it("keeps later useful speech selectable after filler and excludes packets already queued", () => {
  const t = new LessonTiming();
  t.audio("mic", tone(300), 24000, 0);
  t.audio("maya", tone(100), 24000, 340, 70);
  t.audio("maya", tone(100), 24000, 800, 50);
  t.audio("maya", tone(600), 24000, 2200, 50);
  t.audio("mic", tone(200), 24000, 3000);
  expect(t.report(4000).matches).toEqual([
    { end: 300, choices: [500, 1900] },
    { end: 3200, choices: [] },
  ]);
});
it("trims cancelled speech and measures stop from mic onset including the device tail", () => {
  const t = new LessonTiming();
  t.audio("maya", tone(1500), 24000, 10);
  t.audio("mic", tone(480), 24000, 300);
  t.cut(458);
  t.suppress(60);
  t.audio("maya", tone(300), 24000, 1400, 20);
  expect(t.report(1800)).toMatchObject({
    gaps: [620],
    overlaps: 0,
    suppressedMs: 60,
    interruptions: [{ start: 300, stopMs: 158, cut: true }],
  });
});
it("uses nearest rank p95 and refuses to report missing timings as zero", () => {
  expect(distribution([])).toBeUndefined();
  expect(distribution([10000, ...Array.from({ length: 19 }, (_, i) => i * 10)])).toEqual({
    count: 20,
    median: 95,
    p95: 180,
  });
});

it("keeps an early new reply separate from the cancelled phrase", () => {
  const t = new LessonTiming();
  t.audio("maya", tone(800), 24000, 0);
  t.audio("mic", tone(240), 24000, 100);
  t.cut(220);
  t.audio("maya", tone(300), 24000, 460, 30);
  expect(t.report(900)).toMatchObject({ gaps: [120], interruptions: [{ start: 100, stopMs: 120, cut: true }] });
});
it("keeps a new reply separate when the cut lands in the silence after a phrase", () => {
  const timing = new LessonTiming();
  const sound = (ms: number) => new Int16Array(24 * ms).fill(5000);
  timing.audio("maya", sound(200), 24000, 0);
  timing.audio("mic", sound(240), 24000, 100);
  timing.cut(220);
  timing.audio("maya", sound(300), 24000, 500);
  expect(timing.report(1000)).toMatchObject({ gaps: [160], interruptions: [{ start: 100, stopMs: 100 }] });
});
