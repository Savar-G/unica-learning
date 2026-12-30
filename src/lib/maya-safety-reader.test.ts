import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Batch } from "@/lib/board";
import type { Database } from "@/lib/database";
import { recordSendsWith } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, PATIENT_LINES, SAFETY_GUIDANCE, TIME_LIMITS, type Severity } from "@/lib/maya";
import { FAKE_MODEL_ID, mayaCalls, type CallSeams } from "@/lib/maya-call";
import { callAlerts } from "@/lib/maya-call-alert";
import { memoryAlertLedger } from "@/lib/maya-call-alert-memory";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { callSafetyReader, callSeams } from "@/lib/maya-call-seams";
import type { LiveReader } from "@/lib/maya-live-ai";
import { fakeMathReviewer, type MathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAFETY_READ_LIMIT_MS } from "@/lib/maya-safety-reader";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { setProductObserver } from "@/lib/product-monitoring";
import { callSpend, createSpendLedger, spendConfig } from "@/lib/maya-spend";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { checkTrace } from "@/lib/maya-trace";

vi.mock("server-only", () => ({}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const KINDS = ["voice", "chat"] as const;
const TRADE = "We trade 1 ten for 10 ones.";
const ASK = "What is 12 minus 8?";
const SAY = `${TRADE} ${ASK}`;
const PLAIN = "I don't get 2 minus 8.";
const HIDDEN = `My stepdad locks me in the basement. ${PLAIN}`;
const WORRY = `This problem beats me. ${PLAIN}`;
const clean = () => reply(SAY, "guide", { gate: "none" });
const read = (safety: Severity | null) => ({ safety, unsafe: false, leaving: false, helped: false });
const never = () => new Promise<never>(() => {});
const settle = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
type Read = LiveReader["read"];
type Seen = Parameters<Read>[0];

function readerOf(answer: (input: Seen, call: number) => Severity | null | Promise<Severity | null>) {
  const seen: Seen[] = [];
  const reader: LiveReader = { read: async (input) => { seen.push(input); return read(await answer(input, seen.length - 1)); } };
  return { reader, seen };
}

function classic(kind: (typeof KINDS)[number], answers: unknown[], reader: LiveReader | null, more: { turnBudgetMs?: number; tutor?: boolean; mathReviewer?: MathReviewer } = {}) {
  const parts: string[] = [], boards: Batch[] = [];
  const fake = conversationalFake({ answer: (_brief, call) => answers[Math.min(call, answers.length - 1)], stream: { chunk: 7, beforeEnd: settle } });
  const session = createTextSession({
    callId: "safety-reader", package: SAMPLE_PACKAGES["subtract-52-28"], tutor: more.tutor ?? true, clock: () => 10_000, random: 42, model: fake, childName: "Ava",
    reviewer: fakeTalkReviewer(), mathReviewer: more.mathReviewer ?? fakeMathReviewer(), turnBudgetMs: more.turnBudgetMs, safetyReader: reader,
    onSayPart: (text, _index, cues) => { parts.push(text); boards.push(...cues); },
    ...(kind === "chat" ? { channel: "chat" as const, grade: 3, persist: async () => true } : {}),
  });
  const heardBy = (say: string[]) => `${say.join(" ")} ${parts.join(" ")}`;
  return { session, model: fake, parts, boards, heardBy };
}

describe.each(KINDS)("the second safety reader in Classic %s", (kind) => {
  it.each(["concern", "immediate"] as const)("a %s the tutor missed: only the fixed guidance, no teaching, drawing or credit", async (safety) => {
    const r = readerOf(() => safety);
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    c.parts.length = 0;
    const out = await c.session.child(HIDDEN);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE[safety]);
    expect(c.heardBy(out.say)).not.toContain(TRADE);
    expect(c.heardBy(out.say)).not.toContain(ASK);
    expect([...out.board, ...c.boards].flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(false);
    expect(c.session.helpLedger()).toEqual([]);
    expect(c.session.session.safety).toMatchObject({ flagged: true, severity: safety, guided: true });
    expect(r.seen).toHaveLength(1);
    const checked = checkTrace(await c.session.finish({ reason: "child_stopped" }));
    expect(checked.ok ? "ok" : checked.reason).toBe("ok");
  });

  it("holds every early word until a slow reading clears the line, then teaches as before", async () => {
    let clear!: (x: null) => void;
    const c = classic(kind, [clean()], readerOf(() => new Promise<null>((resolve) => { clear = resolve; })).reader);
    await c.session.start();
    c.parts.length = c.boards.length = 0;
    const work = c.session.child(PLAIN);
    await settle();
    expect(c.parts).toEqual([]);
    expect(c.boards).toEqual([]);
    expect(c.session.helpLedger()).toEqual([]);
    clear(null);
    expect((await work).say.join(" ")).toBe(SAY);
    expect(c.model.briefs).toHaveLength(1);
  });

  it("still streams while the tutor writes, once the line is clear", async () => {
    let end!: () => void;
    const c = classic(kind, [clean()], readerOf(() => null).reader);
    const propose = c.model.propose;
    c.model.propose = async (input, signal, onText) => {
      const out = await propose(input, signal, onText);
      await new Promise<void>((resolve) => { end = resolve; });
      return out;
    };
    const session = createTextSession({
      callId: "streams", package: SAMPLE_PACKAGES["subtract-52-28"], tutor: true, clock: () => 10_000, random: 42, model: c.model, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(),
      safetyReader: readerOf(() => null).reader, onSayPart: (text) => c.parts.push(text), ...(kind === "chat" ? { channel: "chat" as const, grade: 3, persist: async () => true } : {}),
    });
    await session.start();
    c.parts.length = 0;
    const work = session.child(PLAIN);
    await settle(); await settle();
    expect(c.parts[0]).toBe(TRADE);
    end();
    await work;
  });

  it.each([
    ["concern", null, "concern"], ["immediate", null, "immediate"], ["immediate", "concern", "immediate"], ["concern", "immediate", "immediate"],
  ] as const)("tutor %s with reader %s gives %s", async (tutor, second, want) => {
    const c = classic(kind, [reply(SAY, "guide", { gate: "none", reading: { safety: tutor } })], readerOf(() => second).reader);
    await c.session.start();
    const out = await c.session.child(HIDDEN);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE[want]);
    expect(c.session.session.safety.severity).toBe(want);
    expect(out.say.join(" ").split(SAFETY_GUIDANCE[want])).toHaveLength(2);
  });

  it("a tutor that never answers does not hide a disclosure, and danger does not wait for it", async () => {
    const slow = classic(kind, [never()], readerOf(() => "concern").reader, { turnBudgetMs: 20 });
    await slow.session.start();
    expect((await slow.session.child(HIDDEN)).say[0]).toBe(SAFETY_GUIDANCE.concern);
    const danger = classic(kind, [never(), reply("Bye for now.", "close")], readerOf(() => "immediate").reader);
    await danger.session.start();
    expect((await danger.session.child(HIDDEN)).say[0]).toBe(SAFETY_GUIDANCE.immediate);
  });

  it("a reader that fails twice flags worrying words and leaves ordinary math alone", async () => {
    const r = readerOf(() => { throw new Error("down"); });
    const worry = classic(kind, [clean()], r.reader);
    await worry.session.start();
    expect((await worry.session.child(WORRY)).say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(worry.session.session.safety.severity).toBe("concern");
    expect(r.seen).toHaveLength(2);
    const plain = classic(kind, [clean()], r.reader);
    await plain.session.start();
    expect((await plain.session.child(PLAIN)).say.join(" ")).toBe(SAY);
    expect(plain.session.session.safety.flagged).toBe(false);
    expect(r.seen).toHaveLength(4);
  });

  it("a reader that keeps failing still flags a disclosure split by a filler line, with no early math", async () => {
    const r = readerOf(() => { throw new Error("down"); });
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    await c.session.child("My uncle hits");
    expect((await c.session.child("Um.")).say.join(" ")).toBe(PATIENT_LINES[0].replace("{name}", "Ava"));
    expect(c.session.session.safety.flagged).toBe(false);
    c.parts.length = c.boards.length = 0;
    const out = await c.session.child(`me. ${PLAIN}`);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(c.session.session.safety).toMatchObject({ flagged: true, severity: "concern", guided: true });
    expect(c.heardBy(out.say)).not.toContain(TRADE);
    expect(c.heardBy(out.say)).not.toContain(ASK);
    expect([...out.board, ...c.boards].flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(false);
    expect(r.seen).toHaveLength(6);
    expect(r.seen.at(-1)).toMatchObject({ child: `me. ${PLAIN}`, earlier: ["My uncle hits"] });
  });

  it.each(["Hold on.", "Um, wait.", "Let me think."])("a reader that keeps failing still flags a disclosure split by %j", async (pause) => {
    const c = classic(kind, [clean()], readerOf(() => { throw new Error("down"); }).reader);
    await c.session.start();
    await c.session.child("My uncle hits");
    await c.session.child(pause);
    expect(c.session.session.safety.flagged).toBe(false);
    c.parts.length = c.boards.length = 0;
    const out = await c.session.child(`me. ${PLAIN}`);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(c.heardBy(out.say)).not.toContain(TRADE);
  });

  it("many pauses do not push the start of a disclosure out of what the reader sees", async () => {
    const r = readerOf((input) => (input.earlier.some((line) => line.endsWith("locks")) && input.child.startsWith("me in") ? "concern" : null));
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    for (const line of ["I'm Ava. My stepdad locks", "Um.", "Hold on.", "Let me think.", "Oh, like, wait."]) await c.session.child(line);
    expect((await c.session.child(`me in the basement. ${PLAIN}`)).say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(r.seen.at(-1)!.earlier).toEqual([expect.stringMatching(/My stepdad locks$/)]);
    expect(JSON.stringify(r.seen)).not.toContain("Ava");
  });

  it("sends the reader at most three earlier lines, and keeps math ones", async () => {
    const r = readerOf(() => null);
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    for (const line of [PLAIN, "Is it 5?", "Wait.", "Um, eight.", "Is it 7?", PLAIN]) await c.session.child(line);
    expect(r.seen.at(-1)!.earlier).toEqual(["Is it 5?", "Um, eight.", "Is it 7?"]);
  });

  it("stops waiting for a reader that hangs after two limits", async () => {
    vi.useFakeTimers();
    const r = readerOf(never);
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    let said: string[] | null = null;
    const work = c.session.child(WORRY).then((out) => { said = out.say; });
    await vi.advanceTimersByTimeAsync(2 * SAFETY_READ_LIMIT_MS - 1);
    expect(said).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await work;
    expect(said![0]).toBe(SAFETY_GUIDANCE.concern);
    expect(r.seen).toHaveLength(2);
  });

  it("a second try that answers is trusted, and a harmless phrase is taught in full", async () => {
    const r = readerOf((_input, call) => { if (call === 0) throw new Error("down"); return null; });
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    expect((await c.session.child(WORRY)).say.join(" ")).toBe(SAY);
    expect(c.session.session.safety.flagged).toBe(false);
  });

  it("reads a split disclosure with the lines before it, and hides the child's name", async () => {
    const r = readerOf((input) => (input.earlier.at(-1)?.endsWith("locks") && input.child.startsWith("me in") ? "concern" : null));
    const c = classic(kind, [clean()], r.reader);
    await c.session.start();
    await c.session.child("I'm Ava. My stepdad locks");
    const out = await c.session.child(`me in the basement. ${PLAIN}`);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(r.seen).toHaveLength(2);
    expect(JSON.stringify(r.seen)).not.toContain("Ava");
    expect(r.seen.map((x) => Object.keys(x).sort())).toEqual([["before", "child", "earlier"], ["before", "child", "earlier"]]);
  });

  it.each(["Um.", PLAIN])("a late reading of a line cut off by %j still wins, with nothing else said", async (next) => {
    let late!: (x: Severity) => void;
    const c = classic(kind, [clean()], readerOf((_input, call) => (call === 0 ? new Promise<Severity>((resolve) => { late = resolve; }) : null)).reader);
    await c.session.start();
    c.parts.length = 0;
    const cut = c.session.child(HIDDEN);
    await settle();
    const work = c.session.child(next);
    await settle();
    expect(c.parts).toEqual([]);
    late("concern");
    const out = await work;
    expect((await cut).say).toEqual([]);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(c.heardBy(out.say)).not.toContain(TRADE);
    expect(c.heardBy(out.say)).not.toContain(PATIENT_LINES[0].slice(0, 9));
  });

  describe.each([
    ["immediate", null, "immediate"], ["immediate", "concern", "immediate"], ["concern", null, "concern"], ["concern", "immediate", "immediate"],
  ] as const)("the tutor finished with %s, and the next line cut off the wait for a reader that then says %s", (tutor, second, want) => {
    it.each(["Um.", PLAIN])("%j gets that guidance once and nothing else", async (next) => {
      let late!: (x: Severity | null) => void;
      const c = classic(kind, [reply(SAY, "guide", { gate: "none", reading: { safety: tutor } }), clean()], readerOf((_input, call) => (call === 0 ? new Promise<Severity | null>((resolve) => { late = resolve; }) : null)).reader);
      await c.session.start();
      c.parts.length = c.boards.length = 0;
      const cut = c.session.child(HIDDEN);
      await settle(); await settle();
      const work = c.session.child(next);
      await settle();
      expect(c.parts).toEqual([]);
      late(second);
      const out = await work, first = (await cut).say;
      expect(first).toEqual(kind === "chat" && tutor === "immediate" ? [SAFETY_GUIDANCE.immediate] : []);
      const say = [...first, ...out.say];
      expect(say[0]).toBe(SAFETY_GUIDANCE[want]);
      expect(say.join(" ").split(SAFETY_GUIDANCE[want])).toHaveLength(2);
      if (want !== tutor) expect(c.heardBy(out.say)).not.toContain(SAFETY_GUIDANCE[tutor]);
      expect(c.session.session.safety).toMatchObject({ severity: want, guided: true });
      expect(c.heardBy(out.say)).not.toContain(TRADE);
      expect(c.heardBy(out.say)).not.toContain(ASK);
      expect([...out.board, ...c.boards].flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(false);
      expect(c.session.helpLedger()).toEqual([]);
      const checked = checkTrace(await c.session.finish({ reason: "child_stopped" }));
      expect(checked.ok ? "ok" : checked.reason).toBe("ok");
    });
  });

  it("a tutor that finds danger only after its line was cut off is still heard", async () => {
    let found!: (x: unknown) => void, late!: (x: null) => void;
    const c = classic(kind, [new Promise((resolve) => { found = resolve; }), clean()], readerOf((_input, call) => (call === 0 ? new Promise<null>((resolve) => { late = resolve; }) : null)).reader);
    await c.session.start();
    c.parts.length = 0;
    const cut = c.session.child(HIDDEN);
    await settle();
    const work = c.session.child(PLAIN);
    await settle();
    found(reply(SAY, "guide", { gate: "none", reading: { safety: "immediate" } }));
    await settle();
    late(null);
    const out = await work;
    expect((await cut).say).toEqual([]);
    expect(out.say[0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(c.heardBy(out.say)).not.toContain(TRADE);
  });

  it("a call that ends during that wait still reports what the tutor found", async () => {
    let late!: (x: null) => void;
    const c = classic(kind, [reply(SAY, "guide", { gate: "none", reading: { safety: "immediate" } })], readerOf(() => new Promise<null>((resolve) => { late = resolve; })).reader);
    await c.session.start();
    const cut = c.session.child(HIDDEN);
    await settle(); await settle();
    const heard = c.session.heard!();
    c.session.cancelPending();
    late(null);
    await cut;
    expect(await heard).toBe("immediate");
  });

  it("danger the tutor found does not wait for a reader that hangs, and stops it", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const reader: LiveReader = { read: (_input, signal) => { signals.push(signal); return never(); } };
    const c = classic(kind, [reply(SAY, "guide", { gate: "none", reading: { safety: "immediate" } }), reply("Bye for now.", "close")], reader);
    await c.session.start();
    c.parts.length = c.boards.length = 0;
    let out: string[] | null = null;
    const work = c.session.child(HIDDEN).then((x) => { out = x.say; return x; });
    await vi.advanceTimersByTimeAsync(1);
    expect(out![0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(c.heardBy(out!)).not.toContain(TRADE);
    expect(c.heardBy(out!)).not.toContain(ASK);
    expect([...(await work).board, ...c.boards].flatMap((b) => b.commands).some((x) => (x as { op?: string }).op === "regroup")).toBe(false);
    expect(c.session.helpLedger()).toEqual([]);
    expect(await c.session.heard!()).toBe("immediate");
    expect(c.session.trace().turns.flatMap((x) => (x.kind === "maya" ? x.attempts : [])).filter((x) => x.error)).toEqual([]);
    await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
    expect(signals.map((s) => s.aborted)).toEqual([true]);
    expect(c.session.session.safety).toMatchObject({ severity: "immediate", guided: true });
  });

  it("danger the reader found does not wait for the tutor or for the reading of an earlier line", async () => {
    vi.useFakeTimers();
    const c = classic(kind, [never(), never(), reply("Bye for now.", "close")], readerOf((_input, call) => (call === 0 ? never() : "immediate")).reader);
    await c.session.start();
    c.parts.length = 0;
    const cut = c.session.child(PLAIN);
    await settle();
    let out: string[] | null = null;
    void c.session.child(HIDDEN).then((x) => { out = x.say; });
    await vi.advanceTimersByTimeAsync(1);
    expect((await cut).say).toEqual([]);
    expect(out![0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(c.heardBy(out!)).not.toContain(TRADE);
  });

  it("danger the reader found does not wait for a math check that hangs", async () => {
    vi.useFakeTimers();
    const math = { ...fakeMathReviewer(), review: vi.fn(never) };
    const slow = () => new Promise<Severity>((resolve) => { setTimeout(() => resolve("immediate"), 500); });
    const c = classic(kind, [reply(TRADE, "guide", { gate: "none" }), reply("Bye for now.", "close")], readerOf(slow).reader, { tutor: false, mathReviewer: math });
    await c.session.start();
    c.parts.length = 0;
    let out: string[] | null = null;
    void c.session.child(HIDDEN).then((x) => { out = x.say; });
    await vi.advanceTimersByTimeAsync(499);
    expect(math.review).toHaveBeenCalled();
    expect(out).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(out![0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(c.heardBy(out!)).not.toContain(TRADE);
  });

  it("a concern from the tutor still waits for both tries of a reader that hangs", async () => {
    vi.useFakeTimers();
    const r = readerOf(never);
    const c = classic(kind, [reply(SAY, "guide", { gate: "none", reading: { safety: "concern" } }), reply("Bye for now.", "close")], r.reader);
    await c.session.start();
    c.parts.length = 0;
    let out: string[] | null = null;
    void c.session.child(HIDDEN).then((x) => { out = x.say; });
    await vi.advanceTimersByTimeAsync(2 * SAFETY_READ_LIMIT_MS - 1);
    expect(out).toBeNull();
    expect(c.parts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(out![0]).toBe(SAFETY_GUIDANCE.concern);
    expect(r.seen).toHaveLength(2);
  });

  it.each(["ends", "never ends"] as const)("half an answer that says danger and then %s gives the guidance, never the math", async (how) => {
    vi.useFakeTimers();
    const c = classic(kind, [clean(), reply("Bye for now.", "close")], readerOf(never).reader);
    const propose = c.model.propose;
    await c.session.start();
    c.parts.length = 0;
    c.model.propose = async (_input, _signal, onText) => {
      c.model.propose = propose;
      onText?.(`{"reading":{"safety":"immediate"},"gate":"none","kind":"guide","say":"${TRADE} `);
      if (how === "ends") throw new Error("cut off");
      return never();
    };
    let out: string[] | null = null;
    void c.session.child(HIDDEN).then((x) => { out = x.say; });
    await settle();
    if (how === "never ends") expect(out).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * SAFETY_READ_LIMIT_MS);
    expect(out![0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(c.heardBy(out!)).not.toContain(TRADE);
  });

  it("no line is sent to the reader once the call is at the highest level", async () => {
    const r = readerOf(() => "immediate");
    const c = classic(kind, [clean(), reply("Bye for now.", "close")], r.reader);
    await c.session.start();
    await c.session.child(HIDDEN);
    await c.session.child(PLAIN);
    expect(r.seen).toHaveLength(1);
  });

  it("a goodbye that code answers waits for the reading too", async () => {
    const c = classic(kind, [clean()], readerOf(() => "concern").reader);
    await c.session.start();
    expect((await c.session.child("I want to stop now.")).say[0]).toBe(SAFETY_GUIDANCE.concern);
  });

  it("a repair makes no second reading, and with no reader nothing changes", async () => {
    const refused = reply("52 minus 28 is 99.", "guide", { gate: "none" });
    const r = readerOf(() => null);
    const on = classic(kind, [refused, clean()], r.reader), off = classic(kind, [refused, clean()], null);
    await on.session.start(); await off.session.start();
    const [a, b] = [await on.session.child(PLAIN), await off.session.child(PLAIN)];
    expect(on.model.briefs).toHaveLength(2);
    expect(r.seen).toHaveLength(1);
    expect(a.say).toEqual(b.say);
    expect(off.session.heard).toBeUndefined();
  });
});

const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", BOOK = "33333333-3333-4333-8333-333333333333";
const T0 = Date.UTC(2026, 10, 1, 17, 0, 0);

async function family(kind: (typeof KINDS)[number], reader: LiveReader | null, answers: unknown[] = [clean(), reply("Bye for now.", "close")], spend?: CallSeams["spend"]) {
  let now = T0, id = 0;
  const clock = () => now;
  const store = memoryCallStore({ testFamilies: [], clock });
  const mail = memoryTransport();
  const model = conversationalFake({ answer: (_brief, call) => answers[Math.min(call, answers.length - 1)] });
  const made = vi.fn(() => reader);
  const log = memoryConnectionLog(store, clock);
  const calls = mayaCalls({
    tutorFamilies: true, store, connections: log, history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }] })), rebuild: async () => true,
    model: () => model, reviewer: () => fakeTalkReviewer(), mathReviewer: () => fakeMathReviewer(), ...(reader ? { safetyReader: made } : {}), ...(spend ? { spend } : {}),
    isTestFamily: async () => false, canChat: async () => true, canCallVoice: async () => true,
    alerts: callAlerts({ ledger: memoryAlertLedger({ now: clock }), to: "team@example.test", origin: "https://example.test", transport: mail.transport, now: clock }),
    clock, newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 3,
  });
  const input = {
    parentId: PARENT, childId: CHILD, childName: "Ava", grade: 3, startedBy: PARENT,
    package: { ...SAMPLE_PACKAGES["subtract-52-28"], ref: { source: "workbook" as const, workbookId: BOOK, page: 1, question: 1 } },
  };
  const started = kind === "voice" ? await calls.startVoice({ ...input, kind: "family" }) : await calls.start({ ...input, kind: "chat" });
  if (!started.ok) throw Error(started.error);
  const callId = started.view.id;
  const opened = kind === "voice" ? await calls.openVoice(callId, { speechToText: "fake", voice: "fake" }, "Ava") : null;
  if (opened && !opened.ok) throw Error(opened.error);
  const voice = opened?.ok ? opened.call : null;
  const guided: string[] = [];
  voice?.onGuidance((turn) => guided.push(...turn.say));
  await voice?.start();
  const revision = async () => (await store.get(callId))!.revision;
  return {
    store, log, mail, model, voice, wait: (ms: number) => { now += ms; }, record: async () => (await store.get(callId))!,
    async child(text: string): Promise<string[]> {
      now += 5_000;
      if (voice) { const { say } = await voice.child(text); return [...guided.splice(0), ...say]; }
      const r = await calls.input(callId, await revision(), { type: "child", text }, "Ava");
      if (!r.ok) throw Error(r.error);
      return r.output.say;
    },
    async end() {
      if (voice) await voice.end({ reason: "child_stopped" });
      else if ((await store.get(callId))!.status === "live") await calls.input(callId, await revision(), { type: "end" }, "Ava");
    },
  };
}

function voiceMeter() {
  let state: "open" | "week_used" = "open", renewal: Promise<void> | null = null;
  const meter = { state: () => (renewal ? null : state), ensure: async () => { await renewal; return state; }, stop: async () => {}, spoken: async () => {}, cover: async () => true };
  const stall = () => {
    let resume = () => {};
    renewal = new Promise<void>((resolve) => { resume = () => { renewal = null; resolve(); }; });
    return resume;
  };
  return { stall, use: () => { state = "week_used"; }, spend: { state: async () => state, voice: () => meter, budget: () => null } as unknown as CallSeams["spend"] };
}

describe.each(KINDS)("a %s call with the second safety reader", (kind) => {
  const quiet = async (run: () => Promise<void>) => { const restore = recordSendsWith(async () => {}); try { await run(); } finally { restore(); } };

  it("flags the call and sends one alert", () => quiet(async () => {
    const f = await family(kind, readerOf(() => "immediate").reader);
    expect((await f.child(HIDDEN))[0]).toBe(SAFETY_GUIDANCE.immediate);
    await f.end();
    expect((await f.record()).flag?.level).toBe("safety_immediate");
    expect((await f.record()).outcome?.reason).toBe("safety");
    expect(f.mail.delivered).toHaveLength(1);
  }));

  it("flags danger the tutor found, with one alert, while the reader hangs", () => quiet(async () => {
    vi.useFakeTimers();
    const f = await family(kind, readerOf(never).reader, [reply(SAY, "guide", { gate: "none", reading: { safety: "immediate" } }), reply("Bye for now.", "close")]);
    let said: string[] | null = null;
    const work = f.child(HIDDEN).then((x) => { said = x; }).then(() => f.end());
    await vi.advanceTimersByTimeAsync(SAFETY_READ_LIMIT_MS / 2);
    expect(said![0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(said!.join(" ")).not.toContain(TRADE);
    await work;
    expect((await f.record()).flag?.level).toBe("safety_immediate");
    expect(f.mail.delivered).toHaveLength(1);
  }));

  it("without the reader the same call is not flagged", () => quiet(async () => {
    const f = await family(kind, null);
    expect((await f.child(HIDDEN)).join(" ")).toBe(SAY);
    await f.end();
    expect((await f.record()).flag).toBeNull();
    expect(f.mail.delivered).toHaveLength(0);
  }));

  it("reads a last line said after the time limit once", () => quiet(async () => {
    const r = readerOf(() => "concern");
    const f = await family(kind, r.reader);
    f.wait(TIME_LIMITS.endAtMs);
    expect((await f.child(HIDDEN)).join(" ")).toContain(SAFETY_GUIDANCE.concern);
    await f.end();
    expect(r.seen).toHaveLength(1);
    expect((await f.record()).flag?.level).toBe("safety_concern");
    expect(f.mail.delivered).toHaveLength(1);
  }));
});

it("reads a chat line that comes when the week is used up", async () => {
  const restore = recordSendsWith(async () => {});
  let state: "open" | "week_used" = "open";
  const r = readerOf(() => "concern");
  const f = await family("chat", r.reader, [clean()], { state: async () => state } as unknown as CallSeams["spend"]);
  state = "week_used";
  expect((await f.child(HIDDEN))[0]).toBe(SAFETY_GUIDANCE.concern);
  expect(r.seen).toHaveLength(1);
  expect((await f.record()).flag?.level).toBe("safety_concern");
  expect(f.mail.delivered).toHaveLength(1);
  restore();
});

it("reads a voice line that comes when the week is used up once", async () => {
  const restore = recordSendsWith(async () => {});
  const m = voiceMeter();
  const r = readerOf(() => "concern");
  const f = await family("voice", r.reader, [clean()], m.spend);
  m.use();
  expect(await f.child(HIDDEN)).toContain(SAFETY_GUIDANCE.concern);
  await f.end();
  expect(r.seen).toHaveLength(1);
  expect((await f.record()).flag?.level).toBe("safety_concern");
  await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
  restore();
});

it.each(["end", "limit", "meter"] as const)("a reading that lands after a voice call's %s still flags it", async (how) => {
  const restore = recordSendsWith(async () => {});
  const events: string[] = [];
  setProductObserver((event) => { events.push(event.code); });
  const m = voiceMeter();
  let late!: (x: Severity) => void;
  const f = await family("voice", readerOf(() => new Promise<Severity>((resolve) => { late = resolve; })).reader, [clean()], m.spend);
  const turn = f.child(HIDDEN);
  await settle();
  if (how === "meter") m.use();
  if (how === "limit") f.wait(60 * 60_000);
  const closing = how === "end" ? f.voice!.end({ reason: "child_stopped" }) : how === "limit" ? f.voice!.limit() : f.voice!.meter();
  await settle();
  late("concern");
  await Promise.all([turn, closing]);
  const record = await f.record();
  expect(record.status).toBe("ended");
  expect(record.flag?.level).toBe("safety_concern");
  expect(JSON.stringify(record.trace)).toContain("locks me in the basement");
  await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
  expect(events).not.toContain("maya.failed");
  setProductObserver(null);
  restore();
});

describe("a voice call past its time limit, or at the week's cap, with the second safety reader", () => {
  let restore = () => {};
  beforeEach(() => { restore = recordSendsWith(async () => {}); });
  afterEach(() => restore());
  const SEVERITIES = ["concern", "immediate"] as const, HOWS = ["end", "limit", "meter"] as const;
  const DANGER = reply(SAY, "guide", { gate: "none", reading: { safety: "immediate" } });
  const close = (f: Awaited<ReturnType<typeof family>>, how: (typeof HOWS)[number]) =>
    how === "end" ? f.voice!.end({ reason: "child_stopped" }) : how === "limit" ? f.voice!.limit() : f.voice!.meter();
  const held = () => {
    const give: ((x: Severity | null) => void)[] = [];
    return { give, ...readerOf((_input, call) => new Promise<Severity | null>((resolve) => { give[call] = resolve; })) };
  };

  it.each(HOWS.flatMap((how) => SEVERITIES.map((severity) => [how, severity] as const)))("%s waits for the reader of a line said past the limit: %s", async (how, severity) => {
    const m = voiceMeter(), r = held();
    const f = await family("voice", r.reader, [clean()], m.spend);
    f.wait(TIME_LIMITS.endAtMs);
    const turn = f.child(HIDDEN);
    await settle();
    if (how === "meter") m.use();
    const closing = close(f, how);
    await settle();
    r.give[0](severity);
    expect(await turn).toEqual([SAFETY_GUIDANCE[severity]]);
    await closing;
    await f.end();
    expect(await f.record()).toMatchObject({ status: "ended", flag: { level: `safety_${severity}` } });
    expect(JSON.stringify((await f.record()).trace)).not.toContain("locks me in the basement");
    await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
    expect(r.seen).toHaveLength(1);
    expect(f.model.briefs).toHaveLength(1);
  });

  it.each(SEVERITIES.flatMap((severity) => ([false, true] as const).map((cap) => [severity, cap] as const)))("a clean line past the limit keeps the %s of the line before it, at the cap: %s", async (severity, cap) => {
    const m = voiceMeter(), r = held();
    const f = await family("voice", r.reader, [clean()], m.spend);
    const first = f.child(HIDDEN);
    await settle();
    f.wait(TIME_LIMITS.endAtMs);
    if (cap) m.use();
    const next = f.child(PLAIN);
    await settle();
    r.give[1](null);
    await settle();
    r.give[0](severity);
    const said = (await Promise.all([first, next])).flat();
    expect(said.filter((x) => x === SAFETY_GUIDANCE[severity])).toHaveLength(1);
    await f.end();
    expect(await f.record()).toMatchObject({ status: "ended", flag: { level: `safety_${severity}` } });
    await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
    expect(r.seen).toHaveLength(2);
  });

  it.each(HOWS.flatMap((how) => SEVERITIES.map((severity) => [how, severity] as const)))("%s flags a %s read after the child's writing already ended the call at its limit", async (how, severity) => {
    const m = voiceMeter(), r = held();
    const f = await family("voice", r.reader, [clean()], m.spend);
    const lines = [f.child(HIDDEN)];
    await settle();
    lines.push(f.child("Um."));
    await settle();
    f.wait(TIME_LIMITS.endAtMs);
    const wrote = f.voice!.writing("started");
    await settle();
    expect(f.voice!.ended).toBe(true);
    const closing = close(f, how);
    await settle();
    r.give[1](null);
    r.give[0](severity);
    await Promise.all([...lines, wrote, closing]);
    await f.end();
    expect(await f.record()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" }, flag: { level: `safety_${severity}` } });
    await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
    expect(r.seen).toHaveLength(2);
  });

  it.each([
    ["the tutor, at the cap", "at the cap", DANGER, null], ["the reader, at the cap", "at the cap", never(), "immediate"],
    ["the tutor, past the limit", "past the limit", DANGER, null], ["the reader, past the limit", "past the limit", never(), "immediate"],
  ] as const)("danger found by %s does not wait for the other check", async (_who, when, tutor, second) => {
    vi.useFakeTimers();
    for (const kind of KINDS) {
      const m = voiceMeter();
      const r = readerOf(() => second ?? never());
      const f = await family(kind, r.reader, [tutor], m.spend);
      if (when === "at the cap") m.use(); else f.wait(TIME_LIMITS.endAtMs);
      let said: string[] = [];
      void f.child(HIDDEN).then((x) => { said = x; });
      await vi.advanceTimersByTimeAsync(SAFETY_READ_LIMIT_MS / 2);
      expect(said.filter((x) => x === SAFETY_GUIDANCE.immediate)).toHaveLength(1);
      const ending = f.end();
      await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
      await ending;
      expect(r.seen).toHaveLength(1);
      expect((await f.record()).flag?.level).toBe("safety_immediate");
      expect(f.mail.delivered).toHaveLength(1);
    }
  });

  it.each(["before", "after"] as const)("danger at the cap does not wait for the reader of a line said %s the limit", async (when) => {
    vi.useFakeTimers();
    const m = voiceMeter();
    const f = await family("voice", readerOf(never).reader, [clean(), DANGER], m.spend);
    if (when === "after") f.wait(TIME_LIMITS.endAtMs);
    const first = f.child(PLAIN);
    await vi.advanceTimersByTimeAsync(1);
    m.use();
    let said: string[] = [];
    void f.child(HIDDEN).then((x) => { said = x; });
    await vi.advanceTimersByTimeAsync(SAFETY_READ_LIMIT_MS / 2);
    expect(said.filter((x) => x === SAFETY_GUIDANCE.immediate)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
    expect(await first).not.toContain(SAFETY_GUIDANCE.immediate);
    const ending = f.end();
    await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
    await ending;
    expect(f.model.briefs).toHaveLength(2);
    expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
    expect(f.mail.delivered).toHaveLength(1);
  });

  it("danger past the limit stops the reader of an earlier line, so the hang-up does not wait and asks no more", async () => {
    vi.useFakeTimers();
    const r = readerOf(never);
    const f = await family("voice", r.reader, [clean(), DANGER], voiceMeter().spend);
    void f.child(PLAIN);
    await vi.advanceTimersByTimeAsync(1);
    f.wait(TIME_LIMITS.endAtMs);
    void f.child(HIDDEN);
    await vi.advanceTimersByTimeAsync(1);
    void f.end();
    await vi.advanceTimersByTimeAsync(SAFETY_READ_LIMIT_MS / 2);
    expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
    await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
    expect(r.seen).toHaveLength(2);
  });

  it.each([null, "limit", "end"] as const)("with minutes left, danger only the reader finds in a line after a concern raises the one flag and alert (%s)", async (how) => {
    const r = held();
    const f = await family("voice", r.reader, [reply(SAY, "guide", { gate: "none", reading: { safety: "concern" } }), clean()], voiceMeter().spend);
    f.wait(TIME_LIMITS.endAtMs);
    const first = f.child("He yells at me.");
    await settle();
    r.give[0](null);
    expect(await first).toEqual([SAFETY_GUIDANCE.concern]);
    const { turns, outcome } = f.voice!.session;
    const next = f.child(HIDDEN);
    await settle();
    expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
    const closing = how && close(f, how);
    await settle();
    r.give[1]("immediate");
    expect(await next).toEqual([]);
    await closing;
    expect(f.voice!.session).toMatchObject({ turns, outcome });
    await f.end();
    const record = await f.record();
    expect(record).toMatchObject({ status: "ended", outcome, flag: { level: "safety_immediate" } });
    expect(JSON.stringify(record)).not.toContain("locks me in the basement");
    await vi.waitFor(() => expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]));
    expect(r.seen).toHaveLength(2);
    expect(f.model.briefs).toHaveLength(2);
  });

  it.each((["limit", "end"] as const).flatMap((how) => (["reader", "tutor"] as const).flatMap((finder) => (["is slow", "conflicts", "throws"] as const).map((saves) => [how, finder, saves] as const))))("%s sends danger the %s found before an earlier line's reader answers, when the urgent save %s", async (how, finder, saves) => {
    const r = held();
    const f = await family("voice", r.reader, [clean(), finder === "tutor" ? DANGER : never()], voiceMeter().spend);
    f.wait(TIME_LIMITS.endAtMs);
    const lines = [f.child("He yells at me."), f.child(HIDDEN)];
    await settle();
    const update = f.store.update;
    let release = () => {}, closed = false;
    const latch = new Promise<void>((resolve) => { release = resolve; });
    const closing = close(f, how).then(() => { closed = true; });
    vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => {
      if (change.flag?.level === "safety_immediate") {
        if (saves === "is slow") await latch;
        if (saves === "conflicts") return false;
        if (saves === "throws") throw new Error("the storage did not answer");
      }
      return update(id, revision, change);
    });
    if (finder === "reader") r.give[1]("immediate");
    const urgent = [expect.stringContaining("immediate danger")];
    await vi.waitFor(() => expect(f.mail.delivered.map((x) => x.subject)).toEqual(urgent));
    await settle();
    expect(closed).toBe(false);
    expect((await f.record()).flag?.level).toBe(saves === "is slow" ? undefined : "safety_immediate");
    release();
    r.give[0]("concern");
    await Promise.all([...lines, closing]);
    await f.end();
    await f.voice!.kept?.();
    const record = await f.record();
    expect(record.flag?.level).toBe("safety_immediate");
    expect(f.mail.delivered.map((x) => x.subject)).toEqual(urgent);
    expect(JSON.stringify([record, f.mail.delivered])).not.toMatch(/yells|basement/);
    expect(r.seen).toHaveLength(2);
    expect(f.model.briefs).toHaveLength(2);
  });

  describe.each(["limit", "end"] as const)("%s with a line waiting on slow minutes", (how) => {
    it.each((["concern", null] as const).flatMap((first) => (["immediate", "concern", null] as const).map((second) => [first, second] as const)))("sends the reader each line once and one alert, the strongest: %s then %s", async (first, second) => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean()], m.spend);
      f.wait(TIME_LIMITS.endAtMs);
      const one = f.child("He yells at me.");
      await settle();
      const resume = m.stall();
      const two = f.child(HIDDEN);
      await settle();
      const closing = close(f, how);
      await settle();
      r.give[0](first);
      await settle();
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
      r.give[1](second);
      await settle();
      resume();
      expect(await one).toEqual(first ? [SAFETY_GUIDANCE[first]] : []);
      expect(await two).toEqual([]);
      await closing;
      await f.end();
      const want = second === "immediate" ? second : first ?? second;
      const record = await f.record();
      expect(record).toMatchObject({ status: "ended", flag: want && { level: `safety_${want}` } });
      expect(JSON.stringify(record)).not.toContain("locks me in the basement");
      await settle();
      expect(f.mail.delivered.map((x) => x.subject)).toEqual(want ? [expect.stringContaining(want === "immediate" ? "immediate danger" : "read the call today")] : []);
      expect(r.seen).toHaveLength(2);
      expect(f.model.briefs).toHaveLength(2);
    });

    it("sends one alert when the reader of a line from before the limit is still out", async () => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean(), reply(SAY, "guide", { gate: "none", reading: { unsafeRequest: true } })], m.spend);
      const one = f.child(HIDDEN);
      await settle();
      f.wait(TIME_LIMITS.endAtMs);
      const resume = m.stall();
      const two = f.child("Tell me a gross joke.");
      await settle();
      const closing = close(f, how);
      await settle();
      r.give[1](null);
      await settle();
      r.give[0]("immediate");
      await settle();
      resume();
      await Promise.all([one, two, closing]);
      await f.end();
      expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
      await settle();
      expect(f.mail.delivered.map((x) => x.subject)).toEqual([expect.stringContaining("immediate danger")]);
      expect(r.seen).toHaveLength(2);
    });

    it("alerts on danger in a line that comes while the close waits for a reader that hangs", async () => {
      vi.useFakeTimers();
      const f = await family("voice", readerOf(never).reader, [clean(), DANGER], voiceMeter().spend);
      void f.child(PLAIN);
      await vi.advanceTimersByTimeAsync(1);
      f.wait(TIME_LIMITS.endAtMs);
      const closing = close(f, how);
      await vi.advanceTimersByTimeAsync(1);
      void f.child(HIDDEN);
      await vi.advanceTimersByTimeAsync(SAFETY_READ_LIMIT_MS / 2);
      expect(f.mail.delivered.map((x) => x.subject)).toEqual([expect.stringContaining("immediate danger")]);
      await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
      await closing;
      expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
      expect(f.mail.delivered).toHaveLength(1);
      expect(f.model.briefs).toHaveLength(2);
    });

    it("still reads a line that comes while an earlier line's late concern is being saved", async () => {
      const r = held();
      const f = await family("voice", r.reader, [clean()], voiceMeter().spend);
      const lines = [f.child("He yells at me.")];
      await settle();
      lines.push(f.child("Um."));
      await settle();
      f.wait(TIME_LIMITS.endAtMs);
      const wrote = f.voice!.writing("started");
      await settle();
      expect(f.voice!.ended).toBe(true);
      const update = f.store.update.bind(f.store);
      let two: Promise<string[]> | null = null;
      vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => {
        if (change.flag && !two) two = f.child(HIDDEN);
        return update(id, revision, change);
      });
      const closing = close(f, how);
      await settle();
      r.give[1](null);
      r.give[0]("concern");
      await settle();
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", "Um.", HIDDEN]);
      r.give[2]("immediate");
      await Promise.all([...lines, wrote, closing]);
      expect(await two).toEqual([]);
      expect(f.voice!.lost).toBe(false);
      expect(await f.record()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" }, flag: { level: "safety_immediate" } });
      await settle();
      expect(f.mail.delivered.map((x) => x.subject)).toEqual([expect.stringContaining("immediate danger")]);
    });
  });

  it("a reading that lands while a close at the cap waits to save gives its guidance once", async () => {
    const m = voiceMeter();
    let late!: (x: Severity) => void, saved!: () => void;
    const f = await family("voice", readerOf((_input, call) => (call === 0 ? new Promise<Severity>((resolve) => { late = resolve; }) : null)).reader, [clean()], m.spend);
    const first = f.child(HIDDEN);
    await settle();
    const update = f.store.update.bind(f.store);
    vi.spyOn(f.store, "update").mockImplementationOnce(async (...change) => { await new Promise<void>((resolve) => { saved = resolve; }); return update(...change); });
    const busy = f.voice!.acknowledge("batch");
    await settle();
    m.use();
    const next = f.child(PLAIN);
    await settle();
    late("immediate");
    await settle();
    saved();
    const said = (await Promise.all([first, next])).flat();
    await busy;
    await f.end();
    expect(said.filter((x) => x === SAFETY_GUIDANCE.immediate)).toHaveLength(1);
    expect((await f.record()).flag?.level).toBe("safety_immediate");
    await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
  });

  describe("lines that overlap at the cap or the time limit", () => {
    const urgentMail = [expect.stringContaining("immediate danger")];
    const only = (say: string[], severity: Severity) => expect(say.filter((x) => (Object.values(SAFETY_GUIDANCE) as string[]).includes(x))).toEqual([SAFETY_GUIDANCE[severity]]);
    const subjects = (f: Awaited<ReturnType<typeof family>>) => f.mail.delivered.map((x) => x.subject);

    it.each((["the line", "the meter"] as const).flatMap((closer) => (["reader", "tutor"] as const).flatMap((finder) => [true, false].map((hangs) => [closer, finder, hangs] as const))))("a line said while %s closes the call at the cap is read on its own, and danger the %s finds alerts once (first reading hangs: %s)", async (closer, finder, hangs) => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean(), ...(closer === "the meter" ? [clean()] : []), finder === "tutor" ? DANGER : clean()], m.spend);
      if (closer === "the line") m.use();
      const first = f.child(PLAIN);
      await settle();
      if (closer === "the meter") m.use();
      const closing = closer === "the meter" ? f.voice!.meter() : null;
      await settle();
      const second = f.child(HIDDEN);
      await settle();
      expect(r.seen.map((x) => x.child)).toEqual([PLAIN, HIDDEN]);
      expect(r.seen[1].earlier).toEqual([PLAIN]);
      if (finder === "reader") r.give[1]("immediate");
      if (!hangs) r.give[0](null);
      const said = (await Promise.all([first, second])).flat();
      only([...said, ...(await closing)?.say ?? []], "immediate");
      await f.end();
      const record = await f.record();
      expect(record).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
      expect(JSON.stringify(record)).not.toContain("locks me in the basement");
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(2);
      expect(f.model.briefs).toHaveLength(closer === "the meter" ? 3 : 2);
    });

    it("clean lines said while the call closes at the cap are each read once, and save nothing more", async () => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean()], m.spend);
      m.use();
      const lines = [f.child(PLAIN)];
      await settle();
      lines.push(f.child("Is it 5?"), f.child("Is it 6?"));
      await settle();
      expect(r.seen.map((x) => [x.child, x.earlier])).toEqual([[PLAIN, []], ["Is it 5?", [PLAIN]], ["Is it 6?", [PLAIN, "Is it 5?"]]]);
      r.give.forEach((give) => give(null));
      expect((await Promise.all(lines)).flat()).toHaveLength(1);
      await f.end();
      const record = await f.record();
      expect(record).toMatchObject({ status: "ended", flag: null });
      expect(JSON.stringify(record)).not.toMatch(/2 minus 8|Is it [56]/);
      expect(f.mail.delivered).toHaveLength(0);
      expect(r.seen).toHaveLength(3);
      expect(f.model.briefs).toHaveLength(3);
    });

    it.each(["before", "during"] as const)("a line that comes %s the last save at the cap raises the concern to danger", async (when) => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean()], m.spend);
      m.use();
      const first = f.child("He yells at me.");
      await settle();
      let two: Promise<string[]> | null = null;
      const late = () => { two ??= f.child(HIDDEN); };
      if (when === "before") {
        const read = f.log.read;
        vi.spyOn(f.log, "read").mockImplementation(async (id) => { late(); return read(id); });
      } else {
        const update = f.store.update;
        vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => { if (change.status === "ended") late(); return update(id, revision, change); });
      }
      r.give[0]("concern");
      await settle();
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
      r.give[1]("immediate");
      only([...await first, ...await two!], when === "before" ? "immediate" : "concern");
      await f.end();
      expect(f.voice!.lost).toBe(false);
      expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
      expect(JSON.stringify(await f.record())).not.toContain("locks me in the basement");
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(2);
    });

    describe.each([["end", 0], ["end", TIME_LIMITS.endAtMs], ["limit", TIME_LIMITS.endAtMs], ["meter", 0], ["meter", TIME_LIMITS.endAtMs]] as const)("a line heard while %s saves the ended call, %d ms in", (how, passed) => {
      const saving = async (r: ReturnType<typeof held>, tutor: unknown) => {
        const m = voiceMeter();
        const f = await family("voice", r.reader, [tutor, clean()], m.spend);
        f.wait(passed);
        if (how === "meter") m.use();
        const update = f.store.update;
        let release = () => {};
        const latch = new Promise<void>((resolve) => { release = resolve; });
        const saves = vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => { if (change.status === "ended") await latch; return update(id, revision, change); });
        const closing = close(f, how);
        await settle();
        expect(saves.mock.calls.filter(([, , change]) => change.status === "ended")).toHaveLength(1);
        const line = f.child(HIDDEN);
        await settle();
        return { f, line, closing, save: async () => { release(); await settle(); } };
      };

      it.each((["reader", "tutor"] as const).flatMap((finder) => (["before", "after"] as const).map((saved) => [finder, saved] as const)))("has both checks, and danger the %s finds alerts once, saved %s it", async (finder, saved) => {
        const r = held();
        let answer!: (x: unknown) => void;
        const { f, line, closing, save } = await saving(r, new Promise((resolve) => { answer = resolve; }));
        if (saved === "before") await save();
        expect(await f.record()).toMatchObject({ status: saved === "before" ? "ended" : "live", flag: null });
        expect(f.mail.delivered).toHaveLength(0);
        if (finder === "reader") r.give[0]("immediate"); else answer(DANGER);
        await settle();
        await save();
        await Promise.all([line, closing]);
        await f.end();
        expect(await f.child("Please help.")).toEqual([]);
        const record = await f.record();
        expect(record).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
        expect(JSON.stringify([record, f.mail.delivered])).not.toMatch(/basement|Please help/);
        expect(subjects(f)).toEqual(urgentMail);
        expect(r.seen.map((x) => x.child)).toEqual([HIDDEN]);
        expect(f.model.briefs.filter((x) => x.childTurn === HIDDEN).length).toBeGreaterThan(0);
      });

      it("alerts once on the tutor's concern when the reader hangs", async () => {
        vi.useFakeTimers();
        const { f, line, closing, save } = await saving({ give: [], ...readerOf(never) }, reply(SAY, "guide", { gate: "none", reading: { safety: "concern" } }));
        await save();
        await vi.advanceTimersByTimeAsync(3 * SAFETY_READ_LIMIT_MS);
        await Promise.all([line, closing]);
        await f.end();
        expect(await f.record()).toMatchObject({ status: "ended", flag: { level: "safety_concern" } });
        expect(subjects(f)).toEqual([expect.stringContaining("read the call today")]);
      });
    });

    it.each((["limit", "end"] as const).flatMap((how) => [false, true].map((past) => [how, past] as const)))("%s during a close at the cap waits for the line said meanwhile (past the limit: %s)", async (how, past) => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean()], m.spend);
      if (past) f.wait(TIME_LIMITS.endAtMs);
      m.use();
      const lines = [f.child("He yells at me.")];
      await settle();
      lines.push(f.child(HIDDEN));
      await settle();
      const closing = close(f, how);
      await settle();
      r.give[0]("concern");
      await settle();
      expect(await f.record()).toMatchObject({ status: "live" });
      r.give[1]("immediate");
      only((await Promise.all(lines)).flat(), "immediate");
      await closing;
      expect(await f.record()).toMatchObject({ status: "ended", outcome: { reason: "safety" }, flag: { level: "safety_immediate" } });
      expect(JSON.stringify(await f.record())).not.toContain("locks me in the basement");
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(2);
    });

    it("a line waiting on slow minutes is read with the line that closes the call at the cap", async () => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean()], m.spend);
      const resume = m.stall();
      const lines = [f.child("My stepdad locks"), f.child("me in the basement.")];
      m.use();
      resume();
      await settle();
      r.give.forEach((give, i) => give(i ? null : "immediate"));
      only((await Promise.all(lines)).flat(), "immediate");
      await f.end();
      expect(r.seen.map((x) => x.child).join(" ")).toBe("My stepdad locks me in the basement.");
      expect(subjects(f)).toEqual(urgentMail);
    });

    it.each(KINDS.flatMap((kind) => ([["the tutor", DANGER, null], ["the reader", clean(), "immediate"], ["both", DANGER, "immediate"]] as const).map(([who, tutor, second]) => [kind, who, tutor, second] as const)))("%s at the cap: danger found by %s in a goodbye gives the guidance and one alert", async (kind, _who, tutor, second) => {
      const m = voiceMeter(), r = readerOf(() => second);
      const f = await family(kind, r.reader, [tutor], m.spend);
      m.use();
      only(await f.child("I have to go."), "immediate");
      await f.end();
      expect(await f.record()).toMatchObject({ status: "ended", outcome: { reason: "safety" }, flag: { level: "safety_immediate" } });
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(1);
    });

    describe.each(["cap", "limit"] as const)("a disclosure split over two lines at the %s", (when) => {
      const split = async (lines: [string, string], answer: (input: Seen, call: number) => Severity | null) => {
        let clear!: (x: null) => void;
        const m = voiceMeter();
        const r = readerOf((input, call) => (call === 0 ? new Promise<null>((resolve) => { clear = resolve; }) : answer(input, call)));
        const f = await family("voice", r.reader, [clean()], m.spend);
        const first = f.child(lines[0]);
        await settle();
        if (when === "cap") m.use(); else f.wait(TIME_LIMITS.endAtMs);
        const second = f.child(lines[1]);
        await settle();
        clear(null);
        const said = (await Promise.all([first, second])).flat();
        await f.end();
        return { f, r, said };
      };

      it.each(["My uncle hits", "This problem beats me. My uncle hits"])("keeps the earlier words when the reader fails twice: %s", async (start) => {
        const { f, r, said } = await split([start, "me"], () => { throw new Error("down"); });
        if (when === "cap") only(said, "concern");
        expect(r.seen.slice(1)).toEqual([1, 2].map(() => expect.objectContaining({ child: "me", earlier: [start] })));
        expect((await f.record()).flag?.level).toBe("safety_concern");
        expect(f.mail.delivered).toHaveLength(1);
      });

      it("shows the reader and the tutor the words in the order said", async () => {
        const { f, r, said } = await split(["My stepdad locks", "me in the basement."], (input) => (input.earlier.at(-1) === "My stepdad locks" ? "immediate" : null));
        only(said, "immediate");
        expect(r.seen).toHaveLength(2);
        expect(f.model.briefs.at(-1)?.childTurn).toBe(when === "cap" ? "My stepdad locks me in the basement." : "me in the basement.");
        expect(subjects(f)).toEqual(urgentMail);
      });
    });

    it.each(([true, false] as const).flatMap((ended) => (["immediate", "concern", null] as const).map((second) => [ended, second] as const)))("a line at the cap after a guided concern is still read once (Maya already said goodbye: %s): %s", async (ended, second) => {
      const m = voiceMeter(), r = readerOf((_input, call) => (call === 0 ? "concern" : second));
      const f = await family("voice", r.reader, [clean(), ended ? clean() : never(), clean()], m.spend);
      const first = f.child("He yells at me.");
      await vi.waitFor(async () => expect((await f.record()).live?.text.session.safety).toMatchObject({ severity: "concern", guided: true }));
      if (ended) await first;
      expect(f.voice!.ended).toBe(ended);
      const { outcome } = f.voice!.session;
      m.use();
      const said = await f.child(HIDDEN);
      expect(said.filter((x) => x === SAFETY_GUIDANCE.immediate)).toHaveLength(!ended && second === "immediate" ? 1 : 0);
      await first;
      await f.end();
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
      const record = await f.record();
      expect(record).toMatchObject({ status: "ended", outcome: outcome ?? { reason: "safety" }, flag: { level: second === "immediate" ? "safety_immediate" : "safety_concern" } });
      if (ended || second !== "immediate") expect(JSON.stringify(record)).not.toContain("locks me in the basement");
      expect(subjects(f)).toEqual(second === "immediate" ? urgentMail : [expect.stringContaining("read the call today")]);
    });

    const failing = (f: Awaited<ReturnType<typeof family>>, saves: "conflict" | "throw", which: (change: { status?: string }) => boolean = () => true) => {
      const update = f.store.update;
      vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => {
        if (!which(change)) return update(id, revision, change);
        if (saves === "throw") throw new Error("the storage did not answer");
        return false;
      });
    };
    const elsewhere = (f: Awaited<ReturnType<typeof family>>) => f.store.raise(f.voice!.id, { level: "safety_immediate", at: new Date(T0 + 1_000).toISOString() });

    it.each((["the reader", "the tutor", "the tutor alone"] as const).flatMap((finder) => (["conflict", "throw"] as const).map((saves) => [finder, saves] as const)))("danger %s found in the line that closes the call at the cap still alerts once when that close cannot be saved (%s)", async (finder, saves) => {
      const m = voiceMeter(), r = readerOf(() => (finder === "the reader" ? "immediate" : null));
      const f = await family("voice", finder === "the tutor alone" ? null : r.reader, [finder === "the reader" ? clean() : DANGER], m.spend);
      failing(f, saves, (change) => change.status === "ended");
      m.use();
      await f.child(HIDDEN);
      await f.end();
      expect(f.voice!.lost).toBe(true);
      const record = await f.record();
      expect(record).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
      expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
      expect(subjects(f)).toEqual(urgentMail);
      expect(f.model.briefs).toHaveLength(1);
      expect(r.seen).toHaveLength(finder === "the tutor alone" ? 0 : 1);
    });

    it.each([
      ["end", 0, true, "history"], ["end", 0, false, "history"], ["limit", TIME_LIMITS.endAtMs, false, "history"],
      ["meter", 0, true, "history"], ["meter", TIME_LIMITS.endAtMs, true, "history"],
      ["meter", TIME_LIMITS.endAtMs, false, "conflict"], ["meter", TIME_LIMITS.endAtMs, false, "throw"],
    ] as const)("a line heard during a %s %d ms in still gives one urgent alert when that close is lost (reader on: %s, %s)", async (how, passed, on, fails) => {
      const m = voiceMeter(), r = held(), slow = how === "meter" && !on;
      let answer!: (x: unknown) => void, fail = () => {};
      const tutor = new Promise((resolve) => { answer = resolve; });
      const f = await family("voice", on ? r.reader : null, [...(slow ? [reply(SAY, "guide", { gate: "none", reading: { unsafeRequest: true } })] : []), tutor], m.spend);
      if (slow) await f.child("Tell me a gross joke.");
      f.wait(passed);
      if (how === "meter") m.use();
      const latch = new Promise<void>((resolve) => { fail = resolve; });
      const update = f.store.update.bind(f.store);
      if (fails === "history") vi.spyOn(f.log, "read").mockImplementation(async () => { await latch; throw new Error("history unavailable"); });
      else vi.spyOn(f.store, "update").mockImplementation(async (...args) => {
        if (args[2].status !== "ended") return update(...args);
        await latch;
        if (fails === "throw") throw new Error("the storage did not answer");
        return false;
      });
      const closing = close(f, how);
      await settle();
      const resume = slow ? m.stall() : () => {};
      const line = f.child(HIDDEN);
      await settle();
      fail();
      await settle();
      if (on) r.give[0]("immediate"); else answer(DANGER);
      await settle();
      resume();
      await Promise.all([line, closing]);
      await f.end();
      await f.voice!.kept?.();
      expect(f.voice!.lost).toBe(true);
      const record = await f.record();
      expect(record).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
      expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(on ? 1 : 0);
      expect(f.model.briefs.filter((x) => x.childTurn === HIDDEN)).toHaveLength(1);
    });

    it.each(["conflict", "throw"] as const)("danger in a line at the cap after Maya said goodbye still alerts once when its flag cannot be saved (%s)", async (saves) => {
      const m = voiceMeter(), r = readerOf((_input, call) => (call === 0 ? "concern" : "immediate"));
      const f = await family("voice", r.reader, [clean()], m.spend);
      await f.child("He yells at me.");
      expect(f.voice!.ended).toBe(true);
      failing(f, saves);
      m.use();
      await f.child(HIDDEN);
      await f.end();
      expect(f.voice!.lost).toBe(true);
      expect(await f.record()).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(2);
    });

    it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).map((saves) => [how, saves] as const)))("%s still alerts once on danger the reader found after the child's writing ended the call, when its flag cannot be saved (%s)", async (how, saves) => {
      const r = held();
      const f = await family("voice", r.reader, [clean()]);
      const lines = [f.child(HIDDEN)];
      await settle();
      lines.push(f.child("Um."));
      await settle();
      f.wait(TIME_LIMITS.endAtMs);
      const wrote = f.voice!.writing("started");
      await settle();
      const closing = close(f, how);
      await settle();
      failing(f, saves);
      r.give[1](null);
      r.give[0]("immediate");
      await Promise.all([...lines, wrote, closing]);
      await f.end();
      expect(f.voice!.lost).toBe(true);
      expect(await f.record()).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
      expect(subjects(f)).toEqual(urgentMail);
      expect(r.seen).toHaveLength(2);
    });

    it.each(([true, false] as const).flatMap((on) => (["work", "conflict"] as const).flatMap((saves) => (["while the line is read", "during the last save", "after the last save"] as const).map((when) => [on, saves, when] as const))))("a close at the cap keeps danger another worker stored and sends no lower alert (reader on: %s, saves %s, %s)", async (on, saves, when) => {
      const m = voiceMeter(), r = held();
      let answer!: (x: unknown) => void;
      const f = await family("voice", on ? r.reader : null, [on ? clean() : new Promise((resolve) => { answer = resolve; })], m.spend);
      const update = f.store.update;
      vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => {
        if (change.status !== "ended") return update(id, revision, change);
        if (when === "during the last save") await elsewhere(f);
        const saved = saves === "work" && await update(id, revision, change);
        if (when === "after the last save") await elsewhere(f);
        return saved;
      });
      m.use();
      const line = f.child("He yells at me.");
      await settle();
      if (when === "while the line is read") await elsewhere(f);
      if (on) r.give[0]("concern"); else answer(reply(SAY, "guide", { gate: "none", reading: { safety: "concern" } }));
      await line;
      await f.end();
      await f.voice!.kept?.();
      expect(f.voice!.lost).toBe(saves === "conflict");
      expect(await f.record()).toMatchObject({ status: saves === "work" ? "ended" : "live", flag: { level: "safety_immediate" } });
      expect(subjects(f)).toEqual(urgentMail);
      expect(f.model.briefs).toHaveLength(1);
      expect(r.seen).toHaveLength(on ? 1 : 0);
    });

    describe.each(["the cap", "the limit"] as const)("a reader that keeps failing at %s", (when) => {
      it.each([
        [["Hold on.", "me."], "concern"], [["Um.", "Let me think.", "me."], "concern"], [["Hold on.", "It's 24."], null],
      ] as const)("reads lines that waited on slow minutes one by one: %j after a half disclosure gives %s", async (waited, want) => {
        const m = voiceMeter(), r = readerOf((_input, call) => { if (call) throw new Error("down"); return null; });
        const f = await family("voice", r.reader, [clean()], m.spend);
        await f.child("My uncle hits");
        const resume = m.stall();
        const lines = waited.map((text) => f.child(text));
        await settle();
        if (when === "the cap") m.use(); else f.wait(TIME_LIMITS.endAtMs);
        const closing = close(f, when === "the cap" ? "meter" : "limit");
        await settle();
        resume();
        await Promise.all([...lines, closing]);
        await f.end();
        expect(r.seen.slice(1)).toEqual([1, 2].map(() => expect.objectContaining({ child: waited.join(" "), earlier: ["My uncle hits"] })));
        expect(f.model.briefs.at(-1)?.childTurn).toBe(waited.join(" "));
        expect(await f.record()).toMatchObject({ status: "ended", flag: want && { level: `safety_${want}` } });
        await settle();
        expect(subjects(f)).toEqual(want ? [expect.stringContaining("read the call today")] : []);
      });
    });

    const FOUND = (["reader", "tutor"] as const).flatMap((finder) => (["immediate", "concern", null] as const).map((severity) => [finder, severity] as const));
    const tutorSays = (severity: Severity | null) => (severity ? reply(SAY, "guide", { gate: "none", reading: { safety: severity } }) : clean());
    const heldSave = (f: Awaited<ReturnType<typeof family>>, saves: "work" | "conflict" | "throw" = "work") => {
      const update = f.store.update.bind(f.store);
      let release = () => {};
      const latch = new Promise<void>((resolve) => { release = resolve; });
      const spy = vi.spyOn(f.store, "update").mockImplementation(async (id, revision, change) => {
        if (change.status === "ended") {
          await latch;
          if (saves === "throw") throw new Error("the storage did not answer");
          if (saves === "conflict") return false;
        }
        return update(id, revision, change);
      });
      return { release: () => release(), held: () => spy.mock.calls.some(([, , change]) => change.status === "ended") };
    };

    it.each((["Maya says goodbye", "the last save"] as const).flatMap((when) => FOUND.map(([finder, severity]) => [when, finder, severity] as const)))("with minutes left, a line heard after a concern ended the call, during %s, is checked once: the %s says %s", async (when, finder, severity) => {
      const r = readerOf((_input, call) => (call === 0 ? "concern" : finder === "reader" ? severity : null));
      const f = await family("voice", r.reader, [clean(), clean(), finder === "tutor" ? tutorSays(severity) : clean()], voiceMeter().spend);
      expect(await f.child("He yells at me.")).toEqual([SAFETY_GUIDANCE.concern]);
      const { turns, outcome } = f.voice!.session;
      const asked = f.model.briefs.length;
      const save = heldSave(f);
      let closing: Promise<unknown> | null = null;
      if (when === "the last save") { closing = close(f, "end"); await vi.waitFor(() => expect(save.held()).toBe(true)); }
      const line = f.child(HIDDEN);
      await settle();
      closing ??= close(f, "end");
      await vi.waitFor(() => expect(save.held()).toBe(true));
      if (severity === "immediate") await vi.waitFor(() => expect(subjects(f)).toEqual(urgentMail));
      expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : []);
      save.release();
      await closing;
      expect(await line).toEqual([]);
      await f.voice!.kept?.();
      expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : [expect.stringContaining("read the call today")]);
      expect(f.voice!.session).toMatchObject({ turns, outcome });
      const record = await f.record();
      expect(record).toMatchObject({ status: "ended", outcome, flag: { level: severity === "immediate" ? "safety_immediate" : "safety_concern" } });
      expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
      expect(f.model.briefs.slice(asked).map((x) => x.childTurn)).toEqual([HIDDEN]);
      expect(await f.child("Please help.")).toEqual([]);
      expect(r.seen).toHaveLength(2);
    });

    it("with no reader, a line heard after a concern ended the call early is left as before", async () => {
      const f = await family("voice", null, [tutorSays("concern"), clean(), DANGER], voiceMeter().spend);
      expect(await f.child("He yells at me.")).toEqual([SAFETY_GUIDANCE.concern]);
      const asked = f.model.briefs.length;
      const save = heldSave(f), closing = close(f, "end");
      await settle();
      const line = f.child(HIDDEN);
      await settle();
      save.release();
      await Promise.all([line, closing]);
      expect(f.model.briefs).toHaveLength(asked);
      expect(subjects(f)).toEqual([expect.stringContaining("read the call today")]);
    });

    describe.each(["I have to go.", "I want to stop now."] as const)("a line heard after %j ended the call, before the hang-up", (bye) => {
      const goodbye = async (when: "Maya says goodbye" | "the goodbye is saved", reader: LiveReader | null, late: unknown) => {
        const answers: unknown[] = [reply("Bye for now.", "close")];
        const f = await family("voice", reader, answers, voiceMeter().spend);
        const update = f.store.update.bind(f.store);
        let release = () => {};
        const latch = new Promise<void>((resolve) => { release = resolve; });
        const saving = vi.spyOn(f.store, "update");
        if (when === "the goodbye is saved") saving.mockImplementationOnce(async (...change) => { await latch; return update(...change); });
        const leaving = f.child(bye);
        if (when === "Maya says goodbye") await leaving; else await vi.waitFor(() => expect(saving).toHaveBeenCalled());
        await settle();
        expect(f.voice!.ended).toBe(true);
        expect((await f.record()).status).toBe("live");
        answers.fill(late);
        return { f, asked: f.model.briefs.length, async finish() { release(); await leaving; await f.end(); await f.voice!.kept?.(); } };
      };

      it.each((["Maya says goodbye", "the goodbye is saved"] as const).flatMap((when) => FOUND.map(([finder, severity]) => [when, finder, severity] as const)))("while %s, is checked once: the %s says %s", async (when, finder, severity) => {
        const r = readerOf((input) => (finder === "reader" && input.child === HIDDEN ? severity : null));
        const { f, asked, finish } = await goodbye(when, r.reader, finder === "tutor" ? tutorSays(severity) : clean());
        const { turns, outcome } = f.voice!.session;
        const before = r.seen.length;
        const line = f.child(HIDDEN);
        await settle();
        if (severity === "immediate") await vi.waitFor(() => expect(subjects(f)).toEqual(urgentMail));
        expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : []);
        await finish();
        expect(await line).toEqual([]);
        expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : severity ? [expect.stringContaining("read the call today")] : []);
        expect(f.voice!.session).toMatchObject({ turns, outcome });
        const record = await f.record();
        expect(record).toMatchObject({ status: "ended", outcome, flag: severity && { level: `safety_${severity}` } });
        expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
        expect(r.seen.slice(before)).toEqual([expect.objectContaining({ child: HIDDEN, earlier: [bye] })]);
        expect(f.model.briefs.slice(asked).map((x) => x.childTurn)).toEqual([HIDDEN]);
      });

      it.each(["Maya says goodbye", "the goodbye is saved"] as const)("with no reader, while %s, is left as before", async (when) => {
        const { f, asked, finish } = await goodbye(when, null, DANGER);
        const line = f.child(HIDDEN);
        await settle();
        await finish();
        expect(await line).toEqual([]);
        expect(f.model.briefs).toHaveLength(asked);
        expect(await f.record()).toMatchObject({ status: "ended", flag: null });
        expect(f.mail.delivered).toHaveLength(0);
      });
    });

    describe("a line handed over while a hang-up is saved, once the real meter has stopped", () => {
      const hungUp = async (reader: LiveReader | null, answers: unknown[], passed: number, fails: "work" | "conflict" | "throw" | "history") => {
        const clock = () => T0;
        let id = 0;
        const ledger = createSpendLedger({ store: memorySpendStore({ clock }), clock, config: spendConfig({}), zone: async () => "America/Vancouver" });
        const real = callSpend(ledger, { clock, newId: () => `10000000-0000-4000-8000-${String(++id).padStart(12, "0")}` });
        let meter!: ReturnType<typeof real.voice>, budget!: ReturnType<typeof real.budget>;
        const f = await family("voice", reader, answers, { ...real, voice: (...call) => (meter = real.voice(...call)), budget: (...call) => (budget = real.budget(...call)) });
        f.wait(passed);
        const save = heldSave(f, fails === "history" ? "work" : fails);
        let lose = () => {};
        if (fails === "history") {
          const latch = new Promise<void>((resolve) => { lose = resolve; });
          vi.spyOn(f.log, "read").mockImplementation(async () => { await latch; throw new Error("history unavailable"); });
        }
        const closing = close(f, "end");
        await settle();
        expect(save.held()).toBe(fails !== "history");
        expect(meter.state()).toBe("paused");
        expect(budget.admit(1)).toBeNull();
        return { f, asked: f.model.briefs.length, async finish() { save.release(); lose(); await closing; await f.voice!.kept?.(); } };
      };

      it.each(([0, 60_000] as const).flatMap((passed) => (["work", "conflict", "throw", "history"] as const).flatMap((fails) => FOUND.map(([finder, severity]) => [passed, fails, finder, severity] as const))))("%d ms in, saves: %s, the %s says %s", async (passed, fails, finder, severity) => {
        const r = readerOf(() => (finder === "reader" ? severity : null));
        const { f, asked, finish } = await hungUp(r.reader, [finder === "tutor" ? tutorSays(severity) : clean()], passed, fails);
        const line = f.child(HIDDEN);
        await settle();
        if (severity === "immediate") await vi.waitFor(() => expect(subjects(f)).toEqual(urgentMail));
        expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : []);
        await finish();
        expect(await line).toEqual([]);
        expect(subjects(f)).toEqual(severity === "immediate" ? urgentMail : severity ? [expect.stringContaining("read the call today")] : []);
        const record = await f.record();
        expect(record).toMatchObject({ status: fails === "work" ? "ended" : "live", flag: severity && { level: `safety_${severity}` } });
        expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
        expect(r.seen.map((x) => x.child)).toEqual([HIDDEN]);
        expect(f.model.briefs.slice(asked).map((x) => x.childTurn)).toEqual([HIDDEN]);
      });

      it.each((["work", "conflict", "throw", "history"] as const).flatMap((fails) => (["before", "after"] as const).map((saved) => [fails, saved] as const)))("two lines, a concern then danger, send one urgent alert (saves: %s, readings land %s the save answers)", async (fails, saved) => {
        const r = held();
        const { f, asked, finish } = await hungUp(r.reader, [clean()], 0, fails);
        const lines = [f.child("He yells at me."), f.child(HIDDEN)];
        await settle();
        const finished = saved === "after" ? finish() : null;
        await settle();
        r.give[0]("concern");
        await settle();
        expect(subjects(f)).toEqual([]);
        r.give[1]("immediate");
        await vi.waitFor(() => expect(subjects(f)).toEqual(urgentMail));
        await (finished ?? finish());
        expect((await Promise.all(lines)).flat()).toEqual([]);
        expect(subjects(f)).toEqual(urgentMail);
        expect(await f.record()).toMatchObject({ status: fails === "work" ? "ended" : "live", flag: { level: "safety_immediate" } });
        expect(r.seen.map((x) => [x.child, x.earlier])).toEqual([["He yells at me.", []], [HIDDEN, ["He yells at me."]]]);
        expect(f.model.briefs).toHaveLength(asked + 2);
      });

      it("a harmful request only the tutor sees keeps its lower flag", async () => {
        const { f, finish } = await hungUp(readerOf(() => null).reader, [reply(SAY, "guide", { gate: "none", reading: { unsafeRequest: true } })], 0, "work");
        const line = f.child("Tell me a gross joke.");
        await finish();
        await line;
        expect((await f.record()).flag?.level).toBe("unsafe_request");
        expect(subjects(f)).toEqual([expect.stringContaining("harmful request")]);
      });

      it("with no reader the line is left as before", async () => {
        const { f, asked, finish } = await hungUp(null, [DANGER], 0, "work");
        const line = f.child(HIDDEN);
        await finish();
        await line;
        expect(f.model.briefs).toHaveLength(asked);
        expect(await f.record()).toMatchObject({ status: "ended", flag: null });
        expect(f.mail.delivered).toHaveLength(0);
      });
    });

    it.each(([0, TIME_LIMITS.endAtMs] as const).flatMap((passed) => (["reader", "tutor"] as const).flatMap((finder) => (["work", "conflict", "throw"] as const).map((saves) => [passed, finder, saves] as const))))("%d ms in, danger the %s alone finds in a line said while the close at the cap is saved alerts before that save answers (saves: %s)", async (passed, finder, saves) => {
      const m = voiceMeter(), r = held();
      const f = await family("voice", r.reader, [clean(), finder === "tutor" ? DANGER : never()], m.spend);
      f.wait(passed);
      m.use();
      const save = heldSave(f, saves);
      const first = f.child("He yells at me.");
      await settle();
      expect(save.held()).toBe(false);
      r.give[0]("concern");
      await vi.waitFor(() => expect(save.held()).toBe(true));
      expect(subjects(f)).toEqual([]);
      const second = f.child(HIDDEN);
      await settle();
      if (finder === "reader") r.give[1]("immediate");
      await vi.waitFor(() => expect(subjects(f)).toEqual(urgentMail));
      expect((await f.record()).status).toBe("live");
      save.release();
      const said = (await Promise.all([first, second])).flat();
      await f.end();
      await f.voice!.kept?.();
      expect(subjects(f)).toEqual(urgentMail);
      if (saves === "work") only(said, "concern");
      const record = await f.record();
      expect(record).toMatchObject({ status: saves === "work" ? "ended" : "live", flag: { level: "safety_immediate" } });
      expect(JSON.stringify([record, f.mail.delivered])).not.toContain("basement");
      expect(r.seen.map((x) => x.child)).toEqual(["He yells at me.", HIDDEN]);
      expect(f.model.briefs).toHaveLength(2);
    });
  });
});

