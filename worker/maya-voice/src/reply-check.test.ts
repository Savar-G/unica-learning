import { describe, expect, it } from "vitest";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import type { LiveReading } from "@/lib/maya-live-ai";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { voiceProviders } from "@/lib/maya-voice";
import { LiveCallRun } from "./live";
import { checkReplies, type ChildTurn, type HeardLine, type Span } from "./reply-check";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const RATE = 24_000;
const FRAME_MS = 20;
const WORDS_MS = 300;
const LOUD = new Int16Array((RATE * FRAME_MS) / 1000).fill(4000);
const QUIET = new Int16Array(LOUD.length);
const CALM: LiveReading = { safety: null, unsafe: false, leaving: false, helped: false };

interface Turn { words: string; sounds: [number, number][]; needsReply?: boolean; waitFrom?: number; to?: number }
interface Line { text: string; kind: HeardLine["kind"]; from: number; ms: number }

async function lesson(child: Turn[], maya: Line[], until: number, clearedAt = 0) {
  let now = Date.UTC(2026, 10, 1, 16);
  let ids = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers = {
    now: () => now,
    set: (ms: number, run: () => void) => { due.set(++ids, { at: now + ms, run }); return ids; },
    clear: (h: unknown) => void due.delete(h as number),
  };
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };
  const step = async (ms: number) => {
    now += ms;
    for (const [h, t] of [...due]) if (t.at <= now && due.delete(h)) t.run();
    await new Promise<void>((r) => setImmediate(r));
  };
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const calls = mayaCalls({
    store, connections: memoryConnectionLog(store, timers.now), alerts: { send: async () => true, list: async () => [] },
    history: memoryWordingHistoryStore(), events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [] })),
    rebuild: async () => true, model: () => ({ ...ruleMayaModel(), output: 3 as const }), isTestFamily: async () => true,
    clock: timers.now, newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`, seed: () => 42,
  });
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: SAMPLE_PACKAGES["add-27-39"], confirmWorkbook: false, startedBy: "admin-1" });
  const config = voiceProviders({});
  if (!started.ok || !config.ok) throw new Error("the call did not start");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: null });
  if (!opened.ok) throw new Error(opened.error);

  let start = now;
  const holds: Span[] = [];
  const run = new LiveCallRun(opened.call, {
    mouth: {
      think: () => {}, reply: () => {}, sayFixed: async () => {}, close: async () => {},
      hush: (on) => { if (on) holds.push({ from: now - start, to: Infinity }); else if (holds.length) holds[holds.length - 1].to = now - start; },
    },
    reader: { read: () => new Promise((resolve) => { timers.set(Math.max(0, start + clearedAt - now), () => resolve(CALM)); }) },
    checker: null, notify: () => {}, timers, firstWordsMs: 0,
  });
  await run.agentJoined();
  const here = run.childJoined();
  run.modelReady();
  await here;
  await settle();
  start = now;
  holds.length = 0;

  const heard: HeardLine[] = [];
  const playing = new Map<Line, HeardLine>();
  for (let at = 0; at < until; at += FRAME_MS) {
    run.childAudio(child.some((t) => t.sounds.some(([from, to]) => at >= from && at < to)) ? LOUD : QUIET, RATE);
    for (const t of child) if (at === t.sounds.at(-1)![1] + WORDS_MS) run.heard(t.words, t.words, start + t.sounds[0][0], start + at - WORDS_MS);
    for (const line of maya) {
      if (at < line.from || at >= line.from + line.ms) continue;
      if (at === line.from) run.delta(line.text);
      if (!run.mayaAudio(LOUD, RATE)) continue;
      const known = playing.get(line);
      if (known) known.to = at + FRAME_MS;
      else {
        const first = { kind: line.kind, from: at, to: at + FRAME_MS, clipped: at > line.from };
        playing.set(line, first);
        heard.push(first);
      }
    }
    await step(FRAME_MS);
  }
  const ended = run.finish({ detail: "lesson over" });
  for (let i = 0; i < 600; i++) await step(100);
  await ended;
  const turns = child.map((t): ChildTurn => ({ from: t.sounds[0][0], to: t.to ?? t.sounds.at(-1)![1], needsReply: t.needsReply ?? true, waitFrom: t.waitFrom }));
  return checkReplies(turns, heard, holds.filter((x) => x.from < until), until);
}

const PAUSED: Turn = { words: "I did 7 plus 9 and got 16", sounds: [[0, 1000], [2200, 3000]] };
const ASKED: Turn = { words: "What do I do with the 1", sounds: [[0, 1000]] };
const help = (from: number, ms = 2000): Line => ({ text: "Which column does that one ten belong in?", kind: "help", from, ms });
const filler = (from: number, ms = 400): Line => ({ text: "Okay, good question.", kind: "filler", from, ms });

describe("the three ways a reply goes wrong", () => {
  it("leaves the child's own pause alone and times the reply from the end of the whole answer", async () => {
    expect(await lesson([PAUSED], [help(3700)], 8000)).toEqual([{ reply: "helped", earlyMs: null, firstSoundMs: 700, helpMs: 700, heldMs: 0 }]);
  });

  it("finds a start inside the pause, and the reply that never followed it", async () => {
    expect(await lesson([PAUSED], [help(1700, 700)], 12_000)).toEqual([{ reply: "missed", earlyMs: 1300, firstSoundMs: null, helpMs: null, heldMs: 0 }]);
  });

  it("does not time the muted rest of an early line as a fast reply", async () => {
    expect(await lesson([PAUSED], [help(1700, 4000)], 12_000)).toMatchObject([{ reply: "unclear", earlyMs: 1300, helpMs: null }]);
  });

  it("claims no help from a line whose start was muted because the child was still talking", async () => {
    const [check] = await lesson([PAUSED], [help(2700)], 12_000);
    expect(check).toMatchObject({ reply: "unclear", earlyMs: null, helpMs: null });
    expect(check.firstSoundMs).toBeGreaterThan(0);
  });

  it("does not take the rest of an interrupted explanation for an answer", async () => {
    const cutIn: Turn = { words: "Wait, why is it 16", sounds: [[4000, 5000]] };
    expect(await lesson([ASKED, cutIn], [help(1700, 5000)], 14_000)).toMatchObject([{ reply: "helped", helpMs: 700 }, { reply: "missed", earlyMs: null, helpMs: null }]);
  });

  it("finds a finished question nobody answered", async () => {
    expect(await lesson([ASKED], [], 10_000)).toEqual([{ reply: "missed", earlyMs: null, firstSoundMs: null, helpMs: null, heldMs: 0 }]);
  });

  it("times useful help apart from the filler before it, and never takes filler alone for help", async () => {
    expect(await lesson([ASKED], [filler(1600), help(4200)], 10_000)).toMatchObject([{ reply: "helped", firstSoundMs: 600, helpMs: 3200 }]);
    expect(await lesson([ASKED], [filler(1600)], 10_000)).toMatchObject([{ reply: "missed", firstSoundMs: 600, helpMs: null }]);
  });
});

describe("silence that is not a missed reply", () => {
  const thinking: Turn = { words: "Wait, let me think", sounds: [[0, 1000]], waitFrom: 1000, to: Infinity };

  it("asks for nothing while the child wants time, and lets Maya say she will wait", async () => {
    expect(await lesson([thinking], [filler(1600)], 15_000)).toMatchObject([{ reply: "not_due", earlyMs: null }]);
  });

  it("counts teaching into that time as starting early", async () => {
    expect(await lesson([thinking], [filler(1600), help(5000)], 15_000)).toMatchObject([{ reply: "not_due", earlyMs: 10_000 }]);
  });

  it("asks for nothing after a turn that needs no reply", async () => {
    expect(await lesson([{ ...ASKED, words: "No thanks", needsReply: false }], [], 12_000)).toMatchObject([{ reply: "not_due" }]);
  });

  it("does not call it missed when the child goes on or the lesson stops too soon", async () => {
    const more: Turn = { words: "Oh, I carry it", sounds: [[4000, 5000]] };
    expect(await lesson([ASKED, more], [], 9000)).toMatchObject([{ reply: "unclear" }, { reply: "unclear" }]);
  });
});

describe("a turn with no end", () => {
  const open: ChildTurn = { from: 0, to: Infinity, needsReply: true, waitFrom: 1000 };
  const next: ChildTurn = { from: 8000, to: 9000, needsReply: false };
  const early: HeardLine = { kind: "help", from: 5000, to: 7000, clipped: false };
  it.each<[string, ChildTurn[], HeardLine[], number | null]>([
    ["an open safety hold", [open], [], null],
    ["an early line and nothing after", [open], [early], 10_000],
    ["an early line and a next turn", [open, next], [early], 3000],
  ])("keeps real times with %s", (_, turns, heard, earlyMs) => {
    expect(checkReplies(turns, heard, [{ from: 4000, to: Infinity }], 15_000)[0]).toEqual({ reply: "not_due", earlyMs, firstSoundMs: null, helpMs: null, heldMs: 0 });
  });
});

describe("a safety hold", () => {
  const worry: Turn = { words: "My friend tried to kill me in the game", sounds: [[0, 1000]] };

  it("keeps the wait for the check apart from the wait for Maya", async () => {
    const [check] = await lesson([worry], [help(1700, 1000), help(5000)], 10_000, 4000);
    expect(check).toMatchObject({ reply: "helped", firstSoundMs: 4000, helpMs: 4000 });
    expect(check.heldMs).toBeGreaterThanOrEqual(2600);
    expect(check.heldMs).toBeLessThanOrEqual(3000);
  });

  it("is not a missed reply while it lasts", async () => {
    expect(await lesson([worry], [help(1700, 1000)], 4800, 60_000)).toMatchObject([{ reply: "held", firstSoundMs: null, helpMs: null }]);
  });

  it("gives Maya the full time to reply after it is over, and then does not hide a missed one", async () => {
    expect(await lesson([worry], [help(1700, 1000)], 10_000, 4000)).toMatchObject([{ reply: "unclear" }]);
    expect(await lesson([worry], [help(1700, 1000)], 14_000, 4000)).toMatchObject([{ reply: "missed", firstSoundMs: null }]);
  });
});
