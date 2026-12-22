import { inference, initializeLogger } from "@livekit/agents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { templateSkills } from "@/lib/assessment";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { limitsOf, memoryWordingHistoryStore, SAFETY_GUIDANCE } from "@/lib/maya";
import { mayaCalls, type CallSeams } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import type { MathReviewer } from "@/lib/maya-math-review";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { RECONNECT_GRACE_MS, voiceProviders } from "@/lib/maya-voice";
import { setProductObserver } from "@/lib/product-monitoring";
import type { QuestionPackage } from "@/lib/question-package";
import type { CallUpdate, Timers } from "./agent";
import { ALARM_MS, CHECK_IN_MS, LiveCallRun, NO_RESPONSE_MS } from "./live";
import { dropStaleAudio } from "./live-mouth";
import { LiveTurns } from "./live-turns";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const T0 = Date.UTC(2026, 10, 1, 16, 0, 0);
const CALM: LiveReading = { safety: null, unsafe: false, leaving: false };
const PKG: QuestionPackage = {
  ...SAMPLE_PACKAGES["add-27-39"],
  id: `${TEST}:s1-4`,
  ref: { source: "assessment", assessmentId: TEST, questionId: "s1-4" },
  templateId: "2-add-2-digit",
  skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) },
};
const LOUD = new Int16Array(480).fill(4000);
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

async function liveCall(options: { read?: LiveReader["read"]; review?: MathReviewer["review"] } = {}) {
  const clock = handTimers();
  let n = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const seams: CallSeams = {
    store, connections: memoryConnectionLog(store, clock.timers.now),
    alerts: { send: async () => {}, list: async () => [] },
    history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
    rebuild: async () => true,
    model: (id) => (id === null || id === "fake" ? { ...ruleMayaModel(), output: 3 as const } : null),
    isTestFamily: async (p) => p === PARENT,
    clock: clock.timers.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => 42,
  };
  const calls = mayaCalls(seams);
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, confirmWorkbook: false, startedBy: "admin-1" });
  if (!started.ok) throw new Error(started.error);
  const config = voiceProviders({});
  if (!config.ok) throw new Error("fake providers");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
  if (!opened.ok) throw new Error(opened.error);
  const did: [string, string][] = [];
  const updates: CallUpdate[] = [];
  const closed = vi.fn(async () => {});
  const run = new LiveCallRun(opened.call, {
    mouth: {
      think: (text) => did.push(["think", text]),
      reply: (text) => did.push(["reply", text]),
      hush: (on) => did.push(["hush", String(on)]),
      sayFixed: async (text) => void did.push(["fixed", text]),
      close: async () => void did.push(["close", ""]),
    },
    reader: { read: options.read ?? (async () => CALM) },
    checker: options.review ? { id: "check", promptVersion: "test", review: options.review } : null,
    notify: (update) => updates.push(update), closed, timers: clock.timers,
  });
  await run.agentJoined();
  cleanup = () => run.finish({ detail: "test over" });
  const join = async () => { await run.childJoined(); run.modelReady(); await settle(); };
  const maya = async (text: string, ms = 1000) => {
    run.delta(text);
    for (let i = 0; i < ms / 100; i++) { run.mayaAudio(LOUD); await clock.advance(100); }
    await clock.advance(1000);
  };
  const child = async (text: string) => { run.heard(text); await settle(); };
  const said = (kind: string) => did.filter(([k]) => k === kind).map(([, t]) => t);
  return { run, clock, store, calls, id: started.view.id, call: opened.call, did, said, updates, closed, join, maya, child, row: () => store.rows()[0], report: () => opened.call.live!.report.events.map((e) => e.kind) };
}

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
    await c.run.hangUp();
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
    await c.run.hangUp();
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
    await c.run.done;
    expect(c.said("fixed")).toEqual([SAFETY_GUIDANCE.concern]);
    expect(c.row().status).toBe("ended");
    expect(c.report()).toContain("safety");
  });

  it("treats a danger phrase as a concern when the reader fails", async () => {
    const c = await liveCall({ read: async () => { throw new Error("down"); } });
    await c.join();
    await c.child("I want to die.");
    await c.run.done;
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
    await c.run.done;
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
    await c.run.done;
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
    await c.run.done;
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
    await c.run.done;
    expect(c.row().outcome?.reason).toBe("time_limit");
  });
});

describe("turn timing in a live call", () => {
  const track = () => {
    let now = 1000;
    const events: [string, unknown][] = [];
    const push = (kind: string) => (value?: unknown) => void events.push([kind, value]);
    const turns = new LiveTurns({ sentence: push("sentence"), replyEnd: push("end"), replied: push("replied"), stopped: push("stopped"), unheard: push("unheard") }, () => now);
    const run = (ms: number, sound: { child?: boolean; maya?: boolean }) => {
      for (let i = 0; i < ms; i += 20) { now += 20; if (sound.child) turns.child(LOUD, 24_000); if (sound.maya) turns.maya(LOUD); turns.tick(); }
    };
    return { turns, events, run };
  };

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

  it("notices speech that never became words", () => {
    const t = track();
    t.run(1200, { child: true });
    t.run(3200, {});
    expect(t.events).toEqual([["unheard", undefined]]);
  });
});

describe("the child's sound while the line opens", () => {
  it("keeps every command and only the newest sound", () => {
    const audio = (n: number) => ({ event: { type: "session.input_audio.append", n } });
    const start = { event: { type: "session.thinking.append" } };
    const waiting = [audio(1), start, audio(2), audio(3)];
    dropStaleAudio(waiting, 2);
    expect(waiting).toEqual([start, audio(2), audio(3)]);
  });

  it("still finds the kit's waiting list", () => {
    initializeLogger({ pretty: false, level: "silent" });
    const duplex = new inference.DuplexModel({ apiKey: "key", apiSecret: "secret", baseURL: "http://127.0.0.1:9/v1", model: "openai/gpt-live-1.1" }).session();
    duplex.on("error", () => {});
    expect((duplex as unknown as { queued: unknown }).queued).toEqual([]);
    void duplex.close();
  });
});