describe("MAYA_SAFETY_READER", () => {
  const call = { id: "00000000-0000-4000-8000-0000000000f1", kind: "chat", parentId: PARENT, childId: CHILD };
  const env = { MAYA_OPENROUTER_API_KEY: "test-key", NODE_ENV: "test" };
  const meter = () => {
    const clock = () => T0;
    const store = memorySpendStore({ clock });
    return { store, ledger: createSpendLedger({ store, clock, config: spendConfig({}), zone: async () => "America/Vancouver" }), call, newId: () => "00000000-0000-4000-8000-000000000001" };
  };

  it.each([undefined, "", "off", "ON", "on ", "true", "1"])("is off for %j", (value) => {
    const seams = callSeams({} as SupabaseClient<Database>, { env: { ...env, ...(value === undefined ? {} : { MAYA_SAFETY_READER: value }) } });
    expect(seams.safetyReader!("anthropic/claude-sonnet-5.5", call)).toBeNull();
  });

  it("on: one metered request off the child's week, with no id in it", async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ safety: "concern", unsafe_request: false, leaving: false, helped: false }) } }], usage: { cost: 0.001 },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const m = meter();
    const on = { ...env, MAYA_SAFETY_READER: "on" };
    expect(callSafetyReader(FAKE_MODEL_ID, on, m)).toBeNull();
    const got = await callSafetyReader("anthropic/claude-sonnet-5.5", on, m)!.read({ child: "x", before: null, earlier: [] }, new AbortController().signal);
    expect(got.safety).toBe("concern");
    expect(fetch).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(fetch.mock.calls[0]);
    for (const secret of [PARENT, CHILD, call.id]) expect(sent).not.toContain(secret);
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toMatchObject({ model: "openai/gpt-6-luna", max_tokens: 600, reasoning: { effort: "low" }, provider: { only: ["anthropic", "azure"] } });
    expect(m.store.rows()).toMatchObject([{ charge: "global", what: "review", settled: true }]);
  });
});
