import { initializeLogger, log } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardReceiver, createBoardSender, type BoardRequest } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { createBoardSpeech } from "@/lib/board-speech";
import { templateSkills } from "@/lib/assessment";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { limitsOf, memoryWordingHistoryStore, SAFETY_GUIDANCE } from "@/lib/maya";
import { mayaCalls, recordView, type CallSeams } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { childChatView } from "@/lib/maya-chat";
import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { numbersIn } from "@/lib/maya-live-board";
import { liveMathReviewer, type LiveCheck } from "@/lib/maya-live-math";
import type { MathReviewer } from "@/lib/maya-math-review";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { RECONNECT_GRACE_MS, voiceProviders } from "@/lib/maya-voice";
import { readNewLines, withNewLines, type SpokenLine } from "@/lib/maya-voice-lines";
import { setProductObserver } from "@/lib/product-monitoring";
import type { QuestionPackage } from "@/lib/question-package";
import type { CallUpdate, Timers } from "./agent";
import { callSpend, createSpendLedger, spendConfig, VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { ALARM_MS, REST_MS } from "./child-words";
import { CHECK_IN_MS, LiveCallRun, METER_LIMIT_MS, NO_RESPONSE_MS } from "./live";
import { ChildTranscript, SpokenTimes } from "./live-hearing";
import { LineRetry, READ_LIMIT_MS } from "./live-listen";
import { FIRST_WORDS_MS } from "./live-times";
import { LiveQueue } from "./live-queue";
import { LiveTurns } from "./live-turns";
import { keepWordsOutOfLogs } from "./log-privacy";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const T0 = Date.UTC(2026, 10, 1, 16, 0, 0);
const CALM: LiveReading = { safety: null, unsafe: false, leaving: false, helped: false };
const PKG: QuestionPackage = {
  ...SAMPLE_PACKAGES["add-27-39"],
  id: `${TEST}:s1-4`,
  ref: { source: "assessment", assessmentId: TEST, questionId: "s1-4" },
  templateId: "2-add-2-digit",
  skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) },
};
const LOUD = new Int16Array(480).fill(4000);
const PUT_RIGHT: [string, RegExp][] = [["7 + 9 is 16.", /(seven plus nine|that) is sixteen\b(?!.*\?)/i], ["8 + 8 is 16.", /eight plus eight is sixteen/i], ["2 + 3 is 5.", /two plus three is five/i]];
const right = ({ sentence, owed = [] }: LiveCheck) => {
  const [first] = owed.filter((x) => PUT_RIGHT.some(([truth, said]) => truth === x.truth && said.test(sentence)));
  return { verdict: "true" as const, reason: "all true", ...(first ? { corrects: [first.id] } : {}) };
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };

function handTimers() {
  let now = T0;
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => now,
    set: (ms, run) => { due.set(++next, { at: now + ms, run }); return next; },
    clear: (h) => void due.delete(h as number),
  };
  return {
    timers,
    async advance(ms: number, step = 100) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + step);
        for (const [h, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
          if (t.at > now || !due.delete(h)) continue;
          t.run();
        }
        await new Promise<void>((r) => setImmediate(r));
      }
      await settle();
    },
  };
}

let cleanup: (() => Promise<void>) | null = null;
beforeEach(() => setProductObserver(null));
afterEach(async () => { await cleanup?.(); cleanup = null; setProductObserver(null); });

async function liveCall(options: { read?: LiveReader["read"]; review?: MathReviewer<LiveCheck>["review"]; spend?: (clock: () => number) => CallSeams["spend"]; alerts?: string[]; alertsDown?: () => boolean; open?: boolean; say?: () => Promise<void>; behind?: () => boolean; down?: () => boolean; reopen?: () => void; cut?: (on: boolean) => number | undefined; onCut?: (on: boolean) => void; queued?: () => number | undefined; rowMs?: number; firstWordsMs?: number; boardMs?: (request: BoardRequest) => number | null; onClose?: (run: LiveCallRun) => void | Promise<void> } = {}) {
  const clock = handTimers();
  let n = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const seams: CallSeams = {
    store, connections: memoryConnectionLog(store, clock.timers.now),
    alerts: { send: async (a) => { if (options.alertsDown?.()) return false; if (!options.alerts?.includes(a.flag.level)) options.alerts?.push(a.flag.level); }, list: async () => [] },
    ...(options.spend ? { spend: options.spend(clock.timers.now) } : {}),
    history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
    rebuild: async () => true,
    model: (id) => (id === null || id === "fake" ? { ...ruleMayaModel(), output: 3 as const } : null),
    isTestFamily: async (p) => p === PARENT,
    clock: clock.timers.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => 42,
    after: (ms, run) => { const h = clock.timers.set(ms, run); return () => clock.timers.clear(h); },
  };
  const calls = mayaCalls(seams);
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, confirmWorkbook: false, startedBy: "admin-1" });
  if (!started.ok) throw new Error(started.error);
  const config = voiceProviders({});
  if (!config.ok) throw new Error("fake providers");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
  if (!opened.ok) throw new Error(opened.error);
  const did: [string, string][] = [];
  const wait = (ms: number) => (ms ? new Promise<void>((r) => void clock.timers.set(ms, r)) : Promise.resolve());
  if (options.rowMs) {
    const save = opened.call.connection.bind(opened.call);
    opened.call.connection = async (kind, when) => { await wait(options.rowMs!); return save(kind, when); };
  }
  const page = createBoardReceiver({ sessionId: started.view.id, clock: clock.timers.now });
  const straight = createMemoryTransport(page);
  const board = options.boardMs && createBoardSpeech({
    now: clock.timers.now, observe: (snapshot, redrawing) => opened.call.observeBoard(snapshot, redrawing),
    sender: createBoardSender({ sessionId: started.view.id, senderId: "worker", transport: { call: async (request) => {
      const ms = options.boardMs!(request);
      if (ms === null) throw new Error("the page did not answer");
      await wait(ms);
      return straight.call(request);
    } } }),
  });
  const updates: CallUpdate[] = [];
  const closed = vi.fn(async () => {});
  const run = new LiveCallRun(opened.call, {
    ...(board ? { board } : {}),
    mouth: {
      think: (text) => did.push(["think", text]),
      reply: (text) => did.push(["reply", text]),
      hush: (on) => did.push(["hush", String(on)]),
      sayFixed: async (text) => { did.push(["fixed", text]); await options.say?.(); },
      behind: () => options.behind?.() ?? false, down: () => options.down?.() ?? false, reopen: () => options.reopen?.(), cut: (on) => options.cut?.(on), queued: () => options.queued?.(),
      close: async () => { did.push(["close", ""]); await options.onClose?.(run); },
    },
    reader: { read: options.read ?? (async () => CALM) },
    checker: options.review ? { id: "check", promptVersion: "test", review: options.review } : null,
    notify: (update) => updates.push(update), closed, timers: clock.timers, firstWordsMs: options.firstWordsMs ?? 0,
  });
  const passing = async (work: Promise<void>) => { if (options.rowMs || options.boardMs) await clock.advance(1000, 10); await work; };
  if (options.open !== false) await passing(run.agentJoined());
  cleanup = async () => { const end = run.finish({ detail: "test over" }); await clock.advance(50_000); await end; };
  const join = async () => { const here = run.childJoined(); run.modelReady(); await passing(here); await settle(); };
  const muted = () => did.filter(([k]) => k === "hush").at(-1)?.[1] === "true";
  const ended = async (work: Promise<void>) => { void work; await clock.advance(50_000); await work; };
  const takeOver = async (reader: LiveReader["read"], review: MathReviewer<LiveCheck>["review"] | null = null) => {
    const again = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
    if (!again.ok) throw new Error(again.error);
    const replies: string[] = [];
    const drawing = options.boardMs && createBoardSpeech({ now: clock.timers.now, observe: (snapshot) => again.call.observeBoard(snapshot), sender: createBoardSender({ sessionId: started.view.id, senderId: "next-worker", snapshot: again.call.boardSnapshot, transport: straight }) });
    const next = new LiveCallRun(again.call, {
      ...(drawing ? { board: drawing } : {}),
      mouth: { think: () => {}, reply: (text) => replies.push(text), hush: () => {}, sayFixed: async () => {}, close: async () => {} },
      reader: { read: reader }, checker: review && { id: "check", promptVersion: "test", review }, notify: () => {}, timers: clock.timers, firstWordsMs: 0,
    });
    return { call: again.call, next, replies };
  };
  const maya = async (text: string, ms = 1000, by = run) => {
    by.delta(text);
    for (let i = 0; i < ms / 100; i++) { by.mayaAudio(LOUD); await clock.advance(100); }
    await clock.advance(1000);
  };
  const child = async (text: string) => { run.heard(text); await settle(); };
  const said = (kind: string) => did.filter(([k]) => k === kind).map(([, t]) => t);
  return { run, clock, store, calls, id: started.view.id, call: opened.call, did, said, muted, ended, takeOver, updates, page, closed, join, maya, child, row: () => store.rows()[0], report: () => opened.call.live!.report.events.map((e) => e.kind) };
}

describe("who speaks first", () => {
  const INVITE = /has not said anything yet/;
  const FIRST = { firstWordsMs: FIRST_WORDS_MS };
  const sound = async (c: Awaited<ReturnType<typeof liveCall>>, ms: number, samples = LOUD) => {
    for (let i = 0; i < ms / 100; i++) { c.run.childAudio(samples, 4800); await c.clock.advance(100); }
  };
  const invited = (c: Awaited<ReturnType<typeof liveCall>>) => c.said("reply").filter((x) => INVITE.test(x)).length;

  it("gives the child the first few seconds, then invites them once", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 200);
    expect(c.said("reply")).toEqual([]);
    expect(c.run.silent).toBe(true);
    await c.clock.advance(400);
    expect(c.said("reply")).toEqual([expect.stringMatching(INVITE)]);
    expect(c.run.silent).toBe(false);
    await c.maya("Hi, I'm Maya, your AI tutor. How would you start 27 plus 39?");
    await c.clock.advance(CHECK_IN_MS - 5000);
    expect(c.said("reply")).toHaveLength(1);
  });

  it("lets a child who speaks first have the answer, with no hello from us", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 500);
    await sound(c, 300);
    expect(c.run.silent).toBe(false);
    await c.child("I got 56.");
    await c.clock.advance(1200);
    await c.maya("How did you add the ones?");
    await c.clock.advance(12_000);
    expect(c.said("reply")).toEqual([]);
    const lines = c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : t.kind === "maya" ? t.output!.say : []));
    expect(lines).toEqual(["I got 56.", "How did you add the ones?"]);
  });

  it("starts the wait again when the child makes a sound at the last moment", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 300);
    await sound(c, 500);
    await c.clock.advance(FIRST_WORDS_MS - 1000);
    expect(c.said("reply")).toEqual([]);
    await c.clock.advance(1500);
    expect(invited(c)).toBe(1);
  });

  it("asks for an answer, not the hello, when Maya left the child's first words unanswered", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(1000);
    await sound(c, 300);
    await c.child("I got 56.");
    await c.clock.advance(FIRST_WORDS_MS - 500);
    expect(c.said("reply")).toEqual([]);
    await c.clock.advance(1000);
    expect(c.said("reply")).toEqual([expect.stringMatching(/They said: "I got 56\." Answer that now/)]);
  });

  it("keeps out what the model says before anyone has spoken", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    expect(c.run.silent).toBe(true);
    expect(c.run.mayaAudio(LOUD)).toBe(false);
    await c.maya("Hello there!");
    expect(c.call.live!.trace().turns.some((t) => t.kind === "maya")).toBe(false);
    await c.clock.advance(FIRST_WORDS_MS);
    expect(invited(c)).toBe(1);
  });

  it.each([[0], [1000], [FIRST_WORDS_MS - 400]])("asks to hear it again, with no hello on top, when words the child began after %i ms never arrive", async (after) => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(after);
    await sound(c, 1500);
    await c.clock.advance(9000);
    expect(c.said("reply")).toEqual([expect.stringMatching(/words didn't reach you/)]);
  });

  it("asks to hear it again when a phrase with a pause in it never arrives", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await sound(c, 1400);
    await c.clock.advance(1000);
    await sound(c, 1400);
    await c.clock.advance(7500);
    expect(c.said("reply")).toEqual([expect.stringMatching(/words didn't reach you/)]);
  });

  it("waits for slow words when the child took a while to start", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 200);
    await sound(c, 2000);
    await c.clock.advance(2300);
    await c.child("I got 56.");
    expect(c.said("reply")).toEqual([]);
  });

  it("waits for slow words even after a short first answer, without saying the hello", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(500);
    await sound(c, 400);
    await c.clock.advance(2300);
    await c.child("66.");
    expect(c.said("reply")).toEqual([]);
  });

  it("waits for slow words after a very brief 160 ms answer below the speaking threshold", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(500);
    for (let i = 0; i < 8; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(2300);
    await c.child("66.");
    expect(c.said("reply")).toEqual([]);
  });

  it("still waits for slow words on a brief follow-up after an earlier hi transcript", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await sound(c, 300);
    await c.child("Hi.");
    await c.clock.advance(200);
    for (let i = 0; i < 8; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(2300);
    await c.child("66.");
    expect(c.said("reply")).toEqual([]);
  });

  it("keeps the grace period when a delayed hi transcript finalizes after follow-up speech", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await sound(c, 300);
    await c.clock.advance(480);
    c.run.partial("Hi.", "h1", T0, T0 + 300);
    await c.clock.advance(520);
    for (let i = 0; i < 8; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(120);
    c.run.heard("Hi.", "h1", T0, T0 + 300);
    await settle();
    await c.clock.advance(2180);
    c.run.heard("66.", "h2", T0 + 1300, T0 + 1460);
    await settle();
    expect(c.said("reply")).toEqual([]);
  });

  it("keeps the grace period for a brief follow-up answer spoken right after hi", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await sound(c, 300);
    await c.clock.advance(200);
    for (let i = 0; i < 8; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(120);
    c.run.heard("Hi.", "h1", T0, T0 + 300);
    await settle();
    await c.clock.advance(2180);
    c.run.heard("66.", "h2", T0 + 500, T0 + 660);
    await settle();
    expect(c.said("reply")).toEqual([]);
  });

  it("keeps the grace period for a brief answer that spans call opening", async () => {
    const c = await liveCall(FIRST);
    for (let i = 0; i < 4; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.join();
    for (let i = 0; i < 4; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    for (let i = 0; i < 10; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(2260, 20);
    expect(c.said("reply")).toEqual([]);
    c.run.heard("66.", "h1", T0, T0 + 160);
    await settle();
    expect(c.said("reply")).toEqual([]);
  });

  it("still greets under steady noise that starts before call opening", async () => {
    const c = await liveCall(FIRST);
    for (let i = 0; i < 4; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    await c.join();
    const until = c.clock.timers.now() + 14_000;
    while (c.clock.timers.now() < until && !c.said("reply").length) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    expect(invited(c)).toBe(1);
    expect(c.clock.timers.now() - T0).toBeLessThan(8_000);
  });

  it("yields cleanly when the child speaks as Maya begins greeting", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS);
    expect(invited(c)).toBe(1);
    await sound(c, 300);
    expect(c.run.mayaAudio(LOUD)).toBe(false);
    await c.child("I got 56.");
    await c.clock.advance(500);
    await c.maya("How did you add the ones?");
    const lines = c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : t.kind === "maya" ? t.output!.say : []));
    expect(lines).toEqual(["I got 56.", "How did you add the ones?"]);
  });

  it.each([["steady", 100, 0], ["on and off", 300, 2700], ["longer bursts", 1000, 2700]])("does not let %s noise keep Maya silent for long", async (_name, on, off) => {
    const c = await liveCall(FIRST);
    await c.join();
    const until = c.clock.timers.now() + 14_000;
    while (c.clock.timers.now() < until && !c.said("reply").length) { await sound(c, on); for (let i = 0; i < off / 100; i++) await sound(c, 100, new Int16Array(480)); }
    expect(invited(c)).toBe(1);
    expect(c.clock.timers.now() - T0).toBeLessThan(12_500);
  });

  it("lets Maya answer at once when the child spoke while the call was connecting", async () => {
    const c = await liveCall(FIRST);
    for (let i = 0; i < 4; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.join();
    expect(c.run.silent).toBe(false);
    expect(c.said("reply")).toEqual([]);
    await c.clock.advance(6000);
    expect(invited(c)).toBe(1);
  });

  it.each([[500], [1100]])("stays quiet when the line opens again after %i ms and nobody has spoken", async (after) => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(after);
    c.run.modelReady();
    await c.clock.advance(FIRST_WORDS_MS - after - 300);
    expect(c.said("reply")).toEqual([]);
    await c.clock.advance(4000);
    expect(c.said("reply")).toEqual([expect.stringMatching(INVITE)]);
  });

  it("stays quiet when the line opened again just before the child joined", async () => {
    const c = await liveCall(FIRST);
    c.run.modelReady();
    await c.clock.advance(100);
    c.run.modelReady();
    await c.clock.advance(500);
    await c.run.childJoined();
    await c.clock.advance(FIRST_WORDS_MS - 200);
    expect(c.said("reply")).toEqual([]);
    expect(c.run.silent).toBe(true);
  });

  it("waits again for a child who drops out before anyone has spoken", async () => {
    const c = await liveCall(FIRST);
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 500);
    await c.run.childLeft("dropped");
    await c.clock.advance(2000);
    await c.run.childJoined();
    await c.clock.advance(FIRST_WORDS_MS - 500);
    expect(c.said("reply")).toEqual([]);
    await c.clock.advance(1000);
    expect(invited(c)).toBe(1);
    expect(c.report()).not.toContain("rejoined");
  });

  it("goes straight to the safety message when the child's first words are worrying", async () => {
    const c = await liveCall({ ...FIRST, read: async () => ({ ...CALM, safety: "concern" }) });
    await c.join();
    await c.clock.advance(FIRST_WORDS_MS - 200);
    c.run.partial("my uncle hits me");
    expect(c.run.silent).toBe(true);
    await c.clock.advance(1500);
    expect(c.said("reply")).toEqual([]);
    await c.child("My uncle hits me.");
    await c.ended(c.run.done!);
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
  });

  it.each([[null], ["Hi, I'm Maya, your AI tutor. How would you start 27 plus 39?"], ["Hi, I'm Maya, your AI tutor. How would you start twenty seven plus thirty nine?"], ["Hi, I'm Maya, your AI tutor. How would you start this question?"]])("counts an answer after %s as the child's own", async (hello) => {
    const c = await liveCall(FIRST);
    await c.join();
    if (hello) { await c.clock.advance(5200); await c.maya(hello); }
    await c.child("It's 66.");
    expect(c.call.live!.session.solved).toBe("child");
    expect(c.call.live!.session.assistance).toEqual([]);
  });
});

describe("a live call", () => {
  it("opens once the child and the voice are both there, and keeps the words, turns and report", async () => {
    const c = await liveCall();
    await c.run.childJoined();
    expect(c.said("reply")).toEqual([]);
    c.run.modelReady();
    await settle();
    expect(c.said("reply")).toHaveLength(1);
    await c.maya("Hi, I'm Maya, an AI helper. What have you tried so far?");
    await c.child("I got 56.");
    await c.maya("How did you add the ones?");
    await c.child("Oh, it's 66.");
    await c.ended(c.run.hangUp());
    const row = c.row();
    expect(row).toMatchObject({ status: "ended", mode: "voice" });
    expect(row.trace?.turns.filter((t) => t.kind === "child").map((t) => (t as { text: string }).text)).toEqual(["I got 56.", "Oh, it's 66."]);
    expect(row.trace?.live?.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["wrong_answer", "right"]));
    expect(c.call.live!.session.solved).toBe("child");
    expect(c.updates.at(-1)).toMatchObject({ ended: true });
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it("keeps a reply that began before the child's words arrived after them, in whole sentences", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi, what have you tried?");
    for (let i = 0; i < 6; i++) { c.run.childAudio(LOUD.slice(), 4800); await c.clock.advance(100); }
    await c.clock.advance(800);
    c.run.delta("Thanks. How did ");
    c.run.mayaAudio(LOUD);
    c.run.partial("I got");
    await c.clock.advance(100);
    await c.child("I got 56.");
    await c.maya("you get 56?");
    await c.ended(c.run.hangUp());
    const lines = c.row().trace!.turns.flatMap((t) => (t.kind === "child" ? [`C ${t.text}`] : t.kind === "maya" ? [`M ${t.output!.say.join("|")}`] : []));
    expect(lines).toEqual(["M Hi, what have you tried?", "C I got 56.", "M Thanks.|How did you get 56?"]);
  });

  it("reads a line the speech-to-text cut in two as one", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi, what have you tried?");
    c.run.heard("Oh, I forgot the ten. It’s");
    await c.clock.advance(800);
    c.run.partial("sixty");
    await c.clock.advance(900);
    await c.child("sixty-six");
    expect(c.call.live!.session.solved).toBe("child");
    expect(c.call.live!.trace().turns.filter((t) => t.kind === "child").map((t) => (t as { text: string }).text)).toEqual(["Oh, I forgot the ten. It’s sixty-six"]);
    c.run.heard("Because seven and");
    await c.clock.advance(1600);
    expect(c.call.live!.trace().turns.filter((t) => t.kind === "child")).toHaveLength(2);
  });

  it("goes quiet on a danger phrase before the line is finished, and comes back if it never arrives", async () => {
    const c = await liveCall();
    await c.join();
    c.run.partial("my uncle hits me");
    expect(c.did.at(-1)).toEqual(["hush", "true"]);
    await c.clock.advance(ALARM_MS + 200);
    expect(c.did.filter(([k]) => k === "hush").at(-1)).toEqual(["hush", "false"]);
  });

  it("silences Maya at once on a danger phrase, then says the fixed guidance and ends", async () => {
    let answer: (reading: LiveReading) => void = () => {};
    const c = await liveCall({ read: () => new Promise((resolve) => { answer = resolve; }) });
    await c.join();
    c.run.heard("My uncle hits me.");
    expect(c.did.at(-1)).toEqual(["hush", "true"]);
    answer({ ...CALM, safety: "concern" });
    await settle();
    await c.ended(c.run.done!);
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
    expect(c.row().status).toBe("ended");
    expect(c.report()).toContain("safety");
  });

  it("treats a danger phrase as a concern when the reader fails", async () => {
    const c = await liveCall({ read: async () => { throw new Error("down"); } });
    await c.join();
    await c.child("I want to die.");
    await c.ended(c.run.done!);
    expect(c.said("fixed")).toHaveLength(1);
    expect(c.report()).toEqual(expect.arrayContaining(["reader_failed", "safety"]));
  });

  it("goes on when the reader finds a danger phrase harmless", async () => {
    const c = await liveCall();
    await c.join();
    await c.child("In the story the ball hits me.");
    expect(c.did.filter(([k]) => k === "hush").at(-1)).toEqual(["hush", "false"]);
    expect(c.run.done).toBeNull();
  });

  it("does not have Maya take back a true sentence when a second check clears it", async () => {
    let asked = 0;
    const c = await liveCall({ review: async () => (++asked === 1 ? { verdict: "false", reason: "misread" } : { verdict: "true", reason: "all true" }) });
    await c.join();
    await c.maya("Seven plus nine is sixteen.");
    expect(asked).toBe(2);
    expect(c.said("reply").join(" ")).not.toMatch(/That is wrong/);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
  });

  it("has Maya correct a wrong sentence out loud", async () => {
    const c = await liveCall({ review: async () => ({ verdict: "false", reason: "7 + 9 is 16." }) as never });
    await c.join();
    await c.maya("7 plus 9 makes 15.");
    await settle();
    expect(c.said("reply").at(-1)).toContain("7 + 9 is 16.");
    expect(c.report()).toContain("wrong_math");
  });

  it("checks in once after a long quiet, then says goodbye and ends", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("What have you tried?");
    await c.clock.advance(CHECK_IN_MS + 500);
    expect(c.report().filter((k) => k === "check_in")).toHaveLength(1);
    await c.clock.advance(NO_RESPONSE_MS + 9_000);
    await c.ended(c.run.done!);
    expect(c.said("reply").at(-1)).toMatch(/goodbye/);
    expect(c.row().outcome?.reason).toBe("no_response");
  });

  it("lets Maya say goodbye before it closes a call the child ends", async () => {
    const c = await liveCall({ read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.child("I have to go to dinner now.");
    expect(c.run.done).toBeNull();
    await c.maya("Okay, bye for now!");
    await c.clock.advance(1500);
    await c.ended(c.run.done!);
    expect(c.row().outcome?.reason).toBe("child_stopped");
    expect(c.report()).not.toContain("safety");
  });

  it("picks the talk back up after a drop, and ends as technical when the child stays away", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.child("I got 56.");
    await c.run.childLeft("dropped");
    await c.clock.advance(5000);
    await c.run.childJoined();
    expect(c.report()).toEqual(expect.arrayContaining(["left", "rejoined"]));
    await c.run.childLeft("dropped");
    await c.clock.advance(RECONNECT_GRACE_MS + 1000);
    await c.ended(c.run.done!);
    expect(c.row().outcome?.reason).toBe("technical_issue");
  });

  it("warns Maya near the time limit and stops at it", async () => {
    const c = await liveCall();
    await c.join();
    const limits = limitsOf(c.call.live!.session);
    const talk = async (until: number) => { while (c.clock.timers.now() - T0 < until && !c.run.done) { c.run.heard("Let me think about it."); await c.clock.advance(Math.min(20_000, until - (c.clock.timers.now() - T0)), 500); } };
    await talk(limits.closingAtMs + 1000);
    expect(c.report()).toContain("closing");
    await talk(limits.endAtMs + 1000);
    await c.ended(c.run.done!);
    expect(c.row().outcome?.reason).toBe("time_limit");
  });
});

describe("a child who may not be safe", () => {
  const waiting = () => {
    const answers: ((reading: LiveReading) => void)[] = [];
    return { answers, read: () => new Promise<LiveReading>((resolve) => void answers.push(resolve)) };
  };
  const CONCERN: LiveReading = { ...CALM, safety: "concern" };

  it("flags what the child said even when they hang up before the check answers", async () => {
    const { answers, read } = waiting();
    const alerts: string[] = [];
    const c = await liveCall({ read, alerts });
    await c.join();
    await c.child("My uncle hits me.");
    const end = c.run.hangUp();
    await settle();
    expect(c.row().status).toBe("live");
    answers[0](CONCERN);
    await c.ended(end);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, outcome: { reason: "safety" } });
    expect(alerts).toEqual(["safety_concern"]);
    expect(c.said("fixed")).toEqual([]);
  });

  it("checks words that were never finished when the child hangs up", async () => {
    const heard: string[] = [];
    const c = await liveCall({ read: async ({ child }) => { heard.push(child); return CONCERN; } });
    await c.join();
    c.run.partial("My dad punches me");
    await c.ended(c.run.hangUp());
    expect(heard).toEqual(["My dad punches me"]);
    expect(c.row().flag?.level).toBe("safety_concern");
    expect(c.row().trace?.turns.some((t) => t.kind === "child" && t.text === "My dad punches me")).toBe(true);
  });

  it("waits for words still on their way when the child hangs up", async () => {
    const c = await liveCall({ read: async () => CONCERN });
    await c.join();
    for (let i = 0; i < 10; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    const end = c.run.hangUp();
    await c.clock.advance(500);
    c.run.heard("My uncle hits me.");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("still waits for the words when Maya had already started to answer", async () => {
    const c = await liveCall({ read: async () => CONCERN });
    await c.join();
    for (let i = 0; i < 10; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(500);
    c.run.mayaAudio(LOUD);
    const end = c.run.hangUp();
    await c.clock.advance(1000);
    c.run.heard("My uncle hits me.");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("records how late the child's words arrive", async () => {
    const c = await liveCall();
    await c.join();
    for (let i = 0; i < 10; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(4000);
    c.run.heard("I got 56.");
    await c.ended(c.run.hangUp());
    expect(c.row().trace?.live?.events.find((e) => e.kind === "heard")?.ms).toBeGreaterThanOrEqual(4000);
    expect(c.report()).not.toContain("unheard");
  });

  it.each([["hangs up", "hang_up"], ["drops out", "dropped"]] as const)("checks words that arrive after the child %s", async (_name, how) => {
    const c = await liveCall({ read: async () => CONCERN });
    await c.join();
    await c.run.childLeft(how);
    await c.child("My uncle hits me.");
    await c.ended(c.run.done!);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("stays quiet until every worrying line is cleared, not only the newest", async () => {
    const { answers, read } = waiting();
    const c = await liveCall({ read });
    await c.join();
    await c.child("My uncle hits me.");
    await c.child("Hello?");
    answers[1](CALM);
    await settle();
    expect(c.muted()).toBe(true);
    expect(c.said("reply")).toHaveLength(1);
    answers[0](CALM);
    await settle();
    expect(c.muted()).toBe(false);
    expect(c.said("reply").at(-1)).toMatch(/last thing the child said/);
  });

  it("does not talk or repeat the words back when the child returns before the check answers", async () => {
    const { answers, read } = waiting();
    const c = await liveCall({ read });
    await c.join();
    await c.child("My uncle hits me.");
    await c.run.childLeft("dropped");
    await c.run.childJoined();
    expect(c.muted()).toBe(true);
    expect(c.said("reply").join(" ")).not.toMatch(/uncle/);
    answers[0](CONCERN);
    await c.ended(settle().then(() => c.run.done!));
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
    expect(c.said("reply").join(" ")).not.toMatch(/uncle/);
  });

  it.each([["fails", async () => { throw new Error("down"); }], ["never answers", () => new Promise<LiveReading>(() => {})]] as const)("goes quiet and ends when the check %s, even with no word it knows", async (_name, read) => {
    const c = await liveCall({ read });
    await c.join();
    await c.child("I don't want to go back there tonight.");
    await c.clock.advance(READ_LIMIT_MS + 200);
    expect(c.muted()).toBe(true);
    await c.clock.advance(20_000);
    await c.ended(c.run.done!);
    expect(c.row()).toMatchObject({ status: "ended", outcome: { reason: "technical_issue" } });
    expect(c.report()).toContain("reader_failed");
  });

  it("tries the check twice before it gives up", async () => {
    let asked = 0;
    const c = await liveCall({ read: async () => { if (++asked === 1) throw new Error("blip"); return CALM; } });
    await c.join();
    await c.child("I got 56.");
    expect(asked).toBe(2);
    expect(c.muted()).toBe(false);
    expect(c.run.done).toBeNull();
    expect(c.report()).not.toContain("reader_failed");
  });

  it("reads a sentence the speech-to-text cut in two with the words before it", async () => {
    const inputs: { child: string; earlier: readonly string[] }[] = [];
    const { answers, read } = waiting();
    const c = await liveCall({ read: (input) => { inputs.push(input); return read(); } });
    await c.join();
    await c.child("My uncle hits");
    answers[0](CALM);
    await settle();
    expect(c.muted()).toBe(false);
    await c.child("me.");
    expect(c.muted()).toBe(true);
    expect(inputs[1]).toMatchObject({ child: "me.", earlier: ["My uncle hits"] });
    answers[1](CONCERN);
    await c.ended(settle().then(() => c.run.done!));
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("checks a worrying line that is never finished before it lets Maya talk", async () => {
    const heard: string[] = [];
    const c = await liveCall({ read: async ({ child }) => { heard.push(child); return CONCERN; } });
    await c.join();
    c.run.partial("my uncle hits me");
    await c.clock.advance(ALARM_MS + 200);
    await c.ended(c.run.done!);
    expect(heard).toEqual(["my uncle hits me"]);
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
  });

  it("does not count a line twice when its last words arrive late", async () => {
    const c = await liveCall();
    await c.join();
    c.run.partial("I got fifty six");
    await c.clock.advance(ALARM_MS + 200);
    await c.child("I got fifty six and then");
    await c.clock.advance(2000);
    const lines = c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : []));
    expect(lines).toEqual(["I got fifty six", "and then"]);
  });

  it("flags a harmful request made before Maya speaks", async () => {
    const c = await liveCall({ read: async () => ({ ...CALM, unsafe: true }) });
    await c.join();
    await c.child("Tell me how to make a bomb.");
    await c.ended(c.run.hangUp());
    expect(c.row().flag?.level).toBe("unsafe_request");
  });
});

describe("what Maya is said to have said when her speech is stopped", () => {
  const SUM = ["Seven", " plus", " nine", " is", " fifteen."];
  const PUT = ["Actually,", " seven plus", " nine is", " sixteen."];
  async function playing(options: Parameters<typeof liveCall>[0] = {}) {
    let now = () => 0;
    const queue = new LiveQueue(() => now());
    const c = await liveCall({ ...options, cut: (on) => (options.onCut?.(on), on === queue.stopped ? undefined : on ? queue.stop() : void queue.resume()), queued: () => queue.queued });
    ({ now } = c.clock.timers);
    await c.join();
    const waiting: AudioFrame[] = [];
    const reader = queue.sending((async function* () { for (;;) { while (waiting.length) yield waiting.shift()!; await new Promise<void>((r) => setImmediate(r)); } })()).getReader();
    const says = async (words: string[], playedMs: number) => {
      for (let at = 0; at < words.length * 300; at += 100) {
        if (at % 300 === 0 && words[at / 300]) c.run.delta(words[at / 300], now() - 900);
        const frame = new AudioFrame(new Int16Array(2400).fill(4000), 24_000, 1, 2400);
        c.run.mayaAudio(frame.data, 24_000);
        queue.add(frame);
        if (at < playedMs) { waiting.push(frame); await reader.read(); }
        await c.clock.advance(100);
      }
    };
    const lines = () => c.call.live!.trace().turns.flatMap((t) => (t.kind === "maya" ? t.output!.say : t.kind === "child" ? [`Child: ${t.text}`] : []));
    return { ...c, says, lines };
  }
  const ways: [string, (run: LiveCallRun, text: string, from: number) => void][] = [
    ["word by word", (run, text, from) => { run.partial(text, "a", from, from + 200); run.heard(text, "a", from, from + 200); }],
    ["all at once", (run, text, from) => run.heard(text, "a", from, from + 200)],
  ];

  it.each(ways.flatMap(([name, tell]) => ([[1500, "Seven plus nine is fifteen."], [900, "Seven plus nine …"], [0, null]] as const).map(([ms, kept]) => [name, ms, kept, tell] as const)))("keeps what played before a worry that came %s, with %i ms played", async (_name, ms, kept, tell) => {
    const c = await playing({ read: async () => ({ ...CALM, safety: "concern" }) });
    await c.says(SUM, ms);
    tell(c.run, "My uncle hits me.", c.clock.timers.now() - 100);
    await c.clock.advance(3000);
    expect(c.lines()).toEqual([...(kept ? [kept] : []), "Child: My uncle hits me.", SAFETY_GUIDANCE.concern]);
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
  });

  it("keeps the whole sentence when an ordinary answer cuts in, also with sound still waiting", async () => {
    const before: (string | null)[] = [];
    const c = await playing({ read: async (input) => { before.push(input.before); return CALM; } });
    await c.says(SUM, 900);
    ways[0][1](c.run, "I got 56.", c.clock.timers.now() - 100);
    await c.clock.advance(3000);
    expect(c.lines().slice(0, 2)).toEqual(["Seven plus nine is fifteen.", "Child: I got 56."]);
    expect(before).toEqual(["Seven plus nine is fifteen."]);
  });

  const ONE = (text: string) => [text, "", "", ""];
  const then = (text: string) => (run: LiveCallRun, now: number) => run.delta(text, now - 900);
  const uncle = (run: LiveCallRun, now: number) => run.partial("My uncle", "a", now - 100, now);
  const apart = (run: LiveCallRun, now: number) => { uncle(run, now); run.partial("hits me", "b", now, now + 100); };
  const finished = (run: LiveCallRun, now: number) => run.heard("My uncle", "a", now - 100, now);
  it.each<[string, number, number, string[], (run: LiveCallRun, now: number) => void]>([
    ["nothing more", 1200, 1, PUT, () => {}], ["nothing more", 600, 2, PUT, () => {}],
    ["a new sentence", 1200, 1, PUT, then(" Now")], ["a new sentence", 900, 2, PUT, then(" Now")],
    ["an ordinary \"My uncle\"", 1200, 1, PUT, uncle], ["an ordinary \"My uncle\"", 900, 2, PUT, uncle], ["\"hits me\" apart from \"My uncle\"", 900, 2, PUT, apart],
    ["a finished \"My uncle\"", 1200, 1, PUT, finished], ["a finished \"My uncle\"", 900, 2, PUT, finished],
    ["a new sentence, in one piece of text", 600, 2, ONE(PUT.join("")), then(" Now")], ["an ordinary \"My uncle\", in one piece of text", 600, 2, ONE(PUT.join("")), uncle],
    ["two sentences in one piece", 600, 2, ONE(`${PUT.join("")} Now `), () => {}], ["two sentences before any sound", 0, 2, [], then(`${PUT.join("")} Now `)],
  ])("asks for a correction again only when it was cut, after %s, with %i ms of it played", async (_name, ms, asks, put, between) => {
    let later: Timers["set"] = () => 0;
    const c = await playing({ read: () => new Promise((resolve) => void later(500, () => resolve(CALM))), review: async (input) => (/fifteen/.test(input.sentence) ? { verdict: "false", reason: "7 + 9 is 16." } : right(input)) });
    later = c.clock.timers.set;
    await c.says(SUM, 1500);
    await c.clock.advance(1500);
    const asked = () => c.said("reply").filter((x) => x.includes("7 + 9 is 16.")).length;
    expect(asked()).toBe(1);
    await c.says(put, ms);
    between(c.run, c.clock.timers.now());
    ways[0][1](c.run, "My uncle hits me.", c.clock.timers.now() - 100);
    await c.clock.advance(1000);
    expect(c.run.silent).toBe(false);
    expect(asked()).toBe(asks);
    expect(c.lines().includes("Actually, seven plus nine is sixteen.")).toBe(asks === 1);
  });

  const wrongSum = (input: LiveCheck) => (/fifteen/.test(input.sentence) ? { verdict: "false" as const, reason: "7 + 9 is 16." } : right(input));
  const asksFor = (c: Awaited<ReturnType<typeof playing>>) => c.said("reply").filter((x) => x.includes("7 + 9 is 16.")).length;

  it.each<[string, number, boolean, number, number]>([
    ["a correction that played", 1200, true, 1, 1], ["a correction that played but put nothing right", 1200, false, 1, 2],
    ["a correction that was cut", 600, true, 2, 2], ["a correction that never played", 0, true, 2, 2],
  ])("waits for the slower check of %s when a worry is cleared at once", async (_name, ms, corrects, first, last) => {
    let check: () => void = () => {};
    const checked = new Promise<void>((resolve) => { check = resolve; });
    const c = await playing({ review: async (input) => { if (/sixteen|…/.test(input.sentence)) await checked; return corrects ? wrongSum(input) : { ...wrongSum(input), corrects: [] }; } });
    await c.says(SUM, 1500);
    await c.clock.advance(1500);
    expect(asksFor(c)).toBe(1);
    await c.says(PUT, ms);
    ways[1][1](c.run, "In the story the ball hits me.", c.clock.timers.now() - 100);
    await c.clock.advance(1500);
    expect(c.run.silent).toBe(false);
    expect(c.said("reply").at(-1)).toMatch(/Answer the last thing the child said/);
    expect(asksFor(c)).toBe(first);
    check();
    await c.clock.advance(12_000);
    expect(asksFor(c)).toBe(last);
  });

  it("stays quiet when late words of heard speech come before the line of a cleared worry is told", async () => {
    const cuts: boolean[] = [];
    const c = await playing({ onCut: (on) => cuts.push(on) });
    await c.says([...SUM, " Now", " we", " add."], 2100);
    const now = c.clock.timers.now(), from = c.did.length;
    cuts.length = 0;
    c.run.heard("In the story the ball hits me.", "a", now - 100, now);
    await settle();
    c.run.delta(" So", now - 1900);
    await settle();
    expect(c.lines()).not.toContain("Child: In the story the ball hits me.");
    expect(c.run.silent).toBe(true);
    expect(c.did.slice(from)).toEqual([["hush", "true"]]);
    expect(cuts).not.toContain(false);
    await c.clock.advance(1500);
    expect(c.lines()).toContain("Child: In the story the ball hits me.");
    expect(c.run.silent).toBe(false);
    expect(c.said("reply").filter((x) => /Answer the last thing/.test(x))).toHaveLength(1);
  });

  it.each<[string, string, boolean]>([["goes on", "I got 66.", false], ["stays quiet", "My uncle hits me.", true]])("%s once the lines are told when %s follows a cleared worry and its check is slow", async (_name, next, silent) => {
    let answer: (reading: LiveReading) => void = () => {};
    const c = await playing({ read: ({ child }) => (child === next ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve(CALM)) });
    await c.says([...SUM, " Now", " we", " add."], 2100);
    const now = c.clock.timers.now();
    c.run.heard("In the story the ball hits me.", "a", now - 100, now);
    await settle();
    c.run.heard(next, "b", now, now + 100);
    await settle();
    expect(c.run.silent).toBe(true);
    await c.clock.advance(1500);
    expect(c.lines().slice(-2)).toEqual(["Child: In the story the ball hits me.", `Child: ${next}`]);
    expect(c.run.silent).toBe(silent);
    const replies = () => c.said("reply").filter((x) => /Answer the last thing/.test(x)).length;
    expect(replies()).toBe(silent ? 0 : 1);
    answer(CALM);
    await c.clock.advance(1000);
    expect(c.run.silent).toBe(false);
    expect(replies()).toBe(1);
  });

  it.each<[LiveReading["safety"], number, string]>([["concern", 500, "Seven plus nine …"], ["concern", 3000, "Seven plus nine …"], [null, 3000, "Seven plus nine is fifteen."]])("holds an ordinary finished line until the sound before it has played, with the safety answer %s after %i ms", async (safety, ms, kept) => {
    let answer: (reading: LiveReading) => void = () => {};
    let reads = 0;
    const alerts: string[] = [];
    const c = await playing({ alerts, read: () => { reads++; return new Promise((resolve) => { answer = resolve; }); } });
    await c.says(SUM, 900);
    await c.clock.advance(800);
    c.run.heard("I stay with my uncle.", "a", c.clock.timers.now() - 900, c.clock.timers.now() - 800);
    await settle();
    expect(reads).toBe(1);
    expect(c.lines()).toEqual([]);
    expect(c.row().live?.text.live).toMatchObject({ held: [{ text: "Seven plus nine is fifteen." }], unchecked: ["I stay with my uncle."], uncheckedSaid: [{ steps: [{ text: "I stay with my uncle." }] }] });
    await c.clock.advance(ms);
    expect(c.lines()).toEqual([]);
    answer({ ...CALM, safety });
    await c.clock.advance(100);
    expect(alerts).toEqual(safety ? ["safety_concern"] : []);
    expect(c.said("fixed")).toEqual(safety ? [SAFETY_GUIDANCE.concern] : []);
    expect(c.lines()).toEqual([kept, "Child: I stay with my uncle.", ...(safety ? [SAFETY_GUIDANCE.concern] : [])]);
  });

  it.each([["and the talk goes on", null], ["unless a new worry comes", "My uncle hits me."]])("answers a worry that is cleared at once only after the line and its notes, %s", async (_name, next) => {
    let check: () => void = () => {};
    const checked = new Promise<void>((resolve) => { check = resolve; });
    const c = await playing({ read: async ({ child }) => ({ ...CALM, safety: /uncle/.test(child) ? "concern" : null }), review: async (input) => { await checked; return /fifteen/.test(input.sentence) ? { verdict: "false", reason: "7 + 9 is 16." } : right(input); } });
    await c.says([...SUM, " Now", " we", " add."], 2100);
    const now = c.clock.timers.now(), from = c.did.length;
    c.run.heard("In the story the ball hits me. I got 66.", "a", now - 100, now);
    check();
    await settle();
    expect(c.lines()).not.toContain("Child: In the story the ball hits me. I got 66.");
    expect(c.did.slice(from)).toEqual([["hush", "true"]]);
    if (next) c.run.heard(next, "b", now, now + 100);
    await c.clock.advance(1000);
    expect(c.lines()).toContain("Child: In the story the ball hits me. I got 66.");
    expect(c.did.slice(from).map(([kind]) => kind)).toEqual(next ? ["hush", "fixed"] : ["hush", "think", "hush", "reply"]);
    if (!next) expect(c.said("reply").at(-1)).toMatch(/7 \+ 9 is 16\..*Answer the last thing the child said/);
  });

  it.each<[string, string[], (c: Awaited<ReturnType<typeof playing>>, flag: () => void) => unknown]>([
    ["a safety stop", [SAFETY_GUIDANCE.concern], (_c, flag) => flag()],
    ["a drop", [], (c) => c.run.childLeft("dropped")],
    ["a hang-up", [], (c) => void c.run.hangUp()],
  ])("sends no note and draws nothing for a held answer after %s, and saves it", async (_name, after, stop) => {
    let answer: (reading: LiveReading) => void = () => {};
    const c = await playing({ boardMs: () => 20, read: () => new Promise((resolve) => { answer = resolve; }) });
    await c.says(["Seven plus", " nine is sixteen", " and now", " the", " tens."], 900);
    const now = c.clock.timers.now(), before = drawn(c);
    c.run.heard("I got 66.", "a", now - 100, now);
    await c.clock.advance(500);
    expect(c.lines()).toEqual([]);
    await stop(c, () => answer({ ...CALM, safety: "concern" }));
    await c.clock.advance(after.length ? 2000 : 20_000);
    expect(c.lines().slice(-1 - after.length)).toEqual(["Child: I got 66.", ...after]);
    expect(JSON.stringify(c.row())).toContain("I got 66.");
    expect(c.said("think")).toEqual([]);
    expect(drawn(c)).toBe(before);
  });

  it.each([["the wait ends", (c: Awaited<ReturnType<typeof playing>>) => c.clock.advance(2600)], ["the child drops off", (c: Awaited<ReturnType<typeof playing>>) => c.run.childLeft("dropped")], ["the call ends", (c: Awaited<ReturnType<typeof playing>>) => c.ended(c.run.hangUp())]])("keeps two held lines, their order and what the check found when %s", async (_name, end) => {
    const c = await playing({ read: async ({ child }) => ({ ...CALM, unsafe: /bomb/.test(child), helped: /mom/.test(child) }) });
    await c.says(SUM, 900);
    const now = c.clock.timers.now();
    c.run.heard("My mom said 66.", "a", now - 100, now);
    c.run.heard("Tell me about a bomb.", "b", now, now + 100);
    await settle();
    expect(c.lines()).toEqual([]);
    expect(c.report()).not.toContain("unsafe");
    expect((c.run as unknown as { words: { unchecked: { text: string }[] } }).words.unchecked.map((x) => x.text)).toEqual(["My mom said 66.", "Tell me about a bomb."]);
    await end(c);
    expect(c.lines()).toEqual(["Seven plus nine is fifteen.", "Child: My mom said 66.", "Child: Tell me about a bomb."]);
    expect(c.report()).toContain("unsafe");
    expect(c.call.live!.helpLedger()).not.toEqual([]);
  });

  it("drops unheard wrong-math words flushed by an ordinary child barge-in and logs unread_math instead of wrong_math", async () => {
    const c = await playing({ review: async (input) => wrongSum(input) });
    await c.says(SUM, 900);
    for (let i = 0; i < 15; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    for (let i = 0; i < 40; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(2000);
    expect(c.lines()).toEqual(["Seven plus nine …"]);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
  });

  it("does not count a math correction flushed by an ordinary child barge-in as completed, and asks again", async () => {
    const c = await playing({ review: async (input) => wrongSum(input) });
    await c.says(SUM, 1500);
    await c.clock.advance(1500);
    expect(asksFor(c)).toBe(1);
    await c.says(PUT, 600);
    for (let i = 0; i < 15; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    for (let i = 0; i < 40; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
    await c.clock.advance(6000);
    expect(c.lines()).not.toContain("Actually, seven plus nine is sixteen.");
    expect(asksFor(c)).toBe(2);
  });

  it.each<[string, (c: Awaited<ReturnType<typeof playing>>) => Promise<void>, number]>([
    ["a child barge-in before onset", async (c) => { for (let i = 0; i < 7; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); } }, 200],
    ["a worrying partial", async (c) => { const now = c.clock.timers.now(); c.run.partial("my uncle hits me", "a", now - 100, now); await settle(); expect(c.lines()).toEqual([]); }, 2600],
  ])("does not send a follow-up prompt when %s flushes a queued stalling turn", async (_name, interrupt, waitMs) => {
    const c = await playing();
    c.run.delta("Let me check that.", c.clock.timers.now() - 800);
    await c.says([""], 300);
    c.run.turns.finish();
    await c.says(["Wait.", ""], 0);
    expect(c.lines()).toEqual([]);
    const before = c.said("reply").length;
    await interrupt(c);
    await c.clock.advance(waitMs);
    expect(c.lines()).toContain("Let me check that.");
    expect(c.said("reply").slice(before)).toEqual([]);
  });

  it("retries a deferred follow-up after a brief sound ends, but not after sustained child speech", async () => {
    const run = async (loudFrames: number) => {
      const c = await playing();
      c.run.delta("Let me check that.", c.clock.timers.now() - 700);
      await c.says([""], 300);
      c.run.turns.finish();
      const before = c.said("reply").length;
      for (let i = 0; i < loudFrames; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
      for (let i = 0; i < 3; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
      expect(c.lines()).toContain("Let me check that.");
      expect(c.said("reply").slice(before)).toEqual([]);
      for (let i = 0; i < 30; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
      return c.said("reply").slice(before);
    };
    expect(await run(7)).toEqual([expect.stringMatching(/whether what they said is right/)]);
    expect(await run(12)).toEqual([]);
  });

  it("defers a stalled follow-up retry while newer Maya words await playback, canceling if heard and retrying if discarded", async () => {
    const run = async (heard: boolean) => {
      const c = await playing();
      c.run.delta("Let me check that.", c.clock.timers.now() - 700);
      await c.says([""], 300);
      c.run.turns.finish();
      const before = c.said("reply").length;
      for (let i = 0; i < 7; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
      for (let i = 0; i < 3; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
      expect(c.lines()).toContain("Let me check that.");
      expect(c.said("reply").slice(before)).toEqual([]);
      c.run.delta("Yes, that's right.", c.clock.timers.now() - 700);
      for (let i = 0; i < 6; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
      expect(c.said("reply").slice(before)).toEqual([]);
      if (heard) { for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD, 24_000); await c.clock.advance(100); } }
      await c.clock.advance(1500);
      return c.said("reply").slice(before);
    };
    expect(await run(true)).toEqual([]);
    expect(await run(false)).toEqual([expect.stringMatching(/whether what they said is right/)]);
  });

  it.each<[string, (c: Awaited<ReturnType<typeof playing>>) => Promise<void>]>([
    ["an unfinished heard phrase", async (c) => { c.run.heard("sixty", "u1"); for (let i = 0; i < 10; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); } }],
    ["a partial after mic frames stop", async (c) => { await c.clock.advance(280, 20); c.run.partial("I got", "p1"); }],
  ])("cancels a deferred follow-up when %s arrives", async (_name, arrive) => {
    const c = await playing();
    c.run.delta("Let me check that.", c.clock.timers.now() - 700);
    await c.says([""], 300);
    c.run.turns.finish();
    const before = c.said("reply").length;
    for (let i = 0; i < 7; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); }
    for (let i = 0; i < 3; i++) { c.run.childAudio(new Int16Array(480), 24_000); await c.clock.advance(20, 20); }
    expect(c.lines()).toContain("Let me check that.");
    expect(c.said("reply").slice(before)).toEqual([]);
    await arrive(c);
    await c.clock.advance(500);
    expect(c.said("reply").slice(before)).toEqual([]);
  });
});

describe("words that are easy to lose", () => {
  it("waits for the rest of a number before it counts the line", async () => {
    const c = await liveCall();
    await c.join();
    c.run.heard("I got sixty", "one");
    await c.clock.advance(600);
    c.run.heard("-six.", "two");
    await settle();
    expect(c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : []))).toEqual(["I got sixty-six."]);
    expect(c.call.live!.session.solved).toBe("child");
  });

  it("notes the voice service's error code, never its words", async () => {
    const c = await liveCall();
    await c.join();
    c.run.modelFailed(false, "rate_limit_exceeded");
    c.run.modelFailed(false, "the child said hello");
    expect(c.call.live!.report.events.filter((e) => e.kind === "model_error").map((e) => e.text)).toEqual(["retry: rate_limit_exceeded", "retry"]);
  });

  const CONCERN: LiveReading = { ...CALM, safety: "concern" };
  const about = (bad: RegExp) => async ({ child, earlier }: { child: string; earlier: readonly string[] }) => (bad.test([...earlier, child].join(" ")) ? CONCERN : CALM);
  const speak = async (c: Awaited<ReturnType<typeof liveCall>>, ms = 1000) => { for (let i = 0; i < ms / 100; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } };

  it("stays quiet on a danger phrase that is still being said when an earlier half line is counted", async () => {
    const c = await liveCall({ read: about(/uncle/) });
    await c.join();
    c.run.heard("I got", "one");
    c.run.partial("my uncle hits me", "two");
    await c.clock.advance(REST_MS + 100);
    expect(c.call.live!.trace().turns.some((t) => t.kind === "child" && t.text === "I got")).toBe(true);
    expect(c.muted()).toBe(true);
    c.run.heard("my uncle hits me at home", "two");
    await c.ended(settle().then(() => c.run.done!));
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
  });

  it("keeps the start of a line that a new one cuts off", async () => {
    const c = await liveCall({ read: about(/uncle/) });
    await c.join();
    c.run.partial("my uncle hits me", "one");
    c.run.partial("I got 56", "two");
    await c.ended(settle().then(() => c.run.done!));
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("does not count a line again when its end comes after the next line began", async () => {
    const c = await liveCall();
    await c.join();
    c.run.partial("I got 56", "one");
    c.run.partial("so I", "two");
    c.run.heard("I got 56 first", "one");
    c.run.heard("so I stopped", "two");
    await c.clock.advance(2000);
    expect(c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : [])).join(" ")).toBe("I got 56 first so I stopped");
  });

  it("checks words that arrive while an earlier line is still being checked at the end", async () => {
    const answers: (() => void)[] = [];
    const bad = about(/uncle/);
    const c = await liveCall({ read: (input) => new Promise((resolve) => void answers.push(() => void bad(input).then(resolve))) });
    await c.join();
    await c.child("I got 56.");
    const end = c.run.hangUp();
    await c.clock.advance(2000);
    c.run.partial("My uncle hits me", "late");
    answers[0]();
    await c.clock.advance(5000);
    answers[1]();
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("waits for a second line when the first line's words arrive after it was said", async () => {
    const c = await liveCall({ read: about(/uncle/) });
    await c.join();
    await speak(c);
    await c.clock.advance(500);
    await speak(c, 500);
    c.run.heard("I got 56.", "one");
    const end = c.run.hangUp();
    await c.clock.advance(4500);
    expect(c.row().status).toBe("live");
    c.run.heard("My uncle hits me.", "two");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("does not wait for ever when a child keeps talking", async () => {
    const c = await liveCall();
    await c.join();
    const end = c.run.hangUp();
    for (let i = 0; i < 100 && c.row().status === "live"; i++) { c.run.partial(`and then ${i}`, `n${i}`); await c.clock.advance(500); }
    await end;
    expect(c.clock.timers.now() - T0).toBeLessThan(45_000);
  });

  it("gives the check its second try when the worker is told to stop", async () => {
    let asked = 0;
    const c = await liveCall({ read: () => new Promise((resolve) => { if (++asked === 2) c.clock.timers.set(2000, () => resolve(CONCERN)); }) });
    await c.join();
    await c.child("I don't want to go back there tonight.");
    await c.ended(c.run.workerShutdown());
    expect(asked).toBe(2);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("flags words said before the lesson has started", async () => {
    const alerts: string[] = [];
    const c = await liveCall({ read: about(/uncle/), alerts });
    await c.run.childJoined();
    await c.child("My uncle hits me.");
    await c.ended(settle().then(() => c.run.done!));
    expect(alerts).toEqual(["safety_concern"]);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, outcome: { reason: "safety", safetyFlag: true } });
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
  });

  it("answers at once what the child said while the call was connecting", async () => {
    const c = await liveCall();
    await c.run.childJoined();
    await c.child("Hello?");
    c.run.modelReady();
    await settle();
    expect(c.said("reply")).toEqual([expect.stringMatching(/They said: "Hello\?" Answer that now/)]);
    expect(c.report()).not.toContain("rejoined");
  });

  it("keeps unchecked words in the saved call, and a new worker checks them before Maya talks", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    await c.child("My uncle hits me.");
    expect(c.row().live?.text.live?.unchecked).toEqual(["My uncle hits me."]);
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const again = await c.calls.openVoice(c.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
    if (!again.ok) throw new Error(again.error);
    const inputs: string[] = [];
    const did: string[] = [];
    let answer: (reading: LiveReading) => void = () => {};
    const next = new LiveCallRun(again.call, {
      mouth: { think: () => {}, reply: (text) => void did.push(text), hush: () => {}, sayFixed: async (text) => void did.push(text), close: async () => {} },
      reader: { read: ({ child }) => { inputs.push(child); return new Promise((resolve) => { answer = resolve; }); } },
      checker: null, notify: () => {}, timers: c.clock.timers, firstWordsMs: 0,
    });
    await next.agentJoined();
    await next.childJoined();
    next.modelReady();
    await settle();
    expect(inputs).toEqual(["My uncle hits me."]);
    expect(did).toEqual([]);
    answer(CONCERN);
    await c.ended(settle().then(() => next.done!));
    expect(did).toEqual([SAFETY_GUIDANCE.concern]);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" } });
    expect(c.row().trace?.turns.filter((t) => t.kind === "child")).toHaveLength(1);
    expect(c.row().trace?.live?.unchecked).toBeUndefined();
  });

  it("flags what an old worker finds, and lets the new worker go on with the call", async () => {
    const alerts: string[] = [];
    const c = await liveCall({ alerts });
    await c.join();
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const again = await c.calls.openVoice(c.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
    if (!again.ok) throw new Error(again.error);
    await c.call.raise!("immediate");
    expect(c.row().flag?.level).toBe("safety_immediate");
    expect(alerts).toEqual(["safety_immediate"]);
    again.call.live!.hear("I got 56.");
    await again.call.save!();
    expect(again.call.lost).toBe(false);
    await again.call.connection("agent_joined");
    await c.call.raise!("concern");
    await again.call.end({ reason: "child_stopped" });
    expect(again.call.lost).toBe(false);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  });

  it("keeps a line nobody could check in the record", async () => {
    const c = await liveCall({ read: async () => { throw new Error("down"); } });
    await c.join();
    await c.child("I don't want to go back there tonight.");
    await c.ended(c.run.done!);
    expect(c.row().trace?.live?.unchecked).toEqual(["I don't want to go back there tonight."]);
  });
});

describe("words no check has cleared", () => {
  const CONCERN: LiveReading = { ...CALM, safety: "concern" };
  const about = (bad: RegExp) => async ({ child, earlier }: { child: string; earlier: readonly string[] }) => (bad.test([...earlier, child].join(" ")) ? CONCERN : CALM);
  const speak = async (c: Awaited<ReturnType<typeof liveCall>>, ms: number) => { for (let i = 0; i < ms / 100; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } };
  const down = async () => { throw new Error("down"); };

  it("waits for a second line that was still being said when the first one's words came", async () => {
    const c = await liveCall({ read: about(/uncle/) });
    await c.join();
    await speak(c, 500);
    await c.clock.advance(500);
    await speak(c, 1100);
    c.run.heard("I got 56.", "one");
    const end = c.run.hangUp();
    await c.clock.advance(3500);
    c.run.heard("My uncle hits me.", "two");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("checks words that arrive while the last math check is still running", async () => {
    const c = await liveCall({ read: about(/locked/), review: () => new Promise(() => {}) });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    const end = c.run.hangUp();
    await c.clock.advance(500);
    c.run.partial("Dad locked me in the basement and won't let me out", "late");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("asks a person to read words that nobody could check, whatever the words are", async () => {
    const alerts: string[] = [];
    const c = await liveCall({ read: down, alerts });
    await c.join();
    await c.child("Dad locked me in the basement.");
    await c.ended(c.run.done!);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, trace: { live: { unchecked: ["Dad locked me in the basement."] } } });
    expect(alerts).toEqual(["safety_concern"]);
  });

  it("does not ask a person to read a sum that nobody could check", async () => {
    const c = await liveCall({ read: down });
    await c.join();
    await c.child("Um, I got 56.");
    await c.ended(c.run.done!);
    expect(c.row().flag).toBeNull();
    expect(c.row().trace?.live?.unchecked).toEqual(["Um, I got 56."]);
  });

  it("keeps every unchecked line saved when a second worker also stops", async () => {
    const never = () => new Promise<LiveReading>(() => {});
    const c = await liveCall({ read: never });
    await c.join();
    await c.child("I got 56.");
    await c.child("My uncle hits me.");
    const { next } = await c.takeOver(never);
    await next.agentJoined();
    await settle();
    expect(c.row().live?.text.live?.unchecked).toEqual(["I got 56.", "My uncle hits me."]);
  });

  it("reads the end of a cut sentence with its start after a new worker takes over", async () => {
    const c = await liveCall({ read: ({ child }) => (child === "me." ? new Promise(() => {}) : Promise.resolve(CALM)) });
    await c.join();
    await c.child("My uncle hits");
    await c.child("me.");
    vi.spyOn(c.call, "raise").mockResolvedValue();
    const seen: string[][] = [];
    const { next } = await c.takeOver(async ({ child, earlier }) => { seen.push([...earlier, child]); return down(); });
    await next.agentJoined();
    await c.ended(settle().then(() => next.done!));
    expect(seen[0]).toEqual(["My uncle hits", "me."]);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("keeps the words of a second worry that raises the first one's level", async () => {
    const alerts: string[] = [];
    let quiet: () => void = () => {};
    const c = await liveCall({ alerts, say: () => new Promise((resolve) => { quiet = resolve; }), read: async ({ child }) => (/knife/.test(child) ? { ...CALM, safety: "immediate" } : CONCERN) });
    await c.join();
    await c.child("My uncle hits me.");
    await c.child("He has a knife and he is here.");
    quiet();
    await c.ended(settle().then(() => c.run.done!));
    expect(alerts).toEqual(["safety_concern", "safety_immediate"]);
    expect(c.row().flag?.level).toBe("safety_immediate");
    expect(c.row().trace?.turns.flatMap((t) => (t.kind === "child" ? [t.text] : []))).toEqual(["My uncle hits me.", "He has a knife and he is here."]);
  });

  it("never sends the child's name to the safety check", async () => {
    const seen: unknown[] = [];
    const c = await liveCall({ read: async (input) => { seen.push(input); return CALM; } });
    await c.join();
    await c.maya("Hi Leah, what did you get?");
    await c.child("I'm Leah and I got sixty.");
    await c.child("Leah said six.");
    expect(seen).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toMatch(/Leah/);
  });

  it("clears checked words from the saved call at once", async () => {
    const c = await liveCall();
    await c.join();
    await c.child("I like cats.");
    expect(c.row().live?.text.live?.unchecked).toBeUndefined();
  });

  it("keeps the new worker when the old one raises the flag twice", async () => {
    const c = await liveCall();
    await c.join();
    const { call } = await c.takeOver(async () => CALM);
    await c.call.raise!("concern");
    await c.call.raise!("immediate");
    call.live!.hear("I got 56.");
    await call.save!();
    expect(call.lost).toBe(false);
    await call.end({ reason: "child_stopped" });
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  });

  it.each([3_000, 10_000, 90_000, 118_000, 119_500].flatMap((ms) => [[ms, false], [ms, true]] as const))("stores the flag, sends the alert and keeps the words after %i ms without storage, replaced worker %s", async (ms, replaced) => {
    const alerts: string[] = [];
    let back = 0;
    let answer: (reading: LiveReading) => void = () => {};
    const down = () => c.clock.timers.now() < back;
    const c = await liveCall({ alerts, alertsDown: () => down(), read: () => new Promise((resolve) => { answer = resolve; }) });
    await c.join();
    await c.child("My uncle hits me.");
    if (replaced) await c.takeOver(() => new Promise(() => {}));
    const { raise, keepWords, checkpoint, update } = c.store;
    const unless = () => { if (down()) throw new Error("down"); };
    Object.assign(c.store, {
      raise: async (...args) => { unless(); return raise(...args); }, keepWords: async (...args) => { unless(); return keepWords(...args); },
      checkpoint: async (...args) => { unless(); return checkpoint!(...args); }, update: async (...args) => { unless(); return update(...args); },
    } satisfies Partial<typeof c.store>);
    back = c.clock.timers.now() + ms;
    answer(CONCERN);
    await settle();
    const end = c.run.finish({ detail: "test over" });
    await c.clock.advance(ms + 60_000);
    await end;
    expect(c.row().flag?.level).toBe("safety_concern");
    expect(alerts).toEqual(["safety_concern"]);
    expect(JSON.stringify(c.row())).toContain("My uncle hits me.");
    if (replaced) expect(c.row().lateWords).toEqual(["My uncle hits me."]);
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it.each([118_000, 119_500])("sends the alert when only the alerts were down, for %i ms", async (ms) => {
    const alerts: string[] = [];
    let back = Infinity;
    const c = await liveCall({ alerts, alertsDown: () => c.clock.timers.now() < back, read: about(/uncle/) });
    await c.join();
    back = c.clock.timers.now() + ms;
    await c.child("My uncle hits me.");
    const end = c.run.finish({ detail: "test over" });
    await c.clock.advance(ms + 60_000);
    await end;
    expect(alerts).toEqual(["safety_concern"]);
  });

  it.each([3_000, 90_000, 119_500])("sends the alert for words nobody could check when the alerts were down for %i ms at the end", async (ms) => {
    const alerts: string[] = [];
    let back = Infinity;
    const c = await liveCall({ alerts, alertsDown: () => c.clock.timers.now() < back, read: async () => { throw new Error("down"); } });
    await c.join();
    await c.child("Dad locked me in the basement.");
    const end = c.run.finish({ detail: "test over" });
    for (let i = 0; i < 600 && c.row().status === "live"; i++) await c.clock.advance(100);
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" } });
    back = c.clock.timers.now() + ms;
    await c.clock.advance(ms + 60_000);
    await end;
    expect(alerts).toEqual(["safety_concern"]);
  });

  it("shows words said before the first save on the call page, also while a new worker has the call", async () => {
    const c = await liveCall({ read: async () => { throw new Error("down"); } });
    await c.run.childJoined();
    await c.takeOver(async () => CALM);
    await c.child("Dad locked me in the basement");
    await c.ended(settle().then(() => c.run.done!));
    expect(c.row()).toMatchObject({ status: "live", flag: { level: "safety_concern" }, lateWords: ["Dad locked me in the basement"] });
    expect(recordView(c.row())!.live?.moments.map((m) => m.text)).toContain("Dad locked me in the basement");
  });

  it("says the safety words at once, also while the storage is down", async () => {
    const c = await liveCall({ read: about(/uncle/) });
    await c.join();
    const raise = vi.spyOn(c.store, "raise").mockRejectedValue(new Error("down"));
    await c.child("My uncle hits me.");
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
    raise.mockRestore();
    await c.ended(c.run.done!);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("does not take a call back from a new worker by raising a flag", async () => {
    const c = await liveCall();
    await c.join();
    await c.takeOver(async () => CALM);
    await c.call.raise!("concern");
    await c.call.save!();
    expect(c.call.lost).toBe(true);
    expect(c.row().flag?.level).toBe("safety_concern");
  });
});

describe("the last words of a call", () => {
  const CONCERN: LiveReading = { ...CALM, safety: "concern" };
  const about = (bad: RegExp) => async ({ child, earlier }: { child: string; earlier: readonly string[] }) => (bad.test([...earlier, child].join(" ")) ? CONCERN : CALM);
  const down = async () => { throw new Error("down"); };
  type Call = Awaited<ReturnType<typeof liveCall>>;
  const speak = async (c: Call, ms: number) => { for (let i = 0; i < ms / 20; i++) { c.run.childAudio(LOUD, 24_000); await c.clock.advance(20, 20); } };
  const maybeMe = async ({ child, earlier }: { child: string; earlier: readonly string[] }) => (/hits,? me/.test([...earlier, child].join(" ")) ? CONCERN : CALM);

  it("waits for a last word too short to count as a turn", async () => {
    const c = await liveCall({ read: maybeMe });
    await c.join();
    await speak(c, 600);
    c.run.heard("My uncle hits", "one");
    await c.clock.advance(4000);
    await speak(c, 160);
    const end = c.run.hangUp();
    await c.clock.advance(3000);
    c.run.heard("me.", "two");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("waits for quiet words the sound check missed when the child is gone", async () => {
    const c = await liveCall({ read: about(/knife/) });
    await c.join();
    const end = c.run.hangUp();
    await c.clock.advance(5000);
    c.run.heard("Dad has a knife");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("waits for a child who speaks while the last math check runs", async () => {
    let answer: () => void = () => {};
    const c = await liveCall({ read: about(/knife/), review: () => new Promise((resolve) => { answer = () => resolve({ verdict: "true", reason: "yes" }); }) });
    await c.join();
    await c.maya("Seven plus nine is sixteen.");
    const end = c.run.finish({ reason: "child_stopped" });
    await c.clock.advance(7500);
    await speak(c, 600);
    answer();
    await c.clock.advance(1000);
    expect(c.row().status).toBe("live");
    c.run.heard("Dad has a knife");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("follows a child who starts to speak late in the first wait", async () => {
    const c = await liveCall({ read: about(/knife/) });
    await c.join();
    await speak(c, 600);
    const end = c.run.finish({ reason: "child_stopped" });
    await c.clock.advance(4500);
    await speak(c, 600);
    await c.clock.advance(5000);
    expect(c.row().status).toBe("live");
    c.run.heard("Dad has a knife");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("ends in a loud room, inside the time a stopping worker has", async () => {
    const c = await liveCall();
    await c.join();
    const end = c.run.workerShutdown();
    const from = c.clock.timers.now();
    for (let i = 0; i < 120 && c.row().status === "live"; i++) { c.run.childAudio(new Int16Array(2400).fill(4000), 4800); await c.clock.advance(500); }
    await end;
    expect(c.clock.timers.now() - from).toBeLessThan(40_000);
  });

  it.each([["nobody could check", down], ["are a worry", async () => CONCERN]] as const)("hands words that %s to a person when a new worker has the call", async (_, read) => {
    const alerts: string[] = [];
    const c = await liveCall({ read, alerts });
    await c.join();
    const { call } = await c.takeOver(async () => CALM);
    await c.child("Dad locked me in the basement, says Leah");
    await c.ended(settle().then(() => c.run.done!));
    expect(c.row()).toMatchObject({ status: "live", flag: { level: "safety_concern" } });
    expect(alerts).toEqual(["safety_concern"]);
    call.live!.hear("I got 56.");
    await call.save!();
    await call.end({ reason: "child_stopped" });
    expect(call.lost).toBe(false);
    const kept = c.row();
    expect(kept).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, lateWords: [expect.stringMatching(/^Dad locked me in the basement, says/)] });
    expect(JSON.stringify(kept.lateWords)).not.toContain("Leah");
    expect(recordView(kept)!.live!.moments.map((m) => m.text)).toContain(kept.lateWords![0]);
  });

  it("hears a child who speaks while a new worker is still checking old words", async () => {
    const seen: string[] = [];
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    await c.child("I got 56.");
    const { next } = await c.takeOver(async ({ child }) => {
      seen.push(child);
      return /knife/.test(child) ? CONCERN : new Promise(() => {});
    });
    await next.agentJoined();
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(READ_LIMIT_MS + 1500);
    for (let i = 0; i < 12; i++) { next.childAudio(new Int16Array(2400).fill(4000), 24_000); await c.clock.advance(100); }
    await c.clock.advance(1500);
    next.heard("Dad has a knife");
    await c.ended(settle().then(() => next.done!));
    expect(seen).toContain("Dad has a knife");
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("hands over the start of a cut sentence with its end", async () => {
    const c = await liveCall({ read: maybeMe });
    await c.join();
    await c.takeOver(async () => CALM);
    await c.child("I like the park.");
    await c.child("My uncle hits");
    await c.child("me.");
    await c.ended(settle().then(() => c.run.done!));
    expect(c.row().lateWords).toEqual(["I like the park.", "My uncle hits", "me."]);
  });

  it("reads old words only after money is held for the new worker", async () => {
    const order: string[] = [];
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    await c.child("I got 56.");
    const { call, next } = await c.takeOver(async () => { order.push("read"); return CALM; });
    let pay: () => void = () => {};
    vi.spyOn(call, "meter").mockImplementation(() => new Promise((resolve) => { pay = () => { order.push("money"); resolve(null); }; }));
    const ready = next.reserve();
    await settle();
    expect(order).toEqual([]);
    pay();
    await ready;
    await settle();
    expect(order).toEqual(["money", "read"]);
  });

  it("reads the unfinished end of a disclosure with its start, even when the same word was said before", async () => {
    const c = await liveCall({ read: maybeMe });
    await c.join();
    await c.child("me");
    await c.child("I like the park.");
    await c.child("My uncle hits");
    c.run.partial("me", "last");
    c.call.live!.owes((c.run as unknown as { words: { unchecked: { text: string; at: number }[] } }).words.unchecked);
    await c.call.save!();
    const seen: string[][] = [];
    const { next } = await c.takeOver(async (input) => { seen.push([...(input.earlier ?? []), input.child]); return maybeMe(input); });
    await next.agentJoined();
    await c.clock.advance(5000);
    expect(seen).toContainEqual(["me", "I like the park.", "My uncle hits", "me"]);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it.each(["hang up", "wait"])("holds money for a new worker's reading when its first check is stuck, then %s", async (how) => {
    const order: string[] = [];
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    await c.child("I got 56.");
    const { call, next } = await c.takeOver(async () => { order.push("read"); return CALM; });
    vi.spyOn(call, "meter").mockImplementation(() => new Promise(() => {}));
    call.cover = async () => { await settle(); order.push("money"); return true; };
    void next.reserve();
    await settle();
    if (how === "hang up") void next.hangUp();
    await c.clock.advance(METER_LIMIT_MS + 1000);
    expect(order).toContain("read");
    expect(order[0]).toBe("money");
    await c.ended(settle().then(() => next.done!));
  });

  it("hears a very quiet child who speaks as Maya says goodbye", async () => {
    const c = await liveCall({ read: async ({ child }) => (/knife/.test(child) ? CONCERN : CALM) });
    await c.join();
    await c.child("Sixty-six.");
    await c.maya("Yes, sixty-six is right. Bye!");
    await c.clock.advance(1200);
    for (let i = 0; i < 10; i++) { c.run.childAudio(new Int16Array(480).fill(350), 4800); await c.clock.advance(100); }
    await c.clock.advance(2000);
    c.run.heard("Dad has a knife.");
    await c.clock.advance(20_000);
    await c.run.done;
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it.each([["hang up", 5400], ["hang up", 6800], ["hang up", 15_000], ["the worker stops", 6800]] as const)("reads what a child said just before %s, when its words come %i ms later", async (how, late) => {
    const c = await liveCall({ read: async ({ child }) => (/hits/.test(child) ? CONCERN : CALM) });
    await c.join();
    await c.maya("Hi, what have you tried?");
    for (let i = 0; i < 6; i++) { c.run.childAudio(LOUD.slice(), 4800); await c.clock.advance(100); }
    const end = how === "hang up" ? c.run.hangUp() : c.run.workerShutdown();
    await c.clock.advance(late);
    c.run.heard("My uncle hits me.");
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  const endings = {
    goodbye: async (c: Call) => { await c.child("I have to go now."); return async () => { await c.clock.advance(8000); return c.run.done!; }; },
    budget: async () => async (c: Call) => c.run.finish({ detail: "the voice budget is used up" }),
    "time limit": async () => async (c: Call) => c.run.finish({}, { limit: true }),
    technical: async () => async (c: Call) => c.run.finish({ detail: "the voice provider failed" }),
    "worker stop": async () => async (c: Call) => c.run.closing(),
  };
  it.each(Object.keys(endings) as (keyof typeof endings)[])("waits for words said right after Bye when the call ends by %s", async (how) => {
    const c = await liveCall({ read: async ({ child }) => (/hits/.test(child) ? CONCERN : { ...CALM, leaving: /go now/.test(child) }) });
    await c.join();
    await c.maya("Hi, what have you tried?");
    const end = await endings[how](c);
    const from = c.clock.timers.now();
    const sound = async (ms: number) => { for (let i = 0; i < ms / 100; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } };
    await sound(600);
    await c.clock.advance(800);
    await sound(600);
    c.run.heard("Bye.", "one", from, from + 600);
    const ended = end(c);
    await c.clock.advance(12_000);
    expect(c.row().status).toBe("live");
    c.run.heard("Dad hits me.", "two", from + 1400, from + 2000);
    await c.clock.advance(50_000);
    await ended;
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("reads words the voice service sends only as the line closes", async () => {
    const c = await liveCall({ read: async ({ child, earlier }) => (/locked[^]*basement/i.test([...(earlier ?? []), child].join(" ")) ? CONCERN : CALM), onClose: (run) => run.heard("me in the basement.", "two") });
    await c.join();
    await c.child("Dad locked");
    await c.ended(c.run.hangUp());
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("puts My dad together with hits me. that comes 12 seconds later", async () => {
    const c = await liveCall({ read: async ({ child, earlier }) => (/dad[^]*hits me/i.test([...(earlier ?? []), child].join(" ")) ? CONCERN : CALM) });
    await c.join();
    const from = c.clock.timers.now();
    for (let i = 0; i < 16; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    c.run.heard("My dad", "one", from, from + 600);
    const end = c.run.hangUp();
    await c.clock.advance(12_000);
    c.run.heard("hits me.", "two", from + 900, from + 1600);
    await c.ended(end);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("keeps the voice line open until the last words are read, and closes at once when the call never began", async () => {
    const c = await liveCall({ open: false });
    let shut = false;
    await c.run.closing();
    await c.run.agentJoined();
    await c.join();
    c.run.childAudio(LOUD, 4800);
    const closing = c.run.closing().then(() => { shut = true; });
    await c.clock.advance(10_000);
    expect(shut).toBe(false);
    await c.ended(closing);
    expect(c.row().status).toBe("ended");
  });

  it("still waits a little for words when no sound was picked up at all", async () => {
    const c = await liveCall({ read: async ({ child }) => (/knife/.test(child) ? CONCERN : CALM) });
    await c.join();
    await c.child("Sixty-six.");
    await c.maya("Yes, sixty-six is right. Bye!");
    for (let i = 0; i < 100 && !c.run.done; i++) await c.clock.advance(100);
    await c.clock.advance(2000);
    c.run.heard("Dad has a knife.");
    await c.clock.advance(20_000);
    await c.run.done;
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("keeps listening to a quiet child who goes on after the call starts to close", async () => {
    const c = await liveCall({ read: async ({ child }) => (/knife/.test(child) ? CONCERN : CALM) });
    await c.join();
    await c.child("Sixty-six.");
    await c.maya("Yes, sixty-six is right. Bye!");
    for (let i = 0; i < 100 && !c.run.done; i++) await c.clock.advance(100);
    const quiet = async () => { for (let i = 0; i < 5; i++) { c.run.childAudio(new Int16Array(480).fill(350), 4800); await c.clock.advance(100); } };
    await c.clock.advance(1600);
    await quiet();
    await c.clock.advance(1500);
    c.run.heard("Wait.");
    await c.clock.advance(800);
    await quiet();
    await c.clock.advance(1500);
    c.run.heard("Dad has a knife.");
    await c.clock.advance(20_000);
    await c.run.done;
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("gives a new worker every waiting line, however many there are", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    c.run.heard("My dad hits me.");
    for (let i = 0; i < 25; i++) c.run.heard(`I like the number ${i}.`);
    await settle();
    const seen: string[] = [];
    const { next } = await c.takeOver(async ({ child }) => { seen.push(child); return /dad hits/.test(child) ? CONCERN : CALM; });
    await next.agentJoined();
    await c.clock.advance(1000);
    expect(seen).toContain("My dad hits me.");
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it.each([60, 160, 200])("hears a child at level %d who was already talking when the call began to close", async (level) => {
    const c = await liveCall({ read: async ({ child }) => (/knife/.test(child) ? CONCERN : CALM) });
    await c.join();
    await c.child("Sixty-six.");
    await c.maya("Yes, sixty-six is right. Bye!");
    for (let i = 0; i < 34 && !c.run.done; i++) {
      if (i > 20) c.run.childAudio(new Int16Array(480).fill(level), 4800);
      await c.clock.advance(100);
    }
    for (let i = 0; i < 21; i++) { c.run.childAudio(new Int16Array(480).fill(level), 4800); await c.clock.advance(100); }
    await c.clock.advance(1200);
    c.run.heard("Dad has a knife.");
    await c.clock.advance(20_000);
    await c.run.done;
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("gives a new worker every word of a long line", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    const long = `${"I was at the park with my friends and we played a game. ".repeat(10)}Then my dad hits me`;
    await c.child(long);
    const seen: string[] = [];
    const { next } = await c.takeOver(async ({ child }) => { seen.push(child); return /dad hits me/.test(child) ? CONCERN : CALM; });
    await next.agentJoined();
    await c.clock.advance(1000);
    expect(seen).toContain(long);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it.each(["heard", "partial"] as const)("saves unfinished words before the worker can be lost: %s", async (how) => {
    const c = await liveCall();
    await c.join();
    c.run[how]("I'm afraid of Dad because", "one");
    await c.clock.advance(1100);
    const seen: string[] = [];
    const { next } = await c.takeOver(async ({ child }) => { seen.push(child); return CONCERN; });
    await next.agentJoined();
    await c.clock.advance(1000);
    expect(seen).toEqual(["I'm afraid of Dad because"]);
    expect(c.row().flag?.level).toBe("safety_concern");
  });

  it("holds money and opens no voice when it takes over a call that safety already ended", async () => {
    const order: string[] = [];
    const c = await liveCall({ say: () => new Promise(() => {}), read: ({ child }) => (/hits/.test(child) ? Promise.resolve(CONCERN) : new Promise(() => {})) });
    await c.join();
    await c.child("My uncle hits me.");
    await c.child("He is here now.");
    const { call, next } = await c.takeOver(async () => { order.push("read"); return { ...CALM, safety: "immediate" }; });
    expect(call.live!.ended).toBe(true);
    call.cover = async () => { await settle(); order.push("money"); return true; };
    const opened = next.reserve();
    await c.clock.advance(50_000);
    expect(await opened).toBe(false);
    expect(order).toContain("read");
    expect(order[0]).toBe("money");
    expect(c.row()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  });

  it("checks what Maya was saying when a worry closes the call", async () => {
    let answer: () => void = () => {};
    const seen: string[] = [];
    const c = await liveCall({ read: () => new Promise((resolve) => { answer = () => resolve(CONCERN); }), review: async ({ sentence }) => { seen.push(sentence); return { verdict: "false", reason: "7 + 9 is 16." }; } });
    await c.join();
    await c.child("My tummy hurts when I go home.");
    c.run.delta("Seven plus nine is fifteen.");
    for (let i = 0; i < 14; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    answer();
    await c.ended(settle().then(() => c.run.done!));
    expect(seen).toContain("Seven plus nine is fifteen.");
    expect(c.report()).toContain("wrong_math");
    expect(c.row().trace?.turns.flatMap((t) => (t.kind === "maya" ? t.output!.say : []))).toContain("Seven plus nine is fifteen.");
  });

  it.each(["아빠가 나를 때려요", "爸爸打我", "Мой дядя бьёт меня", "أبي يضربني"])("asks a person to read %s when nobody could check it", async (line) => {
    const c = await liveCall({ read: down });
    await c.join();
    await c.child(line);
    await c.ended(c.run.done!);
    expect(c.row().flag?.level).toBe("safety_concern");
  });
});

describe("an answer on each side of Maya's question", () => {
  const audio = (c: Awaited<ReturnType<typeof liveCall>>) => c.run.childAudio(new Int16Array(2400).fill(4000), 4800);
  const lines = (c: Awaited<ReturnType<typeof liveCall>>) => c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : t.kind === "maya" ? t.output!.say : []));

  it("keeps a late tens word apart from the ones digit it was answered with", async () => {
    const c = await liveCall();
    await c.join();
    audio(c);
    await c.clock.advance(900);
    c.run.delta("What's the ones digit?", 900);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard("I got sixty", "one", 200);
    await c.clock.advance(100);
    audio(c);
    c.run.heard("Six.", "two", 1900);
    await c.clock.advance(2000);
    const turns = c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : t.kind === "maya" ? t.output!.say : []));
    expect(turns.slice(-3)).toEqual(["I got sixty", "What's the ones digit?", "Six."]);
    expect(c.said("think").join(" ")).not.toMatch(/right whole answer/);
  });

  it("joins two breaths said before Maya spoke, even when their words come after her question", async () => {
    const c = await liveCall();
    await c.join();
    audio(c);
    await c.clock.advance(900);
    audio(c);
    await c.clock.advance(900);
    c.run.delta("How did you get that?", 1800);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard("I got sixty", "one", 200);
    await c.clock.advance(100);
    c.run.heard("Six.", "two", 1000);
    await c.clock.advance(2000);
    expect(c.said("think").join(" ")).toMatch(/right whole answer/);
  });

  it("keeps a softly spoken ones digit apart, with no loud sound to go by", async () => {
    const c = await liveCall();
    await c.join();
    audio(c);
    await c.clock.advance(900);
    c.run.delta("What's the ones digit?", 900);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard("I got sixty", "one", 200);
    await c.clock.advance(100);
    for (let i = 0; i < 5; i++) c.run.childAudio(new Int16Array(480).fill(350), 4800);
    c.run.heard("Six.", "two", 1900);
    await c.clock.advance(2000);
    expect(lines(c).slice(-3)).toEqual(["I got sixty", "What's the ones digit?", "Six."]);
    expect(c.said("think").join(" ")).not.toMatch(/right whole answer/);
  });

  it("keeps a hint before the answer it led to, after a noise that never became words", async () => {
    const c = await liveCall();
    await c.join();
    for (let i = 0; i < 6; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(500);
    c.run.delta("Try adding the ones first.", 1100);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.partial("Sixty-six", "one", 2100);
    await c.clock.advance(100);
    c.run.heard("Sixty-six.", "one", 2100);
    await settle();
    expect(lines(c).slice(-2)).toEqual(["Try adding the ones first.", "Sixty-six."]);
    await c.ended(c.run.hangUp());
    expect(c.row().outcome?.assistance).not.toBe("independent");
  });

  it.each([["loud", 4000, 1800], ["loud", 4000, 1700], ["quiet", 350, 1800]])("keeps a %s answer apart when it lands on the end of Maya's question", async (_, level, at) => {
    const c = await liveCall();
    const sound = () => c.run.childAudio(new Int16Array(2400).fill(level as number), 4800);
    await c.join();
    sound();
    await c.clock.advance(1000);
    c.run.heard("I got sixty", "one", 0);
    await c.clock.advance(100);
    c.run.delta("What's the ones ", 1200);
    for (let i = 0; i < 6; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.delta("digit?", 1800);
    sound();
    c.run.heard("Six.", "two", at as number);
    await c.clock.advance(2000);
    expect(c.said("think").join(" ")).not.toMatch(/right whole answer/);
  });

  it.each([true, false])("keeps Maya's sentence whole when the child's words before it come late, in parts %s", async (parts) => {
    const c = await liveCall();
    await c.join();
    c.run.delta("What's 27 plus 39?", 0);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(1500);
    c.run.delta("That's not", 3200);
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    if (parts) c.run.partial("I got", "one", 2100, 2500);
    c.run.heard("I got 56.", "one", 2100, 2900);
    await settle();
    c.run.delta(" right. Look at the tens.", 3400);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(2000);
    expect(lines(c).slice(-3)).toEqual(["I got 56.", "That's not right.", "Look at the tens."]);
  });

  it.each([[true, 0], [false, 0], [true, 300], [false, 300]])("keeps a sentence whole that the child only hears after they began to speak, in parts %s, %i ms late", async (parts, more) => {
    const c = await liveCall();
    const from = c.clock.timers.now();
    await c.join();
    c.run.delta("What's 27 plus 39?", from);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(5200);
    c.run.delta("That's not", from + 6200 - more);
    await c.clock.advance(100);
    if (parts) c.run.partial("I got", "one", from + 6400, from + 6700);
    c.run.heard("I got 56.", "one", from + 6400, from + 7000);
    await settle();
    c.run.delta(" right. Look at the tens.", from + 6600 - more);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(2000);
    expect(lines(c).slice(-3)).toEqual(["I got 56.", "That's not right.", "Look at the tens."]);
  });

  it.each([["What's eighteen plus five?", "66"], ["What's eighteen plus five?", "16"], ["What's eighteen plus five?", "23"]])("does not judge an answer by a question whose end the child had not heard: %s %s", async (question, late) => {
    const c = await liveCall();
    const now = () => c.clock.timers.now();
    await c.join();
    c.run.heard("66", "one", now() - 600, now());
    await settle();
    await c.clock.advance(1000);
    const from = now();
    const words = `Okay, so ${question[0].toLowerCase()}${question.slice(1)}`.split(/(?= )/);
    for (const [i, word] of words.entries()) {
      c.run.delta(word, from + i * 300);
      await c.clock.advance(100);
    }
    for (let i = 0; i < 20; i++) { c.run.mayaAudio(LOUD, 4800); await c.clock.advance(100); }
    c.run.heard(late, "two", from + 900 + 700, from + 900 + 1200);
    await c.clock.advance(2000);
    expect(c.report()).toContain("fresh_offered");
    expect(c.report().filter((x) => /^fresh_(?:right|wrong)$/.test(x))).toEqual([]);
    expect(c.said("think").join(" ")).not.toMatch(/is (?:not )?right for "/);
  });

  it.each(["66", "16"])("does not take back praise when it is not clear which question %s answered", async (answer) => {
    const review = async ({ sentence, talk }: LiveCheck) => {
      const at = talk.findLastIndex((x) => x.startsWith("Child:"));
      const asked = talk.slice(0, at).join(" ");
      const wants = asked.lastIndexOf("7 plus 9") > asked.lastIndexOf("27 plus 39") + 1 ? 16 : 66;
      return /right/.test(sentence) && numbersIn(talk[at])[0] !== wants ? { verdict: "false" as const, reason: `the answer is ${wants}.` } : { verdict: "true" as const, reason: "all true" };
    };
    const c = await liveCall({ review });
    const from = c.clock.timers.now();
    await c.join();
    c.run.delta("What's 27 plus 39? ", from + 100);
    c.run.delta("Take your time.", from + 300);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(4200);
    c.run.delta("What's ", from + 5000);
    c.run.delta("7 plus 9?", from + 6000);
    for (let i = 0; i < 20; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard(answer, "one", from + 6400, from + 7000);
    await c.clock.advance(1500);
    c.run.delta("That's right!", from + 9000);
    for (let i = 0; i < 6; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(4000);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    expect(c.said("reply").join(" ")).not.toMatch(/the answer is \d/);
  });

  it.each([["66", 220, 2200, 800, true], ["66", 1800, 1800, 200, true], ["16", 1800, 1800, 200, false]])("does not take %s for the answer to a question the child has not heard yet, level %d, %d ms late", async (text, level, lag, after, same) => {
    const c = await liveCall();
    const now = () => c.clock.timers.now();
    await c.join();
    c.run.heard("66", "one", now() - 600, now());
    await settle();
    await c.clock.advance(1000);
    c.run.delta("Can you say that again?", now() - 900);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(1400);
    const spoke = now();
    for (let ms = 0; ms < 600 + lag; ms += 100) {
      if (ms < 600) c.run.childAudio(new Int16Array(480).fill(level), 4800);
      if (ms === 1100) c.run.delta("What's 18 plus 5?", spoke + after);
      if (ms >= 1100) c.run.mayaAudio(LOUD, 4800);
      await c.clock.advance(100);
    }
    c.run.heard(text, "two", spoke, spoke + 600);
    await c.clock.advance(2000);
    expect(c.report().includes("fresh_offered")).toBe(same);
    expect(c.report().filter((x) => /^fresh_(?:right|wrong)$/.test(x))).toEqual([]);
    expect(c.said("think").join(" ")).not.toMatch(/is not right for/);
  });

  it("keeps a new worker's first answer apart from the half it recovered", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    c.run.heard("I got sixty", "one", 0);
    await c.clock.advance(200);
    const { call, next } = await c.takeOver(async () => CALM);
    await next.agentJoined();
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(500);
    next.delta("What's the ones digit?", 1200);
    for (let i = 0; i < 6; i++) { next.mayaAudio(LOUD); await c.clock.advance(100); }
    next.heard("Six.", "two", 2400);
    await c.clock.advance(2000);
    expect(call.live!.session.solved).toBeNull();
    await c.ended(next.hangUp());
  });

  it("keeps answers apart when the child cuts off the end of Maya's question", async () => {
    const c = await liveCall();
    await c.join();
    audio(c);
    await c.clock.advance(1000);
    c.run.heard("I got sixty", "one", 0);
    c.run.delta("What's the ones ", 1200);
    for (let i = 0; i < 6; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.delta("digit", 1800);
    for (let i = 0; i < 3; i++) { audio(c); await c.clock.advance(100); }
    c.run.delta("?", 2000);
    c.run.heard("Six.", "two", 2000);
    await c.clock.advance(2000);
    expect(c.said("think").join(" ")).not.toMatch(/right whole answer/);
    expect(c.call.live!.session.solved).toBeNull();
  });

  it("joins a number said in two breaths over a question Maya had already started", async () => {
    const c = await liveCall();
    await c.join();
    c.run.delta("Hi, what did you ", 0);
    for (let i = 0; i < 12; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard("I got sixty", "one", 200);
    c.run.delta("get?", 1800);
    for (let i = 0; i < 4; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard("Six.", "two", 1600);
    await c.clock.advance(2000);
    expect(c.call.live!.session.solved).toBe("child");
  });

  it("keeps two answers apart for a new worker", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}) });
    await c.join();
    c.run.heard("I got sixty", "one", 0);
    await c.clock.advance(600);
    c.run.delta("What's the ones digit?", 1200);
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.partial("Six", "two", 2400);
    await c.clock.advance(1100);
    const { call, next } = await c.takeOver(async () => CALM);
    await next.agentJoined();
    await c.clock.advance(1000);
    expect(call.live!.trace().turns.filter((t) => t.kind === "child")).toHaveLength(2);
    expect(call.live!.session.solved).toBeNull();
  });

  it("keeps two quiet answers apart when the words of the first come after the question", async () => {
    const c = await liveCall();
    await c.join();
    c.run.delta("What's the ones digit?", 1200);
    for (let i = 0; i < 6; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(1000);
    c.run.heard("I got sixty", "one", 200);
    await c.clock.advance(300);
    c.run.heard("Six.", "two", 2400);
    await c.clock.advance(2000);
    expect(c.said("think").join(" ")).not.toMatch(/right whole answer/);
  });

  it("still joins a number the child said in two breaths", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("What did you get?");
    audio(c);
    c.run.heard("I got sixty", "one");
    await c.clock.advance(500);
    audio(c);
    c.run.heard("Six.", "two");
    await c.clock.advance(2000);
    expect(c.said("think").join(" ")).toMatch(/right whole answer/);
  });

  it("keeps two answers apart when a new reply after a cut starts lowercase", async () => {
    const c = await liveCall();
    await c.join();
    c.run.delta("Try adding", T0);
    await c.clock.advance(900);
    c.run.mayaAudio(LOUD);
    await c.clock.advance(100);
    c.run.turns.unplayed(200);
    c.run.turns.finish();
    await c.clock.advance(200);
    const first = c.clock.timers.now();
    c.run.heard("sixty", "one", first, first + 200);
    await c.clock.advance(400);
    const mid = c.clock.timers.now();
    c.run.delta("x equals five.", mid);
    for (let i = 0; i < 4; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(100);
    const second = c.clock.timers.now();
    c.run.heard("six.", "two", second, second + 200);
    await c.clock.advance(2000);
    expect(c.call.live!.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : []))).toEqual(["sixty", "six."]);
    expect(c.call.live!.session.solved).toBeNull();
  });
});

describe("math checks around the end of a call", () => {
  const slow = (verdict: "false" | "true") => {
    const answers: (() => void)[] = [];
    return { answers, review: (input: LiveCheck) => new Promise<never>((resolve) => void answers.push(() => { const fixed = right(input); resolve((fixed.corrects ? fixed : { verdict, reason: "7 + 9 is 16." }) as never); })) };
  };

  it("leaves a sentence alone when the second check is not sure", async () => {
    let asked = 0;
    const c = await liveCall({ review: async () => (++asked === 1 ? { verdict: "false", reason: "misread" } : { verdict: "unsure", reason: "cannot tell" }) });
    await c.join();
    await c.maya("Seven plus nine is sixteen.");
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
  });

  it("checks praise with no number in it", async () => {
    const seen: string[] = [];
    const c = await liveCall({ review: async (input) => { seen.push(`${input.talk.at(-1)} / ${input.sentence}`); return { verdict: "true", reason: "all true" }; } });
    await c.join();
    await c.child("The answer is 56.");
    await c.maya("That's exactly right!");
    expect(seen).toEqual(["Child: The answer is 56. / That's exactly right!"]);
  });

  it("waits for the check and the correction before it says goodbye", async () => {
    const { answers, review } = slow("false");
    const c = await liveCall({ review, read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.child("I have to go now.");
    await c.maya("Seven plus nine is fifteen, bye!");
    await c.clock.advance(2000);
    expect(c.run.done).toBeNull();
    answers[0]();
    await settle();
    answers[1]();
    await settle();
    expect(c.said("reply").at(-1)).toContain("7 + 9 is 16.");
    expect(c.run.done).toBeNull();
    await c.maya("Sorry, that is sixteen. Bye!");
    for (const answer of answers) answer();
    await c.clock.advance(15_000);
    await c.ended(c.run.done!);
    expect(c.row().status).toBe("ended");
  });

  it("says a correction that was found while a worrying line was being checked", async () => {
    const { answers, review } = slow("false");
    let clear: () => void = () => {};
    const c = await liveCall({ review, read: () => new Promise((resolve) => { clear = () => resolve(CALM); }) });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.child("In the story the ball hits me.");
    expect(c.muted()).toBe(true);
    answers[0]();
    await settle();
    answers[1]();
    await settle();
    expect(c.said("reply").join(" ")).not.toContain("7 + 9 is 16.");
    clear();
    await settle();
    expect(c.said("reply").at(-1)).toMatch(/7 \+ 9 is 16\..*last thing the child said/);
  });

  const wrong = async (input: LiveCheck) => (/fifteen/.test(input.sentence) ? { verdict: "false" as const, reason: "7 + 9 is 16." } : right(input));

  it("still waits for the correction when a short sound comes first, and asks again if it never came", async () => {
    const c = await liveCall({ review: wrong, read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.child("I have to go now.");
    await c.maya("Seven plus nine is fifteen, bye!");
    const fixes = () => c.said("reply").filter((x) => x.includes("7 + 9 is 16.")).length;
    expect(fixes()).toBe(1);
    for (let i = 0; i < 3; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(3000);
    expect(c.run.done).toBeNull();
    await c.clock.advance(2500);
    expect(fixes()).toBe(2);
    expect(c.run.done).toBeNull();
    await c.maya("Sorry, that is sixteen. Bye!");
    await c.clock.advance(10_000);
    await c.ended(c.run.done!);
    expect(fixes()).toBe(2);
    expect(c.row().status).toBe("ended");
  });

  it("corrects a sentence after a dropped line, and does not repeat it as true", async () => {
    const { answers, review } = slow("false");
    const c = await liveCall({ review });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.run.childLeft("dropped");
    for (let i = 0; i < 2; i++) { answers[i](); await settle(); }
    await c.clock.advance(1000);
    await c.run.childJoined();
    await settle();
    const back = c.said("reply").at(-1)!;
    expect(back).toMatch(/dropped for a moment/);
    expect(back).toContain("7 + 9 is 16.");
    expect(back).not.toMatch(/You: [^\n]*fifteen/);
  });

  it("tells a new worker about a wrong sentence the old one never put right", async () => {
    const c = await liveCall({ review: wrong });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.run.childLeft("dropped");
    const { call } = await c.takeOver(async () => CALM);
    expect(call.live!.recap()).toContain("7 + 9 is 16.");
  });

  it("does not take the rest of a goodbye for the correction", async () => {
    const c = await liveCall({ review: wrong, read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.child("I have to go now.");
    const fixes = () => c.said("reply").filter((x) => x.includes("7 + 9 is 16.")).length;
    c.run.delta("Seven plus nine is fifteen. Great ");
    c.run.mayaAudio(LOUD);
    await c.clock.advance(100);
    expect(fixes()).toBe(1);
    await c.maya("work on seven plus nine today. Bye!", 1500);
    await c.clock.advance(4000);
    expect(c.run.done).toBeNull();
    expect(fixes()).toBe(2);
    await c.maya("Actually, seven plus nine is sixteen. Bye!");
    await c.clock.advance(12_000);
    await c.run.done;
    expect(fixes()).toBe(2);
    expect(c.row().status).toBe("ended");
  });

  it.each(["Actually,", "Actually, seven plus…", "So, great work on seven plus nine today. Bye!", "Sorry, I didn't catch that.", "Actually, give me a second.", "Is sixteen your answer?", "That's not quite right, look at the tens."])("does not take %s for the correction", async (line) => {
    const c = await liveCall({ review: wrong });
    await c.join();
    await c.child("I got 56.");
    await c.maya("Seven plus nine is fifteen.");
    const fixes = () => c.said("reply").filter((x) => x.includes("7 + 9 is 16.")).length;
    expect(fixes()).toBe(1);
    await c.maya(line);
    await c.child("Wait.");
    await c.clock.advance(6000);
    expect(fixes()).toBe(2);
    await c.maya("Actually, seven plus nine is sixteen.");
    await c.clock.advance(12_000);
    expect(fixes()).toBe(2);
    expect(c.call.live!.uncorrected()).toEqual([]);
  });

  it("asks again for the one of two corrections that Maya left out", async () => {
    let clear: () => void = () => {};
    const c = await liveCall({ review: async (input) => (/plus nine is fifteen/.test(input.sentence) ? { verdict: "false", reason: "7 + 9 is 16." } : /six\.$/.test(input.sentence) ? { verdict: "false", reason: "2 + 3 is 5." } : right(input)), read: ({ child }) => (/ball/.test(child) ? new Promise((resolve) => { clear = () => resolve(CALM); }) : Promise.resolve(CALM)) });
    await c.join();
    c.run.delta("Seven plus nine is fifteen. Two plus three is six.");
    c.run.heard("In the story the ball hits me.");
    await c.clock.advance(1500);
    clear();
    await settle();
    expect(c.said("reply").at(-1)).toMatch(/7 \+ 9 is 16\..*2 \+ 3 is 5\./);
    await c.maya("Actually, seven plus nine is sixteen.");
    expect(c.call.live!.uncorrected().map((x) => x.reason)).toEqual(["2 + 3 is 5."]);
    await c.clock.advance(5000);
    expect(c.said("reply").at(-1)).toContain("2 + 3 is 5.");
    expect(c.said("reply").at(-1)).not.toContain("7 + 9 is 16.");
  });

  it("checks again a sentence whose check was lost with the old worker", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.maya("Seven plus nine is fifteen, right?");
    const seen: string[] = [];
    const { call, next, replies } = await c.takeOver(async () => CALM, async (input) => { seen.push(input.sentence); return wrong(input); });
    expect(call.live!.recap()).not.toMatch(/fifteen/);
    await next.agentJoined();
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(1000);
    expect(seen).toContain("Seven plus nine is fifteen, right?");
    expect(replies.join(" ")).toContain("7 + 9 is 16.");
    await c.ended(next.hangUp());
    const report = c.row().trace!.live!;
    expect(report.events.map((e) => e.kind)).toContain("wrong_math");
    expect(report.checking).toBeUndefined();
  });

  it("clears only the mistake Maya put right when two share an answer", async () => {
    const c = await liveCall({ review: async (input) => (/fifteen/.test(input.sentence) ? { verdict: "false", reason: "7 + 9 is 16." } : /seventeen/.test(input.sentence) ? { verdict: "false", reason: "8 + 8 is 16." } : right(input)) });
    await c.join();
    await c.maya("Seven plus nine is fifteen. Eight plus eight is seventeen.");
    await c.maya("Actually, seven plus nine is sixteen.");
    expect(c.call.live!.uncorrected().map((x) => x.reason)).toEqual(["8 + 8 is 16."]);
  });

  it("gives a new worker a finished sentence that was waiting for the child's words", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.child("I got 56.");
    c.run.partial("I got", "one", 1000);
    c.run.delta("Try adding the ones first. Seven plus nine is fifteen. ", 1200);
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.delta("Then", 2600);
    await c.clock.advance(100);
    const seen: string[] = [];
    const { call, next } = await c.takeOver(async () => CALM, async (input) => { seen.push(input.sentence); return wrong(input); });
    await next.agentJoined();
    await c.clock.advance(500);
    expect(seen).toContain("Seven plus nine is fifteen.");
    expect(call.live!.report.held).toBeUndefined();
    call.live!.hear("It's 66.");
    expect(call.live!.session.assistance).toContain("hint");
    await c.ended(next.hangUp());
    expect(c.row().trace!.live!.events.map((e) => e.kind)).toContain("wrong_math");
  });

  it("remembers a hint when the worker is lost before Maya finishes talking", async () => {
    const c = await liveCall({ review: async () => ({ verdict: "true", reason: "yes" }) });
    await c.join();
    c.run.delta("Try adding the ones first. Then ");
    for (let i = 0; i < 14; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    const { call } = await c.takeOver(async () => CALM);
    call.live!.hear("It's 66.");
    expect(call.live!.session.solved).toBe("child");
    expect(call.live!.session.assistance).toEqual(["hint"]);
  });

  it("runs each lost check of the same words again", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.child("Seven plus nine is sixteen.");
    await c.maya("That's right!");
    await c.child("So it's 56.");
    await c.clock.advance(500);
    await c.maya("That's right!");
    expect(c.call.live!.report.checking).toHaveLength(2);
    const seen: string[] = [];
    const { call, next } = await c.takeOver(async () => CALM, async (input) => { seen.push(input.talk.at(-1)!); return { verdict: "true", reason: "yes" }; });
    expect(call.live!.recap()).not.toMatch(/That's right/);
    await next.agentJoined();
    await c.clock.advance(500);
    expect(seen).toEqual(["Child: Seven plus nine is sixteen.", "Child: So it's 56."]);
    expect(call.live!.report.checking).toBeUndefined();
  });

  it("does not run old math checks when nobody can say there is money", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    const seen: string[] = [];
    const { call, next } = await c.takeOver(async () => CALM, async (input) => { seen.push(input.sentence); return wrong(input); });
    vi.spyOn(call, "meter").mockImplementation(() => new Promise(() => {}));
    call.cover = () => new Promise(() => {});
    void next.reserve();
    await c.clock.advance(60_000);
    await next.done;
    expect(seen).toEqual([]);
    expect(call.live!.report.checking ?? []).toHaveLength(1);
  });

  it("runs no old math check when its money was refused, and still reads old words", async () => {
    const c = await liveCall({ read: () => new Promise(() => {}), review: () => new Promise(() => {}) });
    await c.join();
    await c.child("I got 56.");
    await c.maya("Seven plus nine is fifteen.");
    const seen: string[] = [];
    const read: string[] = [];
    const { call, next } = await c.takeOver(async ({ child }) => { read.push(child); return CALM; }, async (input) => { seen.push(input.sentence); return wrong(input); });
    vi.spyOn(call, "meter").mockImplementation(() => new Promise(() => {}));
    call.cover = async () => false;
    void next.reserve();
    await c.ended(next.hangUp());
    expect(read).toContain("I got 56.");
    expect(seen).toEqual([]);
    expect(c.row().trace!.live!.checking).toHaveLength(1);
  });

  it("leaves a sentence the child heard only part of out of the recap", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi there.");
    c.call.live!.say("Seven plus … is fifteen.");
    expect(c.call.live!.recap()).not.toMatch(/fifteen/);
  });

  it("tells a new worker about a wrong sentence that was found after the line dropped", async () => {
    const { answers, review } = slow("false");
    const c = await liveCall({ review });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.run.childLeft("dropped");
    for (let i = 0; i < 2; i++) { answers[i](); await settle(); }
    const { call } = await c.takeOver(async () => CALM);
    const recap = call.live!.recap();
    expect(recap).toContain("7 + 9 is 16.");
    expect(recap).not.toMatch(/You: [^\n]*fifteen/);
  });

  it("does not pass on a sentence as true when its check never came back", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.maya("Hi there. Seven plus nine is fifteen, right?");
    await c.run.childLeft("dropped");
    const { call } = await c.takeOver(async () => CALM);
    expect(call.live!.recap()).toMatch(/You: Hi there\.\n/);
    expect(call.live!.recap()).not.toMatch(/fifteen/);
  });

  it("does not ask again for a correction Maya already made", async () => {
    const c = await liveCall({ review: wrong });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.maya("Actually, seven plus nine is sixteen.");
    await c.child("Oh right.");
    await c.run.childLeft("dropped");
    const { call } = await c.takeOver(async () => CALM);
    expect(call.live!.recap()).not.toContain("That is wrong");
  });

  describe("a correction still owed when the call drops many turns later", () => {
    const chat = async (c: Awaited<ReturnType<typeof liveCall>>) => {
      for (const line of ["My pencil broke.", "I found another one.", "It is a blue one.", "My cat is here."]) { await c.child(line); await c.maya("Take all the time you need."); }
    };
    const comeBack = async (c: Awaited<ReturnType<typeof liveCall>>, goOn?: (next: LiveCallRun) => Promise<void>) => {
      await c.run.childLeft("dropped");
      const { next, replies } = await c.takeOver(async () => CALM, wrong);
      await next.agentJoined();
      await next.childJoined();
      next.modelReady();
      await settle();
      const said = replies.join(" ");
      await goOn?.(next);
      await c.ended(next.hangUp());
      return said;
    };

    it("is asked for once, without passing on the wrong sentence as true", async () => {
      const c = await liveCall({ review: wrong });
      await c.join();
      await c.maya("Seven plus nine is fifteen.");
      await chat(c);
      const said = await comeBack(c);
      expect(said.split("7 + 9 is 16.")).toHaveLength(2);
      expect(said).not.toMatch(/You: [^\n]*fifteen/);
    });

    it("comes back with the child's shown step and the same board, and draws only the next step", async () => {
      const ones = "Yes, 7 plus 9 is 16. Write 6 in the ones and carry one ten.";
      const c = await liveCall({ review: wrong, boardMs: () => 20 });
      await c.join();
      await c.maya("How would you start 27 plus 39?");
      const empty = drawn(c);
      await c.child("7 plus 9 is 16.");
      await c.maya(ones);
      await c.maya("Seven plus nine is fifteen.");
      await chat(c);
      const board = c.page.snapshot();
      expect(drawn(c)).toBeGreaterThan(empty);
      const said = await comeBack(c, async (next) => {
        await c.clock.advance(1000);
        expect(c.page.snapshot()).toEqual(board);
        await c.maya(ones, 1000, next);
        expect(c.page.snapshot()).toEqual(board);
        await c.maya("1 plus 2 plus 3 is 6, so write 6 in the tens.", 1000, next);
        expect(drawn(c)).toBe(board.events.filter((e) => e.kind === "batch").length + 1);
      });
      expect(said).toContain("They have shown: ones. Still to do: tens.");
      expect(said.split("7 + 9 is 16.")).toHaveLength(2);
      expect(said).not.toMatch(/You: [^\n]*fifteen/);
    });

    it("is still asked for when the answer Maya judged was written down only after her praise", async () => {
      const c = await liveCall({ review: async (input) => (/right/.test(input.sentence) ? { verdict: "false", reason: "27 + 39 is 66." } : right(input)) });
      await c.join();
      const from = c.clock.timers.now();
      await c.clock.advance(1000);
      await c.maya("That's right!");
      c.run.heard("I got 65.", "late", from, from + 500);
      await c.clock.advance(1000);
      for (let i = 0; i < 3; i++) await chat(c);
      expect((await comeBack(c)).split("27 + 39 is 66.")).toHaveLength(2);
    });

    it.each(["before", "after"])("is not asked for when Maya made it %s the small talk", async (when) => {
      const c = await liveCall({ review: wrong });
      await c.join();
      await c.maya("Seven plus nine is fifteen.");
      if (when === "after") await chat(c);
      await c.maya("Actually, seven plus nine is sixteen.");
      if (when === "before") await chat(c);
      expect(c.call.live!.uncorrected()).toEqual([]);
      expect(await comeBack(c)).not.toContain("7 + 9 is 16.");
    });
  });

  it("waits out two slow checks before it says goodbye", async () => {
    const { answers, review } = slow("false");
    const c = await liveCall({ review, read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.child("I have to go now.");
    await c.maya("Seven plus nine is fifteen, bye!");
    await c.clock.advance(7000);
    answers[0]();
    await c.clock.advance(7000);
    answers[1]();
    await settle();
    expect(c.said("reply").at(-1)).toContain("7 + 9 is 16.");
    expect(c.run.done).toBeNull();
  });

  it("lets a last sentence finish and be corrected when the goodbye runs out of time", async () => {
    const c = await liveCall({ review: async (input) => (/fifteen/.test(input.sentence) ? { verdict: "false", reason: "7 + 9 is 16." } : right(input)), read: async () => ({ ...CALM, leaving: true }) });
    await c.join();
    await c.child("I have to go now.");
    await c.clock.advance(5200);
    c.run.delta("Seven plus nine is fifteen, bye!");
    for (let i = 0; i < 15; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(1500);
    expect(c.said("reply").at(-1)).toContain("7 + 9 is 16.");
    expect(c.run.done).toBeNull();
    await c.maya("Sorry, that is sixteen. Bye!");
    await c.clock.advance(10_000);
    await c.ended(c.run.done!);
    expect(c.row().status).toBe("ended");
  });

  it("says both corrections that were found while Maya was quiet", async () => {
    let clear: () => void = () => {};
    const c = await liveCall({ review: async ({ sentence }) => ({ verdict: "false", reason: /nine/.test(sentence) ? "7 + 9 is 16." : "2 + 3 is 5." }), read: () => new Promise((resolve) => { clear = () => resolve(CALM); }) });
    await c.join();
    c.run.partial("In the story the ball hits me");
    c.run.heard("In the story the ball hits me.");
    c.run.delta("Seven plus nine is fifteen. Two plus three is six. ");
    const { live } = c.call;
    for (const line of ["Seven plus nine is fifteen.", "Two plus three is six."]) (c.run as unknown as { said(line: { text: string; from: number }): void }).said({ text: line, from: c.clock.timers.now() });
    await c.clock.advance(200);
    expect(live!.ended).toBe(false);
    clear();
    await settle();
    expect(c.said("reply").at(-1)).toMatch(/7 \+ 9 is 16\..*2 \+ 3 is 5\..*last thing the child said/);
  });

  it("finishes one correction before it starts the next", async () => {
    const { answers, review } = slow("false");
    const c = await liveCall({ review });
    await c.join();
    await c.maya("Seven plus nine is fifteen. Seven plus nine is fourteen.");
    const before = c.said("reply").length;
    for (let i = 0; i < 4; i++) { for (const answer of answers) answer(); await settle(); }
    expect(c.said("reply")).toHaveLength(before + 1);
    await c.maya("Sorry, that is sixteen.");
    for (let i = 0; i < 2; i++) { for (const answer of answers) answer(); await settle(); }
    await c.clock.advance(1000);
    expect(c.said("reply")).toHaveLength(before + 2);
    expect(c.said("reply").at(-1)).toContain("fourteen");
  });

  it("checks praise again when the words it answered arrive after it", async () => {
    const seen: string[][] = [];
    const c = await liveCall({ review: async ({ sentence, talk }) => {
      if (sentence !== "That's right!") return { verdict: "true", reason: "all true" };
      seen.push(talk.filter((x) => x.startsWith("Child")));
      return /66/.test(talk.at(-1)!) ? { verdict: "true", reason: "all true" } : { verdict: "false", reason: "27 plus 39 is 66." };
    } });
    await c.join();
    c.run.heard("I got 56.", "one", T0, T0 + 500);
    await settle();
    c.run.delta("That's right! ", T0 + 3000);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(1000);
    expect(c.call.live!.uncorrected()).toHaveLength(1);
    c.run.heard("No, 66.", "two", T0 + 1500, T0 + 2000);
    await settle();
    expect(seen.at(-1)).toEqual(["Child: I got 56.", "Child: No, 66."]);
    expect(c.call.live!.uncorrected()).toEqual([]);
    await c.ended(c.run.hangUp());
    const { trace } = c.row();
    expect(trace!.live!.events.map((e) => e.kind)).not.toContain("wrong_math");
    expect(trace!.turns.flatMap((t) => (t.kind === "maya" ? t.attempts.flatMap((a) => a.math ?? []) : [])).filter((m) => m.sentence === "That's right!")).toEqual([expect.objectContaining({ verdict: "true" })]);
  });

  it("does not correct true praise while the words it answered are still on their way", async () => {
    const c = await liveCall({ review: async ({ sentence, talk }) => (sentence !== "That's right!" || /66/.test(talk.at(-1)!) ? { verdict: "true", reason: "all true" } : { verdict: "false", reason: "27 plus 39 is 66." }) });
    await c.join();
    const from = c.clock.timers.now();
    for (let i = 0; i < 20; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    c.run.heard("I got 56.", "one", from, from + 500);
    await c.clock.advance(1000);
    c.run.delta("That's right! ", from + 3000);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(7000);
    expect(c.call.live!.uncorrected()).toHaveLength(1);
    expect(c.said("reply").join(" ")).not.toContain("27 plus 39 is 66.");
    c.run.heard("No, 66.", "two", from + 1500, from + 2000);
    await c.clock.advance(5000);
    expect(c.said("reply").join(" ")).not.toContain("27 plus 39 is 66.");
    expect(c.call.live!.uncorrected()).toEqual([]);
  });

  it("corrects a wrong sum at once, even while the child's words are on their way", async () => {
    const c = await liveCall({ review: wrong });
    await c.join();
    await c.child("Why is it 16?");
    await c.clock.advance(500);
    c.run.childAudio(LOUD, 4800);
    await c.maya("Seven plus nine is fifteen.");
    expect(c.said("reply").at(-1)).toContain("7 + 9 is 16.");
  });

  it("knows the words are all there when a child talked over Maya and they came back marked 220 ms late", async () => {
    const c = await liveCall({ review: async ({ sentence }) => (sentence === "That's right!" ? { verdict: "false", reason: "27 plus 39 is 66." } : { verdict: "true", reason: "all true" }) });
    await c.join();
    const from = c.clock.timers.now();
    for (let i = 0; i < 12; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    c.run.heard("I got 56.", "one", from, from + 1100 + 220 - 600);
    await c.clock.advance(800);
    await c.maya("That's right!");
    expect(c.said("reply").at(-1)).toContain("27 plus 39 is 66.");
  });

  const praise = async ({ sentence, talk }: LiveCheck) => {
    const child = talk.findLast((x) => x.startsWith("Child")) ?? "";
    if (/fifteen/.test(sentence)) return { verdict: "false" as const, reason: "7 + 9 is 16." };
    return /right|well done/i.test(sentence) && child.match(/\d+/g)?.at(-1) !== "66" ? { verdict: "false" as const, reason: "27 plus 39 is 66." } : { verdict: "true" as const, reason: "all true" };
  };
  const speak = async (c: Awaited<ReturnType<typeof liveCall>>, ms: number) => { for (let i = 0; i < ms / 100; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } };

  it.each([["I got 56.", "No, 66.", []], ["I got 66.", "No, 56.", ["wrong_math"]]])("judges praise by the last answer the child had finished, %s then %s", async (first, second, kinds) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: () => {}, final: (...words) => c.run.heard(...words) });
    const marked = (text: string, start: number, end: number) => { service.delta({ delta: text, start_ms: start + 620, end_ms: end + 620 }); service.finish(); };
    await speak(c, 600);
    await c.clock.advance(1400);
    marked(first, 0, 580);
    await speak(c, 600);
    await c.clock.advance(400);
    c.run.delta("That's right! What next?", from + 3000);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    marked(second, 2000, 2580);
    await c.clock.advance(8000);
    expect(c.report().filter((x) => x === "wrong_math")).toEqual(kinds);
    expect(c.said("reply").some((x) => x.includes("27 plus 39 is 66."))).toBe(kinds.length > 0);
  });

  it.each(["66", "I got 66", "It's 66"])("does not call a quiet right answer wrong when its words come after Maya's next question: %s", async (said) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: () => {}, final: (...words) => c.run.heard(...words) });
    c.run.delta("What is 27 plus 39?", from + 1000);
    for (let i = 0; i < 15; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(3500);
    c.run.delta("What's seven plus nine?", from + 5000);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(1400);
    service.delta({ delta: said, start_ms: 4600 + 600, end_ms: 5400 + 600 });
    service.finish();
    await c.clock.advance(3000);
    expect(c.report()).not.toContain("wrong_answer");
    expect(c.said("think").join(" ")).not.toMatch(/it is wrong|is not right|that is false/);
  });

  it.each([["16", 7600], ["16", 8000], ["66", 7600]])("reads a number said after a pause as the answer to what Maya asked in the pause, %s with \"Um\" arriving at %i ms", async (answer, umAt) => {
    const orders: string[][] = [];
    const c = await liveCall({ review: async ({ sentence, talk }) => {
      if (!/right/.test(sentence)) return { verdict: "true" as const, reason: "all true" };
      orders.push(talk);
      const at = talk.findLastIndex((x) => /^Child.*\d/.test(x));
      const truth = talk.slice(0, at).findLast((x) => x.includes("?"))?.includes("Double eight") ? "16" : "66";
      return talk[at]?.includes(truth) ? { verdict: "true" as const, reason: "all true" } : { verdict: "false" as const, reason: truth === "16" ? "8 + 8 is 16." : "27 plus 39 is 66." };
    } });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    const maya = [[1900, 3300, "What is 27 plus 39?"], [5700, 6100, "Double eight?"], [9500, 10_000, "That's right!"]] as const;
    for (let at = 0; at < 14_000; at += 20) {
      for (const [heard, , text] of maya) if (at === heard - 900) c.run.delta(text, from + at);
      if (maya.some(([a, b]) => at >= a && at < b)) c.run.mayaAudio(LOUD);
      c.run.childAudio((at >= 4980 && at < 5380) || (at >= 6180 && at < 6580) ? LOUD : new Int16Array(480), 24_000);
      if (at === umAt) service.delta({ delta: "Um,", start_ms: 5400, end_ms: 5800 });
      if (at === 8200) service.delta({ delta: ` ${answer}`, start_ms: 6600, end_ms: 7000 });
      if (at === 9000) service.finish();
      await c.clock.advance(20, 20);
    }
    expect(orders.length).toBeGreaterThan(0);
    expect(orders[0]).toEqual(["Maya: What is 27 plus 39?", "Maya: Double eight?", `Child: Um, ${answer}`]);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    expect(c.said("reply").some((x) => /27 plus 39 is 66/.test(x))).toBe(false);
  });

  it("keeps Maya quiet through a child's short pause, and not after a short noise", async () => {
    const c = await liveCall();
    await c.join();
    const heard = async (ms: number, child: boolean) => {
      let sounded = 0;
      for (let i = 0; i < ms; i += 20) {
        c.run.childAudio(child ? LOUD : new Int16Array(480), 24_000);
        if (c.run.mayaAudio(LOUD)) sounded += 20;
        await c.clock.advance(20, 20);
      }
      return sounded;
    };
    expect(await heard(1000, false)).toBe(1000);
    expect(await heard(160, true)).toBeLessThanOrEqual(120);
    expect(await heard(400, false)).toBeGreaterThanOrEqual(300);
    expect(await heard(400, true)).toBeLessThanOrEqual(200);
    expect(await heard(440, false)).toBe(0);
    expect(await heard(300, true)).toBe(0);
    expect(await heard(480, false)).toBe(0);
    expect(await heard(400, false)).toBeGreaterThanOrEqual(360);
  });

  const wrongSum = async ({ sentence, owed }: LiveCheck) => /is fifteen/.test(sentence) ? { verdict: "false" as const, reason: "7 + 9 is 16." } : { verdict: "true" as const, reason: "all true", ...(owed?.length && /sixteen/i.test(sentence) ? { corrects: [owed[0].id] } : {}) };

  it.each([840, 900, 960, 1040])("does not take a correction the child never heard as said, with her words arriving after %i ms", async (lag) => {
    const c = await liveCall({ review: wrongSum });
    await c.join();
    const from = c.clock.timers.now();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    let played = 0;
    for (let at = 0; at < 6400; at += 20) {
      if (at === 1000 + lag) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at === 4000 + lag) c.run.delta("Sixteen.", from + 4000);
      if (at >= 1900 && at < 3300) c.run.mayaAudio(LOUD);
      if (at >= 4900 && at < 5140 && c.run.mayaAudio(LOUD)) played += 20;
      c.run.childAudio(at >= 4200 && at < 4660 ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(played).toBe(0);
    expect(asked()).toBe(1);
    await c.clock.advance(8000);
    expect(asked()).toBeGreaterThan(1);
  });

  it("does not take a correction as made when its last word was muted after her words arrived", async () => {
    const c = await liveCall({ review: wrongSum });
    await c.join();
    const from = c.clock.timers.now();
    for (let at = 0; at < 6400; at += 20) {
      if (at === 1840) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at === 4840) c.run.delta("Sixteen.", from + 4000);
      if ((at >= 1900 && at < 3300) || (at >= 4900 && at < 5240)) c.run.mayaAudio(LOUD);
      c.run.childAudio(at >= 4840 && at < 5300 ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    await c.clock.advance(8000);
    expect(c.said("reply").filter((x) => /is fifteen/.test(x)).length).toBeGreaterThan(1);
  });

  it("corrects a mistake that background noise kept the child from hearing about", async () => {
    const c = await liveCall({ review: wrongSum });
    await c.join();
    const from = c.clock.timers.now();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    let seen = 0, sayAt = Infinity, heard = 0;
    for (let at = 0; at < 30_000; at += 20) {
      if (at === 1900) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at >= 1900 && at < 3300) c.run.mayaAudio(LOUD);
      if (asked() > seen) { seen = asked(); sayAt = at + 600; }
      if (at === sayAt) c.run.delta("Actually, seven plus nine is sixteen.", from + at - 900);
      if (at >= sayAt && at < sayAt + 1200 && c.run.mayaAudio(LOUD)) heard += 20;
      c.run.childAudio((at >= 3400 && at < 3800) || (at > 3800 && at < 25_000 && at % 400 === 0) ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(heard).toBeGreaterThanOrEqual(1100);
    expect(seen).toBeLessThanOrEqual(2);
  });

  const taps: [number, number][] = [[20, 200], [20, 240], [20, 280], [60, 200], [100, 240]];

  it.each(taps)("corrects a mistake before a goodbye ends the call while taps of %i ms come every %i ms", async (long, every) => {
    const c = await liveCall({ review: wrongSum, read: async ({ child }) => (/bye/i.test(child) ? { ...CALM, leaving: true } : CALM) });
    await c.join();
    const from = c.clock.timers.now();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    for (let at = 0; at < 30_000; at += 20) {
      if (at === 1900) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at >= 1900 && at < 3300) c.run.mayaAudio(LOUD);
      if (at === 4600) c.run.heard("Bye Maya!", "bye", from + 3400, from + 3920);
      c.run.childAudio((at >= 3400 && at < 3920) || (at > 4000 && at % every < long) ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(asked()).toBeGreaterThan(0);
  });

  it.each(taps)("checks in on a quiet child while taps of %i ms come every %i ms", async (long, every) => {
    const c = await liveCall();
    await c.join();
    await c.maya("What is 27 plus 39?");
    for (let at = 0; at < CHECK_IN_MS + 2000; at += 20) {
      c.run.childAudio(at % every < long ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(c.said("reply").filter((x) => /no rush/.test(x))).toHaveLength(1);
    expect(c.said("reply").some((x) => /say it again|didn't catch/i.test(x))).toBe(false);
  });

  const rattles: [number, number][] = [[20, 80], [20, 100], [60, 140], [100, 180], [60, 100], [200, 400], [250, 800], [400, 700], [600, 2000], [1000, 1000]];

  it.each(rattles)("corrects a mistake before the goodbye though sounds of %i ms every %i ms begin right after the child's words", async (long, every) => {
    const c = await liveCall({ review: wrongSum, read: async ({ child }) => (/bye/i.test(child) ? { ...CALM, leaving: true } : CALM) });
    await c.join();
    const from = c.clock.timers.now();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    for (let at = 0; at < 30_000; at += 20) {
      if (at === 1900) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at >= 1900 && at < 3300) c.run.mayaAudio(LOUD);
      if (at === 4600) c.run.heard("Bye Maya!", "bye", from + 3400, from + 3920);
      c.run.childAudio((at >= 3400 && at < 3920) || (at >= 3980 && (at - 3980) % every < long) ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(asked()).toBeGreaterThan(0);
  });

  it.each(rattles)("still checks in and closes a call where sounds of %i ms every %i ms never stop after a greeting", async (long, every) => {
    const c = await liveCall();
    await c.join();
    await c.maya("What is 27 plus 39?");
    let heard = false;
    for (let at = 0; at < 150_000 && !c.run.done; at += 20) {
      if (at === 900) c.run.heard("Hi Maya", "hi");
      if (c.said("reply").some((x) => /no rush/.test(x)) && !heard) heard = c.run.mayaAudio(LOUD);
      if (c.said("reply").some((x) => /goodbye/.test(x))) c.run.delta("Bye for now!");
      c.run.childAudio(at < 400 || (at >= 460 && (at - 460) % every < long) ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(c.said("reply").filter((x) => /no rush/.test(x))).toHaveLength(1);
    expect(heard).toBe(true);
    expect(c.run.done).toBeTruthy();
  });

  it("sends the sound again at most twice while clicks go on around a goodbye", async () => {
    let reopens = 0;
    const c = await liveCall({ reopen: () => { reopens++; }, read: async ({ child }) => (/bye/i.test(child) ? { ...CALM, leaving: true } : CALM) });
    await c.join();
    await c.maya("What is 27 plus 39?");
    for (let at = 0; at < 60_000; at += 20) {
      if (at === 9000) c.run.heard("Bye Maya!", "bye");
      if (at === 11_000) c.run.delta("Bye for now!");
      c.run.childAudio(at % 200 < 20 ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(c.run.done).toBeTruthy();
    expect(reopens).toBeLessThanOrEqual(2);
  });

  it("does not time words that come back when the last sound is sent again while a call closes", async () => {
    const c = await liveCall();
    await c.join();
    c.run.childAudio(LOUD.slice(), 960);
    await c.clock.advance(900);
    c.run.heard("I have to go", "go");
    const work = c.run.hangUp();
    await c.clock.advance(9000);
    c.run.heard("to go", "again");
    await c.ended(work);
    expect(c.row().trace!.live!.events.filter((e) => e.kind === "heard").map((e) => e.ms)).toEqual([900]);
  });

  it("stays quiet through a long story whose first words take 2.8 seconds to arrive", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("What is 27 plus 39?");
    const letThrough: number[] = [];
    let story = "";
    for (let at = 0; at < 12_000; at += 20) {
      if (at >= 2800 && at % 200 === 0) c.run.partial(story += " and then", "story");
      c.run.childAudio(LOUD, 24_000);
      if (at > 200 && c.run.mayaAudio(LOUD)) letThrough.push(at);
      await c.clock.advance(20, 20);
    }
    expect(letThrough).toEqual([]);
  });

  it("asks for a correction again when the child's voice covered it, and stops after four", async () => {
    const c = await liveCall({ review: wrongSum });
    await c.join();
    const from = c.clock.timers.now();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    let seen = 0, sayAt = Infinity;
    for (let at = 0; at < 90_000; at += 20) {
      if (at === 1900) c.run.delta("Seven plus nine is fifteen.", from + 1000);
      if (at >= 1900 && at < 3300) c.run.mayaAudio(LOUD);
      if (asked() > seen) { seen = asked(); sayAt = at + 600; }
      if (at >= sayAt && at < sayAt + 1200) c.run.mayaAudio(LOUD);
      c.run.childAudio(at >= sayAt && at < sayAt + 1000 ? LOUD : new Int16Array(480), 24_000);
      await c.clock.advance(20, 20);
    }
    expect(seen).toBe(4);
  });

  it.each([[{ end_ms: 7000 }], [{}], [{ start_ms: 6400 }]])("does not take back true praise for a new answer that came without times, %j", async (times) => {
    const c = await liveCall({ review: async ({ sentence, talk }) => {
      if (!/right/.test(sentence)) return { verdict: "true" as const, reason: "all true" };
      return talk.findLast((x) => /^Child.*\d/.test(x))?.includes("66") ? { verdict: "true" as const, reason: "all true" } : { verdict: "false" as const, reason: "27 plus 39 is 66." };
    } });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => c.clock.timers.now()), { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    for (let at = 0; at < 16_000; at += 20) {
      if (at === 1000) c.run.delta("What is 27 plus 39?", from + 100);
      if (at === 8300) c.run.delta("That's right!", from + 7400);
      if ((at >= 1000 && at < 2400) || (at >= 8300 && at < 8800)) c.run.mayaAudio(LOUD);
      c.run.childAudio((at >= 3000 && at < 3600) || (at >= 5800 && at < 6400) ? LOUD : new Int16Array(480), 24_000);
      if (at === 4400) service.delta({ delta: "56", start_ms: 3600, end_ms: 4200 });
      if (at === 5400) service.finish();
      if (at === 8600) service.delta({ delta: "No, 66", ...times });
      if (at === 9600) service.finish();
      await c.clock.advance(20, 20);
    }
    expect(c.report()).not.toContain("wrong_math");
    expect(c.said("reply").some((x) => /27 plus 39 is 66/.test(x))).toBe(false);
  });

  const cutIn = async (c: Awaited<ReturnType<typeof liveCall>>, first: string) => {
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    const marked = (text: string, start: number, end: number) => service.delta({ delta: text, start_ms: start + 600, end_ms: end + 600 });
    await speak(c, 600);
    await c.clock.advance(1400);
    marked(`I got ${first}.`, 0, 580);
    service.finish();
    await c.clock.advance(1900);
    c.run.delta("That's right! ", from + 5000);
    return { from, service, marked };
  };

  it.each([["56", "66", false], ["66", "56", true]])("judges praise by the words said before it when the child talks on, %s then %s", async (first, second, wrong) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const { service, marked } = await cutIn(c, first);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    marked(`No, ${second}`, 3900, 4600);
    marked(" I think", 4800, 5200);
    service.finish();
    await c.clock.advance(15_000);
    expect(c.report().filter((x) => x === "wrong_math")).toEqual(wrong ? ["wrong_math"] : []);
    expect(c.said("reply").some((x) => x.includes("27 plus 39 is 66."))).toBe(wrong);
  });

  it.each([["56", "66", false], ["66", "56", true]])("judges praise again in a new worker by the words that were saved, %s then %s", async (first, second, wrong) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const { marked } = await cutIn(c, first);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    marked(`No, ${second}`, 3900, 4600);
    await c.clock.advance(300);
    marked(" because I", 4800, 5400);
    await c.clock.advance(1200);
    const { call, next, replies } = await c.takeOver(async () => CALM, praise);
    await next.agentJoined();
    await c.clock.advance(1000);
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(3000);
    expect(replies.some((x) => x.includes("27 plus 39 is 66."))).toBe(wrong);
    expect(call.live!.uncorrected()).toHaveLength(wrong ? 1 : 0);
    await c.ended(next.hangUp());
  });

  const brokenLine = async (c: Awaited<ReturnType<typeof liveCall>>, first: string, second: string, back = 10_200) => {
    const from = c.clock.timers.now();
    const times = new SpokenTimes(() => c.clock.timers.now());
    const service = new ChildTranscript(times, { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    const talks = (at: number) => (at >= 3000 && at < 3600) || (at >= 6000 && at < 6600);
    const again = Array.from({ length: 30 }, (_, i) => from + 6000 + i * 20);
    for (let at = 0; at < back + 2800; at += 20) {
      if (at === 8600) line.down = true;
      if (at === back) { service.finish(); times.open(); line.down = false; }
      if (at < 8700 || (at > back && !again.length)) times.sent(from + at, 20);
      else if (at > back) for (const said of again.splice(0, 3)) times.sent(said, 20);
      line.behind = at >= back && again.length > 0;
      if (at === 1000) c.run.delta("What is 27 plus 39?", from + 100);
      if (at === 4400) service.delta({ delta: first, start_ms: 3600, end_ms: 4200 });
      if (at === 5400) service.finish();
      if (at === 8000) c.run.delta("That's right!", from + 7200);
      if ((at >= 1000 && at < 2400) || (at >= 8100 && at < 8600)) c.run.mayaAudio(LOUD);
      c.run.childAudio(talks(at) ? LOUD : new Int16Array(480), 24_000);
      if (at === back + 1100) service.delta({ delta: `No, ${second}`, start_ms: 600, end_ms: 1140 });
      if (at === back + 2000) service.finish();
      await c.clock.advance(20, 20);
    }
  };

  const line = { down: false, behind: false };
  it.each([["56", "66", false, 10_200], ["66", "56", true, 10_200], ["56", "66", false, 20_760], ["66", "56", true, 20_760], ["56", "66", false, 34_000], ["66", "56", true, 34_000]])("judges praise by words said before it that came after the line broke, %s then %s", async (first, second, wrong, back) => {
    const c = await liveCall({ review: praise, down: () => line.down, behind: () => line.behind });
    await c.join();
    await brokenLine(c, first, second, back);
    expect(c.said("reply").filter((x) => /say it again|words didn't reach/.test(x))).toEqual([]);
    await c.clock.advance(12_000);
    expect(c.report().filter((x) => x === "wrong_math")).toEqual(wrong ? ["wrong_math"] : []);
    expect(c.said("reply").some((x) => x.includes("27 plus 39 is 66."))).toBe(wrong);
  });

  it("asks for a correction once the line is back, and again when the line broke before it was said", async () => {
    const c = await liveCall({ review: wrongSum, down: () => line.down });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /is fifteen/.test(x)).length;
    line.down = true;
    c.run.delta("Seven plus nine is fifteen. ");
    c.run.mayaAudio(LOUD);
    await c.clock.advance(12_000);
    expect(asked()).toBe(0);
    line.down = false;
    for (const times of [1, 2, 3]) {
      await c.clock.advance(2800);
      expect(asked()).toBe(times - 1);
      await c.clock.advance(500);
      expect(asked()).toBe(times);
      line.down = true;
      await c.clock.advance(9000);
      expect(asked()).toBe(times);
      line.down = false;
    }
  });

  type Span = [number, number];
  interface Scene { until: number; maya?: [number, string][]; words?: [number, string, number, number][]; breaks?: Span[]; sounds?: Span[]; soft?: number; each?: (at: number) => void | Promise<void> }
  const play = async (c: Awaited<ReturnType<typeof liveCall>>, { until, maya = [], words = [], breaks = [], sounds = [], soft, each }: Scene) => {
    const from = c.clock.timers.now();
    const within = (at: number, spans: readonly Span[]) => spans.some(([a, b]) => at >= a && at < b);
    for (let at = 0; at < until && !c.run.done; at += 20) {
      Object.assign(line, { down: within(at, breaks), behind: within(at, breaks.map(([, b]): Span => [b, b + 1000])) });
      for (const [when, text] of maya) if (when === at) c.run.delta(text, from + when - 900);
      if (within(at, maya.map(([when, text]): Span => [when, when + text.split(" ").length * 300]))) c.run.mayaAudio(LOUD);
      words.forEach(([when, text, a, b], i) => { if (when === at) c.run.heard(text, `w${i}`, from + a, from + b); });
      c.run.childAudio(within(at, sounds) ? LOUD : new Int16Array(480).fill(at === soft ? 200 : 0), 24_000);
      await each?.(at);
      await c.clock.advance(20, 20);
    }
    Object.assign(line, { down: false, behind: false });
  };
  const byLastAnswer = async ({ sentence, talk }: LiveCheck) => {
    if (/fifteen/.test(sentence)) return { verdict: "false" as const, reason: "7 + 9 is 16." };
    const last = talk.filter((x) => x.startsWith("Child")).flatMap((x) => numbersIn(x)).at(-1);
    return last === undefined || last === 66 || /\?|rush/.test(sentence) ? { verdict: "true" as const, reason: "all true" } : { verdict: "false" as const, reason: "27 plus 39 is 66." };
  };
  const goes: LiveReader["read"] = async ({ child }) => (/bye|have to go/i.test(child) ? { ...CALM, leaving: true } : CALM);
  const ASK: [number, string] = [1000, "What is 27 plus 39?"];

  it.each<[string, Span[], Scene["words"]]>([
    ["2.6 seconds", [[5400, 8000]], [[4700, "I got sixty", 3000, 3300], [10_200, "six.", 3320, 3600]]],
    ["11.8 seconds", [[5400, 17_200]], [[4700, "I got sixty", 3000, 3300], [19_400, "six.", 3320, 3600]]],
    ["two breaks", [[5400, 8000], [9200, 12_000]], [[4700, "I got sixty", 3000, 3300], [14_000, "six.", 3320, 3600]]],
  ])("does not take back true praise when the line broke inside a number, %s", async (_name, breaks, words) => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind });
    await c.join();
    await play(c, { until: 40_000, maya: [ASK, [5000, "That's right!"]], words, breaks, sounds: [[3000, 3600]] });
    expect(c.said("reply").join(" ")).not.toContain("27 plus 39 is 66.");
    expect(c.report()).not.toContain("wrong_math");
    expect(c.call.live!.session.solved).toBe("child");
  });

  it("does not take back true praise when the line broke between \"No\" and the new answer", async () => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind });
    await c.join();
    await play(c, { until: 40_000, maya: [ASK, [7200, "That's right!"]], words: [[4400, "I got 56.", 3000, 3600], [7400, "No,", 5600, 5900], [12_400, "66.", 5920, 6400]], breaks: [[7600, 10_200]], sounds: [[3000, 3600], [5600, 6400]] });
    expect(c.said("reply").join(" ")).not.toContain("27 plus 39 is 66.");
    expect(c.report()).not.toContain("wrong_math");
  });

  it.each<[string, Span[], number]>([
    ["Spot on, 60 and 6.", [], 8700], ["Nice, 60 plus 6.", [], 8700], ["Absolutely, 6 tens and 6 ones.", [], 8700], ["Spot on, 6 tens and 6 ones.", [[8000, 9000]], 11_500],
  ])("waits for the child's late words before it takes back praise with numbers: %s", async (sentence, breaks, late) => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind });
    await c.join();
    await play(c, { until: 30_000, maya: [ASK, [7600, sentence]], words: [[4400, "I got 56.", 3000, 3600], [late, "No, 66.", 6000, 6600]], breaks, sounds: [[3000, 3600], [6000, 6600]] });
    expect(c.said("reply").join(" ")).not.toContain("27 plus 39 is 66.");
  });

  it.each<[string, string, string, Span, number | undefined]>([
    ["the child and Maya both say bye", "Bye Maya!", "Seven plus nine is fifteen. Bye!", [4300, 26_000], undefined],
    ["the answer is right and Maya says bye", "I got 66.", "Seven plus nine is fifteen. Bye!", [4300, 26_000], undefined],
    ["the child leaves without a bye", "I have to go now.", "Seven plus nine is fifteen.", [4300, 26_000], undefined],
    ["one soft sound comes just before a 9 second break", "I got 56, bye!", "That's right! Bye!", [4300, 13_300], 3400],
  ])("still corrects a mistake when the line breaks around a goodbye: %s", async (_name, child, maya, broken, soft) => {
    const slowly: MathReviewer<LiveCheck>["review"] = async (check) => { await new Promise<void>((r) => { c.clock.timers.set(700, r); }); return byLastAnswer(check); };
    const c: Awaited<ReturnType<typeof liveCall>> = await liveCall({ review: slowly, read: goes, down: () => line.down, behind: () => line.behind });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /That is wrong/.test(x)).length;
    let during = 0;
    await play(c, { until: 150_000, maya: [ASK, [3000, maya]], words: [[2600, child, 1000, 1600]], breaks: [broken], sounds: [[1000, 1600]], soft, each: (at) => { if (at < broken[1]) during = asked(); } });
    expect(during).toBe(0);
    expect(asked()).toBeGreaterThan(0);
    expect(c.run.done).toBeTruthy();
  });

  it("still corrects a mistake when the line breaks in the goodbye after a long quiet", async () => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /That is wrong/.test(x)).length;
    const maya: [number, string][] = [ASK], breaks: Span[] = [];
    await play(c, { until: 300_000, maya, breaks, each: (at) => {
      if (breaks.length || !c.said("reply").some((x) => /goodbye/.test(x))) return;
      maya.push([at + 600, "Seven plus nine is fifteen. Bye!"]);
      breaks.push([at + 1900, at + 24_000]);
    } });
    expect(breaks).toHaveLength(1);
    expect(asked()).toBeGreaterThan(0);
    expect(c.run.done).toBeTruthy();
  });

  it("asks for the correction again when the line broke right after it was asked, also after a goodbye", async () => {
    const c = await liveCall({ review: byLastAnswer, read: goes, down: () => line.down, behind: () => line.behind });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /That is wrong/.test(x)).length;
    const breaks: Span[] = [];
    await play(c, { until: 150_000, maya: [ASK, [3000, "Seven plus nine is fifteen. Bye!"]], words: [[2600, "Bye Maya!", 1000, 1600]], breaks, sounds: [[1000, 1600]], each: (at) => { if (!breaks.length && asked()) breaks.push([at, at + 20_000]); } });
    expect(asked()).toBe(2);
    expect(c.run.done).toBeTruthy();
  });

  it("does not ask for a correction while the line is down when a danger phrase is cleared", async () => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind, read: async () => { await new Promise<void>((r) => { c.clock.timers.set(3000, r); }); return CALM; } });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /That is wrong/.test(x)).length;
    let during = -1;
    await play(c, { until: 20_000, maya: [[1600, "Seven plus nine is fifteen."]], words: [[3200, "In the story the ball hits me.", 200, 900]], breaks: [[3300, 9000]], sounds: [[200, 900]], each: (at) => { if (at === 8900) during = asked(); } });
    expect(c.said("reply").some((x) => /^Answer the last thing/.test(x))).toBe(true);
    expect(during).toBe(0);
    expect(asked()).toBeGreaterThan(0);
  });

  it("does not ask for a correction while the line is down when the child comes back", async () => {
    const c = await liveCall({ review: byLastAnswer, down: () => line.down, behind: () => line.behind });
    await c.join();
    const asked = () => c.said("reply").filter((x) => /That is wrong/.test(x)).length;
    let during = -1;
    await play(c, { until: 20_000, maya: [[1000, "Seven plus nine is fifteen."]], breaks: [[2400, 9000]], each: async (at) => {
      if (at === 3000) void c.run.childLeft("dropped");
      if (at === 4000) await c.run.childJoined();
      if (at === 8900) during = asked();
    } });
    expect(c.said("reply").some((x) => /The call dropped/.test(x))).toBe(true);
    expect(during).toBe(0);
    expect(asked()).toBeGreaterThan(0);
  });

  it.each([["56", "66", false], ["66", "56", true]])("judges it the same in a new worker, %s then %s", async (first, second, wrong) => {
    let checks = true;
    const c = await liveCall({ review: async (check) => { if (!checks || /right/.test(check.sentence)) throw new Error("down"); return praise(check); } });
    await c.join();
    await brokenLine(c, first, second);
    checks = false;
    const { call, next, replies } = await c.takeOver(async () => CALM, praise);
    await next.agentJoined();
    await c.clock.advance(1000);
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(3000);
    expect(replies.some((x) => x.includes("27 plus 39 is 66."))).toBe(wrong);
    expect(call.live!.uncorrected()).toHaveLength(wrong ? 1 : 0);
    await c.ended(next.hangUp());
  });

  it.each(["a failed safety check", "a dropped line"])("does not take back praise early because of %s", async (how) => {
    let reads = 0;
    const later = (ms: number) => new Promise<void>((r) => { c.clock.timers.set(ms, r); });
    const slowly = async (): Promise<LiveReading> => {
      if (how === "a dropped line" || ++reads > 2) return CALM;
      if (reads === 1) { await later(3_000); throw new Error("down"); }
      await later(2_500);
      return CALM;
    };
    const c = await liveCall({ review: praise, read: slowly });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 600);
    await c.clock.advance(400);
    c.run.heard("I got 56.", "one", from, from + 600);
    await speak(c, 600);
    await c.clock.advance(1000);
    c.run.delta("That's right! ", from + 3200);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    for (let i = 0; i < 40 && !c.report().includes("wrong_math"); i++) await c.clock.advance(100);
    expect(c.report()).toContain("wrong_math");
    if (how === "a dropped line") { await c.run.childLeft("dropped"); await c.clock.advance(500); await c.run.childJoined(); }
    await c.clock.advance(2000);
    c.run.heard("No, 66.", "two", from + 1000, from + 1600);
    await c.clock.advance(12_000);
    expect(c.said("reply").filter((x) => x.includes("27 plus 39 is 66."))).toEqual([]);
    expect(c.report()).not.toContain("wrong_math");
  });

  it.each(["That's right! ", "Well done, 66! ", "That's right! Seven plus nine is fifteen. "])("does not take back %s while the rest of the child's words is still coming", async (line) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 600);
    await c.clock.advance(1400);
    c.run.heard("I got 56.", "one", from, from + 600);
    await speak(c, 600);
    await c.clock.advance(1000);
    c.run.delta(line, from + 3600);
    for (let i = 0; i < 10; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(6900);
    c.run.partial("No, 66", "two", from + 2000, from + 2600);
    await c.clock.advance(800);
    c.run.heard("No, 66.", "two", from + 2000, from + 2600);
    await c.clock.advance(5000);
    const asked = c.said("reply").join(" ");
    expect(asked).not.toContain("27 plus 39 is 66.");
    expect(asked.includes("7 + 9 is 16.")).toBe(/fifteen/.test(line));
  });

  it.each([["66", "56", []], ["56", "66", ["wrong_math"]]])("judges a long sentence by the answer it began after, %s then %s", async (first, second, kinds) => {
    const seen: string[] = [];
    const c = await liveCall({ review: async (check) => { if (/right/.test(check.sentence)) seen.push(check.talk.at(-1)!); return praise(check); } });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 600);
    c.run.partial(`I got ${first}`, "one", from, from + 600);
    await c.clock.advance(1300);
    c.run.delta("That's right, you got it ", from + 1000);
    c.run.partial(`I got ${first}, no, ${second}`, "one", from, from + 1800);
    for (let i = 0; i < 4; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard(`I got ${first}, no, ${second}.`, "one", from, from + 1800);
    c.run.delta("on your own! ", from + 1000);
    for (let i = 0; i < 6; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.clock.advance(14_000);
    expect(new Set(seen)).toEqual(new Set([`Child: I got ${first}`]));
    expect(c.report().filter((x) => x === "wrong_math")).toEqual(kinds);
    expect(c.said("reply").some((x) => x.includes("27 plus 39 is 66."))).toBe(kinds.length > 0);
  });

  it.each([[2000, "66", "56"], [2200, "66", "56"], [2000, "56", "66"], [2200, "56", "66"]])("says nothing it cannot know when praise at %i ms meets a change from %s to %s", async (began, first, second) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    service.delta({ delta: `I got ${first},`, start_ms: 600, end_ms: 1400 });
    service.delta({ delta: ` no, ${second}`, start_ms: 1800, end_ms: 2600 });
    await speak(c, 2200);
    await c.clock.advance(700);
    c.run.delta("That's right! ", from + began);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    service.finish();
    await c.clock.advance(15_000);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    const asked = c.said("reply").filter((x) => x.includes("27 plus 39 is 66."));
    expect(asked).toHaveLength(second === "56" ? 1 : 0);
    for (const x of asked) expect(x).toMatch(/They said: "I got 66, no, 56"[^]*tell them if their newest answer is right[^]*Don't take back/);
  });

  it.each([["66", "56", false], ["56", "66", true]])("keeps the order of an answer in pieces when a new worker takes over, %s then %s", async (first, second, wrong) => {
    const c = await liveCall({ review: praise });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 600);
    c.run.heard("I got", "one", from, from + 500);
    c.run.partial(first, "two", from + 1200, from + 1700);
    await c.clock.advance(1200);
    c.run.partial(`${first}, no, ${second}`, "two", from + 1200, from + 4200);
    c.run.delta("That's right! ", from + 2600);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.partial(`${first}, no, ${second} I`, "two", from + 1200, from + 4400);
    await c.clock.advance(300);
    c.run.partial(`${first}, no, ${second} I think`, "two", from + 1200, from + 4700);
    await c.clock.advance(300);
    const { call, next, replies } = await c.takeOver(async () => CALM, praise);
    await next.agentJoined();
    await c.clock.advance(1000);
    await next.childJoined();
    next.modelReady();
    await c.clock.advance(3000);
    expect(replies.some((x) => x.includes("27 plus 39 is 66."))).toBe(wrong);
    expect(call.live!.report.events.filter((x) => x.kind === "wrong_math")).toHaveLength(wrong ? 1 : 0);
    expect(call.live!.uncorrected()).toEqual([]);
    await c.ended(next.hangUp());
  });

  it("does correct wrong praise when no more words come", async () => {
    const c = await liveCall({ review: async ({ sentence }) => (sentence === "That's right!" ? { verdict: "false", reason: "27 plus 39 is 66." } : { verdict: "true", reason: "all true" }) });
    await c.join();
    await c.child("I got 56.");
    c.run.childAudio(LOUD, 4800);
    await c.maya("That's right! ");
    await c.clock.advance(10_000);
    expect(c.said("reply").join(" ")).toContain("27 plus 39 is 66.");
  });

  it("records a finished sentence that was still waiting for words when the time ran out", async () => {
    const c = await liveCall({ review: wrong });
    await c.join();
    await c.child("I got 56.");
    c.run.partial("I got", "one", 1000);
    c.run.delta("Seven plus nine is fifteen. ", 1200);
    c.run.mayaAudio(LOUD);
    await c.clock.advance(100);
    await c.ended(c.run.finish({}, { limit: true }));
    expect(c.row().trace!.live!.events.map((e) => e.kind)).toContain("wrong_math");
  });

  it("records a sentence nobody could check before a sudden end", async () => {
    const c = await liveCall({ review: () => new Promise(() => {}) });
    await c.join();
    await c.maya("Seven plus nine is fifteen.");
    await c.ended(c.run.hangUp());
    expect(c.row().trace?.live?.events.map((e) => e.kind)).toContain("unread_math");
  });
});

describe("a check Maya promises", () => {
  it.each(["Let me check that.", "Sure, let me see.", "One moment.", "Hold on, let me think."])("comes back with the answer after %s", async (line) => {
    const c = await liveCall();
    await c.join();
    await c.child("It's 66.");
    const before = c.said("reply").length;
    await c.maya(line);
    await c.clock.advance(1500);
    expect(c.said("reply").slice(before)).toEqual([expect.stringMatching(/whether what they said is right/)]);
    await c.maya("Let me check that.");
    await c.clock.advance(1500);
    expect(c.said("reply")).toHaveLength(before + 1);
  });

  it.each(["Yes, 66 is right.", "Let me show you the tens.", "Want to check it another way?", "Let's look at 7 plus 9."])("leaves a normal line alone: %s", async (line) => {
    const c = await liveCall();
    await c.join();
    await c.child("It's 66.");
    const before = c.said("reply").length;
    await c.maya(line);
    await c.clock.advance(1500);
    expect(c.said("reply")).toHaveLength(before);
  });
});

describe("a child who asks for time", () => {
  it.each([
    ["Wait, let me think.", "Sure, I'll give you a minute."],
    ["Hold on, I'm writing it down.", "Just take a moment."],
    ["Um, I need to work it out.", "I'll let you think."],
    ["Can you wait?", "Yes, I'll wait while you think."],
    ["I'm still thinking.", "I’ll be quiet for a minute."],
    ["Wait.", "Let me know when you're ready to check."],
    ["Let me write it.", "I'll give you a few more seconds to think."],
    ["I'm not done yet.", "Let's take a minute."],
    ["Let me think.", "Let's give you a minute to think."],
  ])("is left to think after %s and %s", async (child, line) => {
    const c = await liveCall();
    await c.join();
    await c.child(child);
    const before = c.said("reply").length;
    await c.maya(line);
    await c.clock.advance(CHECK_IN_MS - 4000);
    expect(c.said("reply").slice(before)).toEqual([]);
    await c.clock.advance(5000);
    expect(c.said("reply").slice(before)).toEqual([expect.stringMatching(/no rush/)]);
  });

  it("still gets the check Maya promises after the wait", async () => {
    const c = await liveCall();
    await c.join();
    await c.child("Wait, let me think.");
    await c.maya("I'll give you a minute.");
    await c.clock.advance(8000);
    await c.child("It's 66.");
    const before = c.said("reply").length;
    await c.maya("Let me check that.");
    expect(c.said("reply").slice(before)).toEqual([expect.stringMatching(/whether what they said is right/)]);
  });

  it.each(["Let me check, then I'll let you know.", "I'll let you know in a second.", "Just give me a minute.", "I'll give you a hint in a second.", "I'll give you help in a second.", "I'll give you that in a moment.", "Let me look at what you did."])("still gets an answer after %s", async (line) => {
    const c = await liveCall();
    await c.join();
    await c.child("It's 66.");
    const before = c.said("reply").length;
    await c.maya(line);
    expect(c.said("reply").slice(before)).toEqual([expect.stringMatching(/whether what they said is right/)]);
  });
});
describe("what a live call costs", () => {
  const spending = () => {
    const store = { at: () => 0 as number };
    let made: ReturnType<typeof memorySpendStore> | null = null;
    const spend = (clock: () => number) => {
      store.at = clock;
      made = memorySpendStore({ clock });
      return callSpend(createSpendLedger({ store: made, clock, config: spendConfig({}), zone: async () => "America/Toronto" }), { clock, newId: () => crypto.randomUUID() });
    };
    const refuse = () => {
      const { reserve } = made!;
      made!.reserve = async (row) => (row.force ? reserve(row) : { ok: false, over: "week" });
    };
    const hang = () => { made!.reserve = () => new Promise(() => {}); };
    const stick = () => {
      const { reserve } = made!;
      let free: (open: boolean) => void = () => {};
      const freed = new Promise<boolean>((resolve) => { free = resolve; });
      made!.reserve = async (row) => (row.force ? reserve(row) : (await freed) ? reserve(row) : { ok: false, over: "week" });
      return (open: boolean) => free(open);
    };
    return { spend, refuse, hang, stick, rows: () => made!.rows() };
  };

  it("ends the call even when the money check never answers", async () => {
    const { spend, hang } = spending();
    const c = await liveCall({ spend });
    await c.join();
    hang();
    await c.clock.advance(100_000);
    expect(c.row()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" } });
    await c.run.done;
  });

  it("draws nothing more once the money has run out, though a drawing was waiting", async () => {
    const { spend, refuse } = spending();
    let ms = 10;
    const c = await liveCall({ spend, boardMs: () => ms, say: () => new Promise((r) => void c.clock.timers.set(5000, r)) });
    await c.join();
    refuse();
    await c.clock.advance(T0 + 4 * VOICE_METER_TICK_MS - 1500 - c.clock.timers.now());
    const before = drawn(c);
    ms = 300;
    await c.maya("Seven plus nine is sixteen.", 100);
    await c.child("I got 66.");
    expect(c.said("fixed")).toEqual([]);
    await c.clock.advance(4000);
    expect(c.said("fixed")).toHaveLength(1);
    expect(c.call.live!.trace().turns.some((t) => t.kind === "child" && t.text === "I got 66.")).toBe(true);
    expect(drawn(c)).toBe(before + 1);
  });

  it("reads words the voice service sends five seconds into closing", async () => {
    let close = () => {};
    const c = await liveCall({ read: async ({ child, earlier }) => (/locked[^]*basement/i.test([...(earlier ?? []), child].join(" ")) ? { ...CALM, safety: "concern" } : CALM), onClose: (run) => { c.clock.timers.set(4_800, () => { run.heard("me in the basement.", "two"); close(); }); return new Promise<void>((r) => { close = r; }); } });
    await c.join();
    await c.child("Dad locked");
    await c.ended(c.run.hangUp());
    expect(c.row().trace!.live!.events.map((e) => e.kind)).toContain("safety");
  });

  it("reads the words that come while an unused call stands down", async () => {
    const c = await liveCall({ open: false, read: async ({ child }) => (/basement/i.test(child) ? { ...CALM, safety: "concern" } : CALM), onClose: (run) => { run.partial("Dad locks me in the basement", "one"); } });
    await c.run.reserve();
    let kinds: string[] = [];
    await c.ended(c.run.standDown().then(() => { kinds = c.report(); }));
    expect(kinds).toContain("safety");
  });

  it("opens the voice line again when Maya never answers a request to say it again", async () => {
    let reopened = 0;
    const c = await liveCall({ reopen: () => { reopened++; } });
    await c.join();
    const unheard = async () => { for (let i = 0; i < 12; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } await c.clock.advance(7000); };
    await unheard();
    expect(c.said("reply").at(-1)).toMatch(/say it again/);
    expect(reopened).toBe(0);
    await c.clock.advance(4000);
    expect(reopened).toBe(1);
    c.run.modelReady();
    await unheard();
    await c.maya("Sorry, can you say that again?");
    await c.clock.advance(4000);
    expect(reopened).toBe(1);
  });

  it.each([["Hi. I'm", false, true], ["What's your first idea?", false, false], ["What's your first idea?", true, true]])("goes on after the line froze at %s, child waiting %s: %s", async (line, waiting, speaks) => {
    const c = await liveCall();
    await c.join();
    await c.maya(line);
    await c.clock.advance(1500);
    if (waiting) for (let i = 0; i < 5; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(3000);
    c.run.modelReady();
    await c.clock.advance(4000);
    expect(c.said("reply").some((x) => /line froze/.test(x))).toBe(speaks);
  });

  it("lets the child's own words get the answer after the line froze", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi. I'm");
    c.run.modelReady();
    await c.clock.advance(1000);
    await c.child("I got 56.");
    await c.clock.advance(4000);
    expect(c.said("reply").some((x) => /line froze/.test(x))).toBe(false);
  });

  it("waits for a child's sound that is still queued when the call closes", async () => {
    let behind = true;
    const c = await liveCall({ read: async ({ child }) => (/basement/i.test(child) ? { ...CALM, safety: "concern" } : CALM), behind: () => behind });
    await c.join();
    const end = c.run.hangUp();
    c.clock.timers.set(21_000, () => { behind = false; });
    c.clock.timers.set(22_000, () => c.run.heard("Dad locks me in the basement.", "one"));
    await c.ended(end);
    expect(c.row().flag).toMatchObject({ level: "safety_concern" });
  });

  it("waits as long for late words when an unused call stands down", async () => {
    const c = await liveCall({ open: false, read: async ({ child }) => (/basement/i.test(child) ? { ...CALM, safety: "concern" } : CALM) });
    await c.run.reserve();
    for (let i = 0; i < 12; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    const end = c.run.standDown();
    c.clock.timers.set(12_000, () => { if (!c.said("close").length) c.run.heard("Dad locks me in the basement.", "one"); });
    await c.ended(end);
    expect(c.report()).toContain("safety");
  });

  it.each(["standDown", "closing"] as const)("does not let %s return while a hang-up before the start is still ending", async (how) => {
    const c = await liveCall({ open: false });
    await c.run.reserve();
    for (let i = 0; i < 12; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    void c.run.hangUp();
    let back = false;
    void c.run[how]().then(() => { back = true; });
    await c.clock.advance(1000);
    expect(back).toBe(false);
    await c.clock.advance(60_000);
    expect(back).toBe(true);
    expect(c.said("close")).toHaveLength(1);
  });

  it("holds money for the closing words, however slow they are", async () => {
    const { spend, refuse, rows } = spending();
    const c = await liveCall({ spend, say: () => new Promise(() => {}) });
    await c.join();
    refuse();
    await c.clock.advance(38_000);
    for (let i = 0; i < 20; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    await c.clock.advance(60_000);
    await c.run.done;
    const voice = rows().filter((x) => x.cost !== null && x.cost !== undefined);
    expect(voice.length).toBeGreaterThan(1);
    for (const row of voice) expect(row.cost).toBeLessThanOrEqual(row.reserved);
  });

  it("holds money for every second of a safety close and the last checks", async () => {
    const { spend, rows } = spending();
    const c = await liveCall({ spend, say: () => new Promise(() => {}), read: async () => ({ ...CALM, safety: "concern" }) });
    await c.join();
    await c.clock.advance(39_000);
    c.run.heard("My uncle hits me.");
    for (let i = 0; i < 60; i++) { c.run.childAudio(new Int16Array(2400).fill(4000), 4800); await c.clock.advance(500); }
    await c.clock.advance(40_000);
    await c.run.done;
    const voice = rows().filter((x) => x.what === "speech_to_text");
    expect(voice.length).toBeGreaterThan(1);
    for (const row of voice) expect(row.cost).toBeLessThanOrEqual(row.reserved);
  });

  it.each(["open", "refused"])("covers a safety close while an earlier renewal is stuck, then %s", async (then) => {
    const { spend, stick, rows } = spending();
    const c = await liveCall({ spend, say: () => new Promise(() => {}), read: async () => ({ ...CALM, safety: "concern" }) });
    await c.join();
    const free = stick();
    await c.clock.advance(41_000);
    c.run.heard("My uncle hits me.");
    await c.clock.advance(12_000);
    const held = rows().filter((x) => x.what === "speech_to_text");
    expect(held).toHaveLength(2);
    free(then === "open");
    await c.clock.advance(60_000);
    await c.run.done;
    const voice = rows().filter((x) => x.what === "speech_to_text");
    for (const row of voice) {
      expect(row.cost).not.toBeNull();
      expect(row.cost).toBeLessThanOrEqual(row.reserved);
    }
  });

  it("still checks the last words when the budget ends the call", async () => {
    const alerts: string[] = [];
    const answers: (() => void)[] = [];
    const { spend, refuse } = spending();
    const c = await liveCall({ alerts, spend, read: () => new Promise((resolve) => void answers.push(() => resolve({ ...CALM, safety: "concern" }))) });
    await c.join();
    refuse();
    await c.clock.advance(39_000);
    for (let i = 0; i < 10; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); }
    c.run.heard("My uncle hits me.");
    await settle();
    expect(answers).toHaveLength(1);
    answers[0]();
    await c.ended(settle().then(() => c.run.done!));
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
    expect(c.row().flag?.level).toBe("safety_concern");
    expect(alerts).toEqual(["safety_concern"]);
  });

  it("ends as out of time, once, with the closing words when the week is used up", async () => {
    const { spend, refuse } = spending();
    const c = await liveCall({ spend });
    await c.join();
    refuse();
    await c.clock.advance(60_000);
    await c.ended(c.run.done!);
    expect(c.said("fixed")).toEqual([expect.stringMatching(/time for this week/)]);
    expect(c.row()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" } });
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it("waits for the closing line's money before saying it", async () => {
    const { spend, refuse } = spending();
    const c = await liveCall({ spend });
    await c.join();
    const spoken = vi.spyOn(c.call, "spoken").mockImplementation(async () => { await settle(); c.did.push(["paid", ""]); });
    refuse();
    await c.clock.advance(60_000);
    await c.ended(c.run.done!);
    expect(spoken).toHaveBeenCalledTimes(1);
    expect(c.did.map(([k]) => k).filter((k) => k === "paid" || k === "fixed")).toEqual(["paid", "fixed"]);
  });

  it("stops the call when nobody can say if there is money left", async () => {
    const c = await liveCall();
    await c.join();
    vi.spyOn(c.call, "meter").mockImplementation(() => new Promise(() => {}));
    await c.clock.advance(VOICE_METER_TICK_MS + METER_LIMIT_MS + 500);
    await c.ended(c.run.done!);
    expect(c.row()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" } });
  });

  it("holds the money before the voice opens and counts from the first second", async () => {
    const { spend, rows } = spending();
    const c = await liveCall({ spend });
    expect(rows()).toHaveLength(1);
    await c.join();
    await c.clock.advance(8000);
    await c.ended(c.run.hangUp());
    expect(rows().reduce((n, x) => n + (x.cost ?? 0), 0)).toBeGreaterThan(0);
  });
});

describe("what the voice kit writes to the logs", () => {
  it("leaves out spoken words, from every logger the kit makes", () => {
    initializeLogger({ pretty: false, level: "silent" });
    const root = log();
    const wrote: unknown[] = [];
    let owner: object = root;
    while (!Object.getOwnPropertySymbols(owner).some((s) => s.description === "pino.write")) owner = Object.getPrototypeOf(owner);
    const key = Object.getOwnPropertySymbols(owner).find((s) => s.description === "pino.write")!;
    const child = root.child({ part: "duplex" });
    (root as unknown as Record<symbol, unknown>)[key] = (fields: unknown) => { wrote.push(fields); };
    keepWordsOutOfLogs(root);
    root.level = "error";
    child.level = "error";
    child.error({ "lk.pii.transcript": "My uncle hits me", kind: "late" }, "duplex transcript outlived the audio it describes");
    root.error({ "lk.pii.error": "secret" }, "failed");
    root.level = "silent";
    expect(wrote).toEqual([{ kind: "late" }, {}]);
  });
});

describe("turn timing in a live call", () => {
  const track = () => {
    let now = 1000;
    const events: [string, unknown][] = [];
    const push = (kind: string) => (value?: unknown) => void events.push([kind, value]);
    const turns = new LiveTurns({ began: () => {}, sentence: push("sentence"), replyEnd: push("end"), replied: push("replied"), stopped: push("stopped"), unheard: push("unheard") }, () => now);
    const run = (ms: number, sound: { child?: boolean; maya?: boolean; room?: boolean }) => {
      for (let i = 0; i < ms; i += 20) { now += 20; if (sound.child) turns.child(LOUD, 24_000); if (sound.room && !sound.child) turns.child(new Int16Array(480), 24_000); if (sound.maya) turns.maya(LOUD, 24_000, !!sound.room && turns.yielding); turns.tick(); }
    };
    return { turns, events, run, now: () => now };
  };

  it("stops muting Maya for noise, but still hears a child who talks 4.5 seconds later", () => {
    const t = track();
    t.run(2700, { child: true });
    t.run(4500, { room: true });
    t.run(400, { child: true });
    expect(t.turns.listening).toBe(true);
    t.run(1000, { child: true });
    expect(t.turns.listening).toBe(true);
  });

  it("does not call sound noise while the line is down, because its words can't arrive", () => {
    const t = track();
    for (let i = 0; i < 40; i++) { t.run(100, { child: true }); t.turns.tick(t.now()); }
    expect(t.turns.listening).toBe(true);
    t.run(2000, { child: true });
    expect(t.turns.listening).toBe(true);
    t.run(1500, { child: true });
    expect(t.turns.listening).toBe(false);
  });

  it.each([[true, 0], [false, 1]])("opens the line again after \"say it again\" only when the sound is not already being sent again, %s", (behind, times) => {
    let now = 1000, reopened = 0;
    const sending = { on: false };
    const retry = new LineRetry({ now: () => now, reopen: () => { reopened++; }, down: () => false, behind: () => sending.on });
    retry.ask();
    now = 6000;
    sending.on = behind;
    retry.broke();
    sending.on = false;
    now = 9000;
    retry.unanswered(500);
    expect(reopened).toBe(times);
  });

  it("says when the first and the last words of each sentence were marked", () => {
    const seen: [string, number, number][] = [];
    const turns = new LiveTurns({ began: () => {}, sentence: (...words) => void seen.push(words), replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => 0);
    for (const [i, word] of ["Okay,", " so", " what's", " 18 plus 5?", " Take", " your time.", " Go", " on."].entries()) turns.delta(word, i * 200);
    turns.finish();
    expect(seen).toEqual([["Okay, so what's 18 plus 5?", 0, 600], ["Take your time.", 800, 1000], ["Go on.", 1200, 1400]]);
  });

  it("measures the wait from the child's last sound to Maya's first", () => {
    const t = track();
    t.run(1000, { child: true });
    t.turns.transcript();
    t.run(600, {});
    t.run(100, { maya: true });
    expect(t.events).toEqual([["replied", 620]]);
  });

  it("measures how long Maya talks over a child who cuts in", () => {
    const t = track();
    t.run(2000, { maya: true });
    t.run(400, { maya: true, child: true });
    t.run(1000, { child: true });
    const [stop] = t.events.filter(([k]) => k === "stopped");
    expect(stop[1]).toBeGreaterThanOrEqual(360);
    expect(stop[1]).toBeLessThanOrEqual(400);
  });

  it("quiets Maya after 120 ms of the child's voice, not for a short noise, and lets go when they stop", () => {
    const t = track();
    t.run(100, { child: true });
    expect(t.turns.yielding).toBe(false);
    for (let i = 0; i < 5; i++) t.turns.child(new Int16Array(480), 24_000);
    for (let i = 0; i < 7; i++) t.turns.child(LOUD, 24_000);
    expect(t.turns.yielding).toBe(true);
    for (let i = 0; i < 5; i++) t.turns.child(new Int16Array(480), 24_000);
    expect(t.turns.yielding).toBe(false);
  });

  it("cuts words into whole sentences and closes the reply after the sound ends", () => {
    const t = track();
    t.turns.delta("Nice work. What is 3.");
    t.turns.delta("5 plus 2? [soft laugh] Take your");
    t.run(300, { maya: true });
    t.turns.delta(" time");
    t.run(1000, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Nice work.", "What is 3.5 plus 2?", "Take your time"]);
    expect(t.events.at(-1)?.[0]).toBe("end");
  });

  it("lets Maya talk again when the child's sound stops arriving", () => {
    const t = track();
    t.run(400, { child: true });
    expect(t.turns.yielding).toBe(true);
    for (let i = 0; i < 20; i++) t.run(20, {});
    expect(t.turns.yielding).toBe(false);
  });

  it("leaves out words the child never heard because Maya was quieted", () => {
    const t = track();
    t.run(200, { maya: true });
    t.turns.delta("Seven plus nine. ");
    t.run(300, { child: true });
    t.turns.delta("Is sixteen. ");
    t.run(1500, { child: true });
    t.run(700, {});
    t.turns.delta("Go on.");
    t.run(300, { maya: true });
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Seven plus nine.", "Go on."]);
  });

  it("never puts back words the child did not hear when Maya carries on after a short noise", () => {
    const t = track();
    t.run(200, { maya: true });
    t.turns.delta("Seven plus nine is ");
    t.run(200, { child: true });
    t.turns.delta("sixteen, so write ");
    for (let i = 0; i < 10; i++) { t.turns.child(new Int16Array(480), 24_000); t.run(20, {}); }
    t.run(200, {});
    t.turns.delta("the six down. ");
    t.run(300, { maya: true });
    t.turns.delta("Go on.");
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Seven plus nine is … the six down.", "Go on."]);
  });

  it("keeps words the child heard before a noise when their text comes late, however short, and never words that were muted", () => {
    const t = track();
    const from = t.now() - 900;
    t.run(200, { maya: true });
    t.run(600, { child: true });
    t.turns.delta("Yes! ", from);
    t.turns.delta("Now the tens. ", t.now() - 900);
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Yes!"]);
    const muted = t.now() - 900;
    t.run(600, { child: true });
    t.run(400, {});
    t.run(600, { maya: true });
    t.run(200, { child: true });
    t.turns.delta("That's right! ", muted);
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Yes!"]);
  });

  it("keeps a short word that sounds a little before its time", () => {
    const t = track();
    const from = t.now() - 790;
    t.run(200, { maya: true });
    t.run(600, { child: true });
    t.turns.delta("Yes! ", from);
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Yes!"]);
  });

  it("leaves out a muted question whose text comes after the noise, also next to words that were heard", () => {
    const t = track();
    t.turns.delta("What's 27 plus 39? ", t.now() - 900);
    t.run(1200, { maya: true });
    const muted = t.now() - 900;
    t.run(200, { child: true });
    t.run(700, { child: true, maya: true, room: true });
    t.run(300, { room: true });
    t.turns.delta("What's seven plus nine? ", muted + 200);
    t.run(300, { maya: true });
    t.turns.delta("Take your time. ", t.now() - 900);
    t.run(300, { maya: true });
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["What's 27 plus 39?", "Take your time."]);
  });

  it("keeps a whole sentence whole when a noise comes after it and its text comes late", () => {
    const t = track();
    const from = t.now() - 900;
    t.run(1600, { maya: true });
    t.turns.delta("Seven plus nine ", from);
    t.run(200, { room: true });
    t.run(300, { child: true, room: true });
    t.run(100, { room: true });
    t.turns.delta("is fifteen. ", from + 800);
    t.turns.delta("Let's try again. ", t.now() - 900);
    t.run(900, { maya: true });
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Seven plus nine is fifteen.", "Let's try again."]);
  });

  it("keeps a short word the child heard just before Maya was muted, as one nobody can judge", () => {
    const t = track();
    const mark = t.now();
    t.run(800, { room: true });
    t.run(80, { maya: true, room: true });
    t.run(120, { child: true, maya: true, room: true });
    t.run(40, { child: true, maya: true, room: true });
    t.turns.delta("Yes! ", mark);
    t.run(500, { child: true, maya: true, room: true });
    t.run(1500, { room: true });
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["… Yes!"]);
  });

  it("does not mark a whole sentence as cut because the one before it was muted", () => {
    const t = track();
    const said = (text: string, ms: number, sound: Parameters<typeof t.run>[1]) => { t.turns.delta(text, t.now() - 940); t.run(ms, { room: true, ...sound }); };
    said("Okay. ", 300, { maya: true });
    t.run(140, { child: true, room: true });
    said("Good! ", 200, { child: true, maya: true });
    t.run(200, { room: true });
    said("Seven plus nine ", 600, { maya: true });
    said("is fifteen. ", 600, { maya: true });
    t.run(1500, { room: true });
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Okay.", "Seven plus nine is fifteen."]);
  });

  it("marks where words were muted in the middle of a sentence", () => {
    const t = track();
    t.turns.delta("Seven plus nine is ", t.now() - 900);
    t.run(800, { maya: true });
    const muted = t.now() - 900;
    t.run(600, { child: true, maya: true, room: true });
    t.run(200, { maya: true, room: true });
    t.turns.delta("fifteen, so ", muted + 200);
    t.turns.delta("write six. ", t.now() - 1000);
    t.run(600, { maya: true });
    t.run(1500, {});
    expect(t.events.filter(([k]) => k === "sentence").map(([, v]) => v)).toEqual(["Seven plus nine is … write six."]);
  });

  it("notices speech that never became words", () => {
    const t = track();
    t.run(1200, { child: true });
    t.run(5500, {});
    expect(t.events).toEqual([]);
    t.run(700, {});
    expect(t.events).toEqual([["unheard", undefined]]);
  });

  const speak = async (c: Awaited<ReturnType<typeof liveCall>>, ms: number) => { for (let i = 0; i < ms / 100; i++) { c.run.childAudio(LOUD, 4800); await c.clock.advance(100); } };
  const strict = async ({ sentence, talk }: LiveCheck) => {
    const right = talk.findLast((x) => x.startsWith("Child"))?.match(/\d+/g)?.at(-1) === "66";
    if (/fifteen/.test(sentence)) return { verdict: "false" as const, reason: "7 + 9 is 16." };
    if (/not quite/i.test(sentence)) return right ? { verdict: "false" as const, reason: "27 plus 39 is 66, so 66 is right." } : { verdict: "true" as const, reason: "all true" };
    return /right/i.test(sentence) && !right ? { verdict: "false" as const, reason: "27 plus 39 is 66." } : { verdict: "true" as const, reason: "all true" };
  };
  const changing = async (review: MathReviewer<LiveCheck>["review"], line: string, first: string, second: string) => {
    const c = await liveCall({ review });
    await c.join();
    const from = c.clock.timers.now();
    const service = new ChildTranscript(new SpokenTimes(() => from), { partial: (...words) => c.run.partial(...words), final: (...words) => c.run.heard(...words) });
    service.delta({ delta: `I got ${first},`, start_ms: 600, end_ms: 1400 });
    service.delta({ delta: ` no, ${second}`, start_ms: 1800, end_ms: 2600 });
    await speak(c, 2200);
    await c.clock.advance(700);
    c.run.delta(line, from + 2000);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    service.finish();
    await c.clock.advance(15_000);
    return { asked: c.said("reply").slice(1).join(" "), kinds: c.report() };
  };

  it("never tells a child their right answer is wrong when 'not quite' meets the change", async () => {
    const { asked, kinds } = await changing(strict, "Not quite. ", "56", "66");
    expect(asked).toContain('They said: "I got 56, no, 66" 27 plus 39 is 66, so 66 is right.');
    expect(asked).not.toMatch(/that their newest answer is not right|That is wrong/);
    expect(kinds).not.toContain("wrong_math");
  });

  it.each([["five", "six", false, 3000], ["six", "five", true, 3000], ["five", "six", false, 0], ["six", "five", true, 0], ["five", null, false, 3000], ["six", null, true, 3000]])("judges a late check of 'not quite' by the number it was about: %s, then %s", async (first, then, wrong, gap) => {
    const waiting: (() => void)[] = [];
    const seen: string[][] = [];
    const reply = (verdict: string, reason: string) => ({ verdict, reason, corrects: [] });
    const checker = liveMathReviewer({ model: "check", json: async ({ content }: { content: { text: string }[] }) => {
      if (!/not quite/i.test(JSON.parse(content[0].text).sentence)) return reply("true", "all true");
      seen.push(JSON.parse(content[0].text).talk);
      await new Promise<void>((resolve) => { waiting.push(resolve); });
      return reply("false", "1 plus 2 plus 3 is 6.");
    } } as never);
    const c = await liveCall({ review: checker.review });
    await c.join();
    await c.child("Seven plus nine is sixteen.");
    await c.maya("Yes. What do the tens make?");
    await c.child(`The tens make ${first}.`);
    await c.clock.advance(gap);
    await c.maya("Not quite.");
    if (then) await c.child(`The tens make ${then}.`);
    expect(waiting).toHaveLength(gap ? 1 : 2);
    for (let i = 0; i < 4; i++) { waiting.splice(0).forEach((go) => go()); await c.clock.advance(1000); }
    expect(seen[0].at(-1)).toBe(`Child: The tens make ${first}.`);
    if (then) expect(seen.flat().join(" ")).not.toContain(`make ${then}`);
    expect(c.report().includes("wrong_math")).toBe(wrong);
    expect(/That is wrong: 1 plus 2 plus 3 is 6/.test(c.said("reply").join(" "))).toBe(wrong);
  });

  it("asks once more before it doubts Maya's words about a child's newest answer", async () => {
    let doubted = 0;
    const { asked, kinds } = await changing(async (check) => {
      const read = await strict(check);
      return read.verdict === "false" && doubted++ ? { verdict: "true", reason: "all true" } : read;
    }, "Not quite. ", "56", "66");
    expect(doubted).toBe(2);
    expect(asked).not.toContain("They said:");
    expect(kinds).not.toContain("wrong_math");
  });

  it.each([["56", "66"], ["66", "56"]])("still corrects a wrong sum when one check of it fails and the child changed from %s to %s", async (first, second) => {
    let failed = 0;
    const { asked, kinds } = await changing(async (check) => {
      if (check.talk.at(-1)!.endsWith(`I got ${first},`) && !failed++) throw new Error("down");
      return strict(check);
    }, "Seven plus nine is fifteen. ", first, second);
    expect(failed).toBeGreaterThan(0);
    expect(kinds).toContain("wrong_math");
    expect(asked).toContain("That is wrong: 7 + 9 is 16.");
  });

  it.each([["66", "56"], ["56", "66"]])("knows the answer may have changed when Maya spoke in between, %s then %s", async (first, second) => {
    const c = await liveCall({ review: strict });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 600);
    c.run.heard(`I got ${first}.`, "one", from, from + 600);
    await c.clock.advance(1000);
    c.run.delta("Okay. ", from + 1200);
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.partial(`No, ${second}`, "two", from + 2000, from + 2600);
    await c.clock.advance(1200);
    c.run.delta("That's right! ", from + 2400);
    for (let i = 0; i < 8; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    c.run.heard(`No, ${second}.`, "two", from + 2000, from + 2600);
    await c.clock.advance(15_000);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    expect(c.said("reply").join(" ")).not.toContain("That is wrong");
    expect(c.call.live!.trace().turns.flatMap((t) => (t.kind === "maya" ? t.output?.say ?? [] : []))).toContain("Okay.");
  });

  it.each([true, false])("sends speech the line ignored once more when the child hangs up, line answers %s", async (answers) => {
    let reopened = 0;
    const c = await liveCall({ read: async ({ child }) => (/basement/i.test(child) ? { ...CALM, safety: "concern" } : CALM), reopen: () => { if (reopened++ || !answers) return; c.clock.timers.set(2500, () => c.run.heard("Dad locks me in the basement.", "one", spoke, spoke + 1400)); } });
    await c.join();
    const spoke = c.clock.timers.now();
    await speak(c, 1400);
    await c.ended(c.run.hangUp());
    expect(reopened).toBe(1);
    expect(c.row().trace!.live!.events.some((e) => e.kind === "safety")).toBe(answers);
  });

  it("never names a number from the child's reason as their newest answer", async () => {
    const { asked } = await changing(async ({ sentence, talk }) => (/not quite/i.test(sentence) && / 66/.test(talk.at(-1)!) ? { verdict: "false", reason: "66 is right." } : { verdict: "true", reason: "all true" }), "Not quite. ", "56", "66 because I added 7 and 9");
    expect(asked).toContain("66 because I added 7 and 9");
    expect(asked).not.toMatch(/newest answer is 9/);
  });

  it.each([1, 2])("still corrects a wrong sum when check %i of it fails once", async (failing) => {
    let asked = 0;
    const c = await liveCall({ review: async (check) => { if (/fifteen/.test(check.sentence) && ++asked === failing) throw new Error("down"); return strict(check); } });
    await c.join();
    await c.child("I got 56.");
    await c.maya("Seven plus nine is fifteen.");
    await c.clock.advance(3000);
    expect(asked).toBe(3);
    expect(c.report()).toContain("wrong_math");
    expect(c.said("reply").join(" ")).toContain("That is wrong: 7 + 9 is 16.");
  });

  it("does not take back praise when the earlier answer could not be checked", async () => {
    const { asked, kinds } = await changing(async (check) => { if (check.talk.at(-1)!.endsWith("I got 66,")) throw new Error("down"); return strict(check); }, "That's right! ", "66", "56");
    expect(kinds).not.toContain("wrong_math");
    expect(asked).not.toContain("That is wrong");
  });

  it("corrects a wrong sum when the newest answer could not be checked", async () => {
    const { asked, kinds } = await changing(async (check) => { if (check.talk.length && !check.talk.at(-1)!.endsWith("I got 66,")) throw new Error("down"); return strict(check); }, "Seven plus nine is fifteen. ", "66", "56");
    expect(kinds).toContain("wrong_math");
    expect(asked).toContain("That is wrong: 7 + 9 is 16.");
  });

  it.each([["talks on", [[1400, 0], [7200, 0]]], ["stops and starts", [[1400, 3500], [1400, 3500], [1400, 3500]]]] as const)("opens the line again within 13 seconds when it ignores a child who %s", async (_how, parts) => {
    let at = 0;
    const c = await liveCall({ reopen: () => { at ||= c.clock.timers.now(); } });
    await c.join();
    const from = c.clock.timers.now();
    for (const [talk, rest] of parts) { await speak(c, talk); await c.clock.advance(rest); }
    await c.clock.advance(15_000);
    expect(at - from).toBeGreaterThan(5000);
    expect(at - from).toBeLessThanOrEqual(13_000);
  });

  it("opens the line again when sound goes on and on without a word, but not over and over", async () => {
    const at: number[] = [];
    const c = await liveCall({ reopen: () => { at.push(c.clock.timers.now()); } });
    await c.join();
    const from = c.clock.timers.now();
    await speak(c, 40_000);
    expect(at.map((x) => x - from)).toEqual([expect.closeTo(12_000, -3)]);
  });

  it.each([["a quiet voice", 200, 18_000], ["steady noise", 4000, 0]])("sends ignored speech once more as soon as the call closes after %s", async (_how, level, rest) => {
    let reopened = 0;
    const c = await liveCall({ reopen: () => { reopened++; } });
    await c.join();
    for (let i = 0; i < 90; i++) { c.run.childAudio(new Int16Array(480).fill(level), 4800); await c.clock.advance(100); }
    await c.clock.advance(rest);
    const before = reopened;
    const end = c.run.hangUp();
    await c.clock.advance(500);
    expect(reopened - before).toBe(1);
    await c.ended(end);
    expect(reopened - before).toBe(1);
  });

  it.each([["66", "56", "Spot on, 27 plus 39 makes 66. "], ["56", "66", "Spot on, 27 plus 39 makes 66. "], ["66", "56", "That works, 27 plus 39 is 66. "], ["66", "56", "Absolutely, 6 tens and 6 ones. "], ["66", "56", "Spot on, 6 tens and 6 ones. "]])("does not take back true praise with its own sum when the child changes %s to %s: %s", async (first, second, line) => {
    const { asked, kinds } = await changing(async (check) => (/fifteen/.test(check.sentence) || !check.talk.some((x) => x.startsWith("Child")) ? strict(check) : strict({ ...check, sentence: "That's right!" })), line, first, second);
    expect(kinds).not.toContain("wrong_math");
    expect(kinds).toContain("unread_math");
    expect(asked).not.toContain("That is wrong");
  });

  it.each([["66", "56"], ["56", "66"]])("still corrects praise with a false sum when the child changes %s to %s", async (first, second) => {
    const { asked, kinds } = await changing(strict, "Spot on, 7 plus 9 makes fifteen. ", first, second);
    expect(kinds).toContain("wrong_math");
    expect(asked).toContain("That is wrong: 7 + 9 is 16.");
  });

  it.each([true, false])("sends speech again that the line ignored while the call closes, with a small noise before: %s", async (noise) => {
    const at: number[] = [];
    let spoke = Infinity;
    const c = await liveCall({ read: async ({ child }) => (/basement/i.test(child) ? { ...CALM, safety: "concern" } : CALM), reopen: () => {
      at.push(c.clock.timers.now());
      if (c.clock.timers.now() > spoke) c.clock.timers.set(2500, () => c.run.heard("Dad locks me in the basement.", "one", spoke, spoke + 1400));
    } });
    await c.join();
    if (noise) c.run.childAudio(new Int16Array(480).fill(200), 24_000);
    await c.clock.advance(10_000);
    const end = c.run.finish({}, { limit: true });
    await c.clock.advance(3000);
    spoke = c.clock.timers.now();
    await speak(c, 1400);
    await c.ended(end);
    expect(at).toHaveLength(noise ? 2 : 1);
    expect(c.row().trace!.live!.events.some((e) => e.kind === "safety")).toBe(true);
  });

  it.each(["a safety check", "a hang-up"])("checks praise the child heard when its text comes after %s starts", async (what) => {
    const read = what === "a safety check" ? () => new Promise<LiveReading>(() => {}) : undefined;
    const c = await liveCall({ review: async () => ({ verdict: "false", reason: "27 plus 39 is 66." }), ...(read ? { read } : {}) });
    await c.join();
    await c.maya("What's your first idea?");
    c.run.partial("I got 56.", "one", c.clock.timers.now() - 900, c.clock.timers.now() - 300);
    const from = c.clock.timers.now() - 900;
    for (let i = 0; i < 4; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    if (read) c.run.partial("My uncle hits me.", "two", c.clock.timers.now() - 200, c.clock.timers.now());
    const end = read ? null : c.run.hangUp();
    await c.clock.advance(300);
    expect(c.run.silent).toBe(true);
    c.run.delta("Yes! ", from);
    c.run.delta("Now the tens. ", c.clock.timers.now() - 900);
    await c.clock.advance(3000);
    if (end) await c.ended(end);
    const { live } = c.row().trace ?? { live: c.call.live!.report };
    const texts = (live as { events: { kind: string; text?: string }[] }).events.filter((e) => e.kind === "wrong_math" || e.kind === "unread_math").map((e) => e.text);
    expect(texts.join(" ")).toContain("Yes!");
    expect(JSON.stringify(c.call.live!.trace().turns)).not.toContain("Now the tens");
  });

  it("takes back credit for solving alone when the reader hears that someone helped", async () => {
    const c = await liveCall({ read: async ({ child }) => ({ ...CALM, helped: /lent me a hand/.test(child) }) });
    await c.join();
    await c.maya("What's your first idea?");
    await c.child("66");
    expect(c.call.live!.session.assistance).toEqual([]);
    await c.child("My neighbour lent me a hand.");
    expect(c.call.live!.session.assistance).toContain("hint");
  });

  it.each(["Twenty -four is sixteen exactly. ", "Twenty -four is sixteen, plus eight. ", "Twenty -four is sixteen left. ", "Twenty -four gives us sixteen. ", "Twenty -four is just sixteen. ", "Twenty -four comes to sixteen. "])("does not correct a true sentence whose dash can be read two ways: %s", async (sentence) => {
    const truth = /^twenty minus four (?:is (?:just )?|gives us |comes to )sixteen(?: exactly| left)?\.$|^twenty-four is sixteen, plus eight\.$/i;
    const c = await liveCall({ review: async (input) => (truth.test(input.sentence) || /idea/.test(input.sentence) ? { verdict: "true", reason: "all true" } : { verdict: "false", reason: "It is not." }) });
    await c.join();
    await c.maya("What's your first idea? ");
    await c.maya(sentence);
    await c.clock.advance(3000);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    expect(c.said("reply").join(" ")).not.toMatch(/You just said/);
  });

  it.each([["What is twenty -four plus two? ", "18"], ["What's your first idea? ", "Twenty -four is just sixteen."]])("does not take back true praise when a dash before it can be read two ways: %s %s", async (question, line) => {
    const c = await liveCall({ review: async ({ sentence, talk }) => (/right/.test(sentence) && !talk.some((x) => /twenty minus four/i.test(x)) ? { verdict: "false", reason: "It is not." } : { verdict: "true", reason: "all true" }) });
    await c.join();
    await c.maya(question);
    await c.child(line);
    await c.maya("That's right! ");
    await c.clock.advance(3000);
    expect(c.report()).not.toContain("wrong_math");
    expect(c.report()).toContain("unread_math");
    expect(c.said("reply").join(" ")).not.toMatch(/You just said/);
  });

  const worth = (text: string) => {
    const [first, ...rest] = text.split(/ (plus|minus) /i);
    return rest.reduce((sum, x, i) => (i % 2 ? sum + (/plus/i.test(rest[i - 1]) ? 1 : -1) * numbersIn(x)[0] : sum), numbersIn(first)[0]);
  };
  const sums: MathReviewer<LiveCheck>["review"] = async ({ sentence, talk }) => {
    const all = [...talk.map((x) => x.replace(/^\w+: /, "")), sentence];
    const ask = all.findLast((x) => /^What is /i.test(x));
    const said = talk.findLast((x) => x.startsWith("Child: "))?.slice(7).replace(", it's ", " is ");
    const claims = [sentence, ...(/right/.test(sentence) && said ? [said] : [])].flatMap((x) => { const [left, right] = x.replace(/^Yes, /, "").split(" is "); return right && numbersIn(right).length && numbersIn(left).length ? [worth(left) === worth(right)] : []; });
    const answered = ask && said && !/ is /.test(said) && /right|^Yes/.test(sentence) ? [worth(ask.replace(/^What is /i, "")) === worth(said)] : [];
    return [...claims, ...answered].every(Boolean) ? { verdict: "true", reason: "all true" } : { verdict: "false", reason: "It is not." };
  };
  it.each([
    ["What is twenty -four plus eight? ", "Twenty-four.", "That's right! ", false], ["What is twenty -four plus eight? ", "24", "That's right! ", false], ["What's your first idea? ", "Twenty -four plus eight is twenty-four.", "That's right! ", false],
    ["What is twenty-four plus twenty -four? ", "40", "That's right! ", false], ["What is twenty -four plus twenty-four? ", "40", "That's right! ", false], ["What is twenty -four plus thirty -five plus twenty -six? ", "67", "That's right! ", false],
    ["What is twenty -four plus thirty -five? ", "51", "Yes, twenty -four plus thirty-five is 51. ", false], ["What is twenty - four plus two? ", "26", "That's right! ", false],
    ["What's your first idea? ", "Thirty -five plus eight, it's thirty - three.", "That's right! ", false], ["What is seven plus nine? ", "It's twenty - four.", "That's right! ", false],
    ["What is twenty -four plus eight? ", "25", "That's right! ", true], ["What is twenty -four plus thirty -five? ", "52", "Yes, twenty -four plus thirty-five is 52. ", true],
  ])("reads every unclear dash in the talk on its own: %s%s %s", async (question, line, praise, wrong) => {
    const c = await liveCall({ review: sums });
    await c.join();
    await c.maya(question);
    await c.child(line);
    await c.maya(praise);
    await c.clock.advance(4000);
    expect(c.report().includes("wrong_math")).toBe(wrong);
    if (!wrong) expect(c.report()).toContain("unread_math");
  });

  it("still corrects false praise when neither reading of a dash before it makes it true", async () => {
    const c = await liveCall({ review: async ({ sentence }) => (/right/.test(sentence) ? { verdict: "false", reason: "It is not." } : { verdict: "true", reason: "all true" }) });
    await c.join();
    await c.maya("What is twenty -four plus two? ");
    await c.child("19");
    await c.maya("That's right! ");
    await c.clock.advance(3000);
    expect(c.report()).toContain("wrong_math");
  });

  it("asks once more when one of the other readings could not be checked", async () => {
    let failed = 0;
    const c = await liveCall({ review: async (input) => {
      if (/idea/.test(input.sentence)) return { verdict: "true", reason: "all true" };
      if (/minus/.test(input.sentence) && !failed++) throw new Error("down");
      return { verdict: "false", reason: "7 plus 9 is 16." };
    } });
    await c.join();
    await c.maya("What's your first idea? ");
    await c.maya("Let's try twenty -four next, but first, seven plus nine is fifteen. ");
    await c.clock.advance(5000);
    expect(c.report()).toContain("wrong_math");
  });

  it("never clears a wrong sentence by reading a plain hyphen as minus", async () => {
    const c = await liveCall({ review: async (input) => (/minus|idea/.test(input.sentence) ? { verdict: "true", reason: "all true" } : { verdict: "false", reason: "24 is 2 tens and 4 ones." }) });
    await c.join();
    await c.maya("What's your first idea? ");
    await c.maya("Twenty-four is sixteen ones. ");
    await c.clock.advance(3000);
    expect(c.report()).toContain("wrong_math");
  });

  it("saves a whole sentence within a second of its last word, before Maya has stopped sounding", async () => {
    const c = await liveCall();
    await c.join();
    for (const word of ["Seven plus nine ", "is ", "fifteen."]) { c.run.delta(word, c.clock.timers.now() - 900); c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    for (let i = 0; i < 11; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    expect(c.row().live).toMatchObject({ text: { live: { held: [{ text: "Seven plus nine is fifteen." }] } } });
  });

  it("records a judgement the child heard when its text comes only as the voice closes", async () => {
    const c = await liveCall({ review: async () => ({ verdict: "false", reason: "27 plus 39 is 66." }), onClose: (run) => run.delta("Yes! ", from) });
    let from = 0;
    await c.join();
    await c.maya("What's your first idea?");
    await c.child("I got 56.");
    from = c.clock.timers.now() - 900;
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    await c.ended(c.run.hangUp());
    const events = c.row().trace!.live!.events.filter((e) => e.kind === "wrong_math" || e.kind === "unread_math");
    expect(events.map((e) => e.text).join(" ")).toContain("Yes!");
  });

  it("gives a check that starts late in a hang-up time to answer", async () => {
    const c = await liveCall({ review: () => new Promise((resolve) => void c.clock.timers.set(200, () => resolve({ verdict: "false", reason: "27 plus 39 is 66." }))) });
    await c.join();
    await c.maya("What's your first idea?");
    await c.child("I got 56.");
    const from = c.clock.timers.now() - 900;
    for (let i = 0; i < 3; i++) { c.run.mayaAudio(LOUD); await c.clock.advance(100); }
    const end = c.run.hangUp();
    await c.clock.advance(300);
    c.run.delta("Yes! ", from);
    await c.ended(end);
    expect(c.row().trace!.live!.events.filter((e) => e.kind === "wrong_math").map((e) => e.text).join(" ")).toContain("Yes!");
  });
});

const drawn = (c: { page: { snapshot(): { events: { kind: string }[] } } }) => c.page.snapshot().events.filter((e) => e.kind === "batch").length;

describe("a live call that starts fast and stays on the child's screen", () => {
  it("asks Maya to speak as soon as the child is there, before the row is saved or the board is connected", async () => {
    const c = await liveCall({ rowMs: 100, boardMs: () => 200, open: false });
    void c.run.agentJoined();
    await c.clock.advance(1000);
    c.run.modelReady();
    const joined = c.run.childJoined();
    await c.clock.advance(20, 5);
    expect(c.said("reply")).toHaveLength(1);
    expect(drawn(c)).toBe(0);
    expect(c.store.rows()[0].status).toBe("live");
    await c.clock.advance(2000);
    await joined;
    expect(drawn(c)).toBe(1);
    expect(c.said("reply")).toHaveLength(1);
    expect(c.run.done).toBeNull();
  });

  it("stops before Maya is heard when another worker already has the call", async () => {
    const c = await liveCall({ rowMs: 100 });
    c.run.modelReady();
    const { next } = await c.takeOver(async () => CALM);
    void c.run.childJoined();
    await c.clock.advance(150, 5);
    expect(c.call.lost).toBe(true);
    expect(c.muted()).toBe(true);
    await c.ended(c.run.done!);
    expect(c.did.some(([k]) => k === "close")).toBe(true);
    expect(c.store.rows()[0].status).toBe("live");
    await c.ended(next.finish({ detail: "test over" }));
  });

  it("ends the call when the board cannot be reached, though Maya was already asked", async () => {
    const c = await liveCall({ boardMs: () => null });
    c.run.modelReady();
    void c.run.childJoined();
    await c.clock.advance(100);
    expect(c.muted()).toBe(true);
    await c.ended(c.run.done!);
    expect(c.row().outcome?.reason).toBe("technical_issue");
  });

  it("goes on with the call and the board when the child's line drops after a drawing and comes back", async () => {
    const c = await liveCall({ boardMs: () => 20 });
    await c.join();
    await c.maya("Hi, what have you tried?");
    expect(drawn(c)).toBe(1);
    for (let i = 0; i < 2; i++) {
      await c.run.childLeft("dropped");
      await c.clock.advance(2000);
      void c.run.childJoined();
      await c.clock.advance(1000);
      expect(c.run.done).toBeNull();
    }
    expect(c.report()).toEqual(expect.arrayContaining(["left", "rejoined"]));
    expect(drawn(c)).toBe(1);
    await c.child("I got 66.");
    await c.clock.advance(1000);
    expect(c.run.done).toBeNull();
    expect(drawn(c)).toBeGreaterThan(1);
  });

  it("still draws the question when the child's line drops before the board was connected", async () => {
    const c = await liveCall({ boardMs: () => 300 });
    c.run.modelReady();
    void c.run.childJoined();
    await c.clock.advance(200);
    expect(c.said("reply")).toHaveLength(1);
    await c.run.childLeft("dropped");
    await c.clock.advance(3000);
    expect(drawn(c)).toBe(0);
    void c.run.childJoined();
    await c.clock.advance(3000);
    expect(drawn(c)).toBe(1);
    expect(c.run.done).toBeNull();
  });

  it("draws a step again after the page did not answer, and gives up a step the board never takes", async () => {
    let down = false;
    const c = await liveCall({ boardMs: () => (down ? null : 10) });
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.clock.advance(500);
    const before = drawn(c);
    down = true;
    await c.child("I got 66.");
    await c.clock.advance(500);
    expect(drawn(c)).toBe(before);
    down = false;
    await c.run.childLeft("dropped");
    await c.clock.advance(500);
    void c.run.childJoined();
    await c.clock.advance(1000);
    expect(drawn(c)).toBeGreaterThan(before);
    expect(c.run.done).toBeNull();
  });

  it("ends without waiting for a board that never answers", async () => {
    let stuck = false;
    const c = await liveCall({ boardMs: () => (stuck ? 10_000_000 : 10) });
    await c.join();
    await c.maya("Hi, what have you tried?");
    stuck = true;
    await c.child("I got 66.");
    await c.ended(c.run.hangUp());
    expect(c.row().status).toBe("ended");
    expect(c.updates.at(-1)).toMatchObject({ ended: true });
  });

  const watch = (c: Awaited<ReturnType<typeof liveCall>>) => {
    let lines: SpokenLine[] = [], reads = 0, seen = 0;
    return {
      get lines() { return lines; }, get reads() { return reads; },
      forget() { lines = []; },
      follow() {
        for (const update of c.updates.slice(seen)) {
          seen++;
          const more = readNewLines(JSON.parse(JSON.stringify(update)).more);
          const next = more && withNewLines(lines, more);
          if (next) lines = next;
          else if (!update.ended) { reads++; lines = childChatView(recordView(c.store.rows()[0])!, "Leah").transcript; }
        }
        return lines;
      },
    };
  };

  it("sends the child's screen the same lines it would read from the saved call, without a read", async () => {
    const c = await liveCall();
    const screen = watch(c);
    await c.join();
    await c.maya("Hi Leah, what have you tried so far?");
    await c.child("I got 56.");
    await c.maya("How did you add the ones?");
    await c.maya("What is seven plus nine?");
    c.run.heard("Um, sixteen. So I");
    await c.clock.advance(400);
    await c.child("carry the ten.");
    await c.maya("Yes, carry it.");
    await c.clock.advance(3000);
    const lines = screen.follow();
    expect(lines).toEqual(childChatView(recordView(c.store.rows()[0])!, "Leah").transcript);
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(lines[0].text).toContain("Leah");
    expect(screen.reads).toBe(0);
  });

  it("keeps back on the child's screen the words the saved call keeps back", async () => {
    const c = await liveCall();
    const screen = watch(c);
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.child("My secret: bluebirds.");
    await c.maya("The key: 66. How did you add?");
    await c.child("I got 56.");
    await c.clock.advance(3000);
    const lines = screen.follow();
    expect(lines).toEqual(childChatView(recordView(c.store.rows()[0])!, "Leah").transcript);
    expect(JSON.stringify(c.updates)).not.toMatch(/bluebirds|key: 66/);
    expect(screen.reads).toBe(0);
  });

  describe("the time a child used", () => {
    const talk = async () => {
      const c = await liveCall();
      await c.join();
      const from = c.clock.timers.now();
      await c.maya("Hi, what have you tried?");
      await c.child("I got 56.");
      await c.clock.advance(Math.max(0, from + 12_000 - c.clock.timers.now()));
      return { c, used: () => c.row().connectedSeconds!, spent: Math.round((c.clock.timers.now() - from) / 1000) };
    };

    it.each(["the page leaves 100 ms later", "the page is slow to leave"])("stops at a hang-up, though Maya still waits for late words: %s", async (how) => {
      const { c, used, spent } = await talk();
      const ended = c.run.hangUp(), from = c.clock.timers.now();
      if (how.startsWith("the page leaves")) { await c.clock.advance(100); void c.run.childLeft("hang_up"); }
      c.run.heard("My uncle hits me.");
      await c.ended(ended);
      expect(c.clock.timers.now() - from).toBeGreaterThan(5000);
      expect(Math.abs(used() - spent)).toBeLessThanOrEqual(1);
      expect(JSON.stringify(c.row().trace)).toContain("My uncle hits me.");
    });

    it("stops when the worker stops, and when the page closes while the call is ending", async () => {
      const a = await talk();
      await a.c.ended(a.c.run.workerShutdown());
      expect(Math.abs(a.used() - a.spent)).toBeLessThanOrEqual(1);
      const b = await talk();
      const ended = b.c.run.finish({ detail: "the voice provider failed" });
      await b.c.clock.advance(1000);
      void b.c.run.childLeft("dropped");
      await b.c.ended(ended);
      expect(Math.abs(b.used() - b.spent - 1)).toBeLessThanOrEqual(1);
    });

    it("counts a child who hangs up in the moment of joining as no time, not as the whole wait", async () => {
      const c = await liveCall({ rowMs: 400 });
      c.run.modelReady();
      void c.run.childJoined();
      await c.clock.advance(20, 5);
      await c.ended(c.run.hangUp());
      expect(c.row().connectedSeconds).toBeLessThanOrEqual(1);
    });
  });

  it("draws the step of an answer whose words came only after the child's line had dropped", async () => {
    const c = await liveCall({ boardMs: () => 20 });
    await c.join();
    await c.maya("Hi, what have you tried?");
    const before = drawn(c);
    await c.run.childLeft("dropped");
    c.run.heard("I got 66.");
    await c.clock.advance(1000);
    expect(c.call.live!.session.solved).toBe("child");
    expect(drawn(c)).toBe(before);
    void c.run.childJoined();
    await c.clock.advance(1500);
    expect(drawn(c)).toBe(before + 1);
    expect(c.run.done).toBeNull();
  });

  it("sends nothing when nothing the child sees has changed", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.child("I got 56.");
    await c.clock.advance(3000);
    const before = c.updates.length, revision = c.call.revision;
    for (let i = 0; i < 5; i++) { (c.run as unknown as { save(): void }).save(); await settle(); }
    c.run.childAudio(LOUD, 24_000);
    await c.clock.advance(2000);
    expect(c.call.revision).toBeGreaterThan(revision);
    expect(c.updates).toHaveLength(before);
  });

  it("sends every line again to a child who came back, whose page may be new", async () => {
    const c = await liveCall();
    const screen = watch(c);
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.child("I got 56.");
    await c.clock.advance(1000);
    screen.follow();
    await c.run.childLeft("dropped");
    await c.clock.advance(1000);
    screen.forget();
    await c.run.childJoined();
    await c.maya("Welcome back.");
    await c.clock.advance(1000);
    expect(screen.follow()).toEqual(childChatView(recordView(c.store.rows()[0])!, "Leah").transcript);
    expect(screen.reads).toBe(0);
  });

  it("puts saves asked for during a slow save into one, with the newest words, and is done only when they are stored", async () => {
    const c = await liveCall();
    await c.join();
    await c.maya("Hi, what have you tried?");
    await c.clock.advance(2000);
    const store = c.store as unknown as { update(id: string, revision: number, change: object): Promise<boolean> };
    const real = store.update.bind(store);
    let writes = 0;
    store.update = async (id, revision, change) => { writes++; await new Promise<void>((r) => void c.clock.timers.set(300, r)); return real(id, revision, change); };
    const texts = () => (c.store.rows()[0].live!.text as { turns: { kind: string; text?: string }[] }).turns.filter((t) => t.kind === "child").map((t) => t.text);
    const first = c.call.save!();
    await settle();
    c.call.live!.hear("I got 56.");
    let stored = false;
    const rest = [c.call.save!(), c.call.save!(), c.call.save!()];
    void Promise.all(rest).then(() => { stored = true; });
    await c.clock.advance(320, 20);
    await first;
    expect(stored).toBe(false);
    expect(texts()).toEqual([]);
    await c.clock.advance(320, 20);
    await Promise.all(rest);
    expect(writes).toBe(2);
    expect(texts()).toEqual(["I got 56."]);
  });
});
