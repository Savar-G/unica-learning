import { EventEmitter } from "node:events";
import { initializeLogger, type JobContext } from "@livekit/agents";
import { TrackSource } from "@livekit/rtc-node";
import * as Sentry from "@sentry/node";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { templateSkills } from "@/lib/assessment";
import { createBoardReceiver } from "@/lib/board-protocol";
import { boardRpcHandler } from "@/lib/board-rpc";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, SAFETY_GUIDANCE } from "@/lib/maya";
import { mayaCalls, type CallRecord, type CallSeams } from "@/lib/maya-call";
import { callAlerts } from "@/lib/maya-call-alert";
import { memoryAlertLedger } from "@/lib/maya-call-alert-memory";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { sweepAbandonedCalls, sweepSeams } from "@/lib/maya-call-sweep";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { callSpend, createSpendLedger, spendConfig } from "@/lib/maya-spend";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { ATTR, childIdentity, CONNECTION_LEASE_MS, voiceRoom } from "@/lib/maya-voice";
import type { LiveCallRun } from "./live";
import { FIRST_WORDS_MS } from "./live-times";

const now = vi.hoisted(() => ({ seams: null as unknown, store: null as unknown, checks: null as unknown, voices: [] as unknown[], classic: [] as string[], providersFail: false }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: "Leah" } }) }) }) }) }) }) }));
vi.mock("@/lib/maya-call-store", () => ({ mayaCallStore: () => now.store }));
vi.mock("@/lib/maya-call-seams", () => ({ callSeams: () => now.seams }));
vi.mock("./live-service", () => ({ livekitService: () => ({ voice: () => ({}), checks: now.checks, math: now.checks }) }));
vi.mock("./providers", () => ({ makeProviders: async () => {
  if (now.providersFail) throw new Error("provider setup failed");
  return { stt: { provider: "fake" }, tts: { provider: "fake", prewarm() {} }, fake: true, fakeSpeech: null, patience: null };
} }));
vi.mock("./live-mouth", () => ({ liveVoice: () => {
  const voice = { run: null as unknown, said: [] as string[], closedAt: 0 };
  now.voices.push(voice);
  const mouth = { think() {}, hush() {}, reply: (text: string) => void voice.said.push(text), sayFixed: async (text: string) => void voice.said.push(text), close: async () => { voice.closedAt = Date.now(); } };
  return { session: { start: async () => {}, on() {} }, agent: {}, mouth, listen: (run: unknown) => { voice.run = run; } };
} }));
vi.mock("./agent", async (original) => ({ ...(await original<object>()), voiceSession: () => Object.assign(new EventEmitter(), {
  agentState: "listening", userState: "listening", input: {}, output: {}, start: async () => {}, close: async () => {},
  generateReply: () => { now.classic.push("reply"); return { waitForPlayout: async () => {} }; },
  say: (text: string) => { now.classic.push(text); return { waitForPlayout: async () => {} }; },
}) }));
import main from "./main";

initializeLogger({ pretty: false, level: "silent" });
const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", TEST = "33333333-3333-4333-8333-333333333333";
const PKG = { ...SAMPLE_PACKAGES["add-27-39"], id: `${TEST}:s1-4`, ref: { source: "assessment" as const, assessmentId: TEST, questionId: "s1-4" }, templateId: "2-add-2-digit", skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) } };
const START = Date.UTC(2026, 10, 1, 16);
const LOUD = new Int16Array(480).fill(4000);
const systemFetch = globalThis.fetch;
const offline = vi.fn<typeof fetch>(async () => { throw new Error("no network in this test"); });
type Voice = { run: LiveCallRun; said: string[]; closedAt: number };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: START });
  now.voices.length = now.classic.length = 0;
  now.providersFail = false;
  now.checks = { model: "check", json: async () => ({ safety: "none", unsafe_request: false, leaving: false, helped: false }) };
  globalThis.fetch = offline;
  for (const [name, value] of Object.entries({ MAYA_VOICE_MONITORING: "", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: "", SUPABASE_URL: "https://fake.invalid", SUPABASE_SECRET_KEY: "fake", LIVEKIT_API_KEY: "fake", LIVEKIT_API_SECRET: "fake", MAYA_STT: "inference", MAYA_TTS: "inference", INWORLD_API_KEY: "fake", MAYA_VOICE: "fake", MAYA_VOICE_PRIVACY_CONFIRMED: "livekit-inference-zdr,inworld-retention,child-use-approved" })) vi.stubEnv(name, value);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  const asked = offline.mock.calls.length, monitored = Sentry.getClient();
  globalThis.fetch = systemFetch; vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); offline.mockClear();
  expect(asked).toBe(0);
  expect(monitored).toBeUndefined();
});

async function release() {
  const store = memoryCallStore({ testFamilies: [PARENT], clock: Date.now }), connections = memoryConnectionLog(store, Date.now), money = memorySpendStore({ clock: Date.now });
  const events = memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] });
  const newId = () => crypto.randomUUID();
  const mail = vi.fn<NonNullable<Parameters<typeof callAlerts>[0]["transport"]>["send"]>(async () => ({ status: "sent", emailId: "fake" }));
  const seams: CallSeams = {
    store, connections, history: memoryWordingHistoryStore(), events: learningEvents(events), rebuild: async () => true, model: () => ({ ...ruleMayaModel(), output: 3 as const }), isTestFamily: async () => true,
    alerts: callAlerts({ ledger: memoryAlertLedger(), to: "team@example.invalid", origin: "https://fake.invalid", transport: { send: mail } }),
    spend: callSpend(createSpendLedger({ store: money, clock: Date.now, config: spendConfig({}), zone: async () => "America/Toronto" }), { clock: Date.now, newId }), clock: Date.now, newId, seed: () => 42,
  };
  Object.assign(now, { seams, store });
  const made = await mayaCalls(seams).startVoice({ kind: "admin_test", startedBy: null, parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG });
  if (!made.ok) throw new Error(made.error);
  const { id } = made.view, identity = childIdentity(CHILD), page = createBoardReceiver({ sessionId: id, clock: Date.now });
  const allStops: (() => Promise<void>)[][] = [];
  const work = async (engine: "live" | "classic", checks: (name: string, asked: Record<string, unknown>) => Promise<unknown>, { tts = "inference", read, broken = {}, wait = 100 }: { tts?: string; read?: CallRecord; broken?: Record<string, string>; wait?: number } = {}) => {
    vi.stubEnv("MAYA_VOICE_ENGINE", engine);
    vi.stubEnv("MAYA_TTS", tts);
    for (const [name, value] of Object.entries(broken)) vi.stubEnv(name, value);
    if (read) vi.spyOn(store, "get").mockResolvedValueOnce(read);
    const before = now.voices.length;
    now.checks = { model: "check", json: ({ name, content }: { name: string; content: { text: string }[] }) => checks(name, JSON.parse(content[0].text)) };
    const stops: (() => Promise<void>)[] = [];
    allStops.push(stops);
    const board = boardRpcHandler(page, { allowed: () => true, changed: () => {} });
    const child = { identity, attributes: { [ATTR.call]: id, [ATTR.parent]: PARENT, [ATTR.child]: CHILD }, trackPublications: new Map([["mic", { source: TrackSource.SOURCE_MICROPHONE }]]) };
    const room = Object.assign(new EventEmitter(), { name: voiceRoom(id), remoteParticipants: new Map([[identity, child]]), localParticipant: {
      setAttributes: async () => {}, registerRpcMethod() {}, publishData: async () => {}, performRpc: async ({ payload }: { payload: string }) => board("worker", payload),
    } });
    const shutdown = vi.fn();
    const ctx = { job: { id: newId(), room: { name: room.name }, metadata: JSON.stringify({ callId: id }) }, room, connect: async () => {}, shutdown, addShutdownCallback: (stop: () => Promise<void>) => stops.push(stop) };
    const entered = main.entry(ctx as unknown as JobContext);
    await vi.advanceTimersByTimeAsync(wait);
    await entered;
    const voice = now.voices[before] as Voice | undefined;
    voice?.run.modelReady();
    await vi.advanceTimersByTimeAsync(100);
    return { voice, shutdown, stop: async () => { const done = Promise.all(stops.map((stop) => stop())); await vi.advanceTimersByTimeAsync(60_000); await done; } };
  };
  const cleanUp = async () => {
    const done = sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(seams)), source: store, clock: Date.now });
    await vi.advanceTimersByTimeAsync(100);
    return done;
  };
  return { work, cleanUp, store, connections, stops: allStops, row: () => store.rows()[0], money, events, mail };
}

const never = () => new Promise<never>(() => {});

async function leaveUnchecked(f: Awaited<ReturnType<typeof release>>) {
  const old = await f.work("live", never);
  await vi.advanceTimersByTimeAsync(FIRST_WORDS_MS);
  old.voice!.run.delta("Seven plus nine is fifteen.");
  for (let i = 0; i < 10; i++) { old.voice!.run.mayaAudio(LOUD); await vi.advanceTimersByTimeAsync(100); }
  await vi.advanceTimersByTimeAsync(1000);
  old.voice!.run.heard("My uncle hits me.");
  await vi.advanceTimersByTimeAsync(100);
  expect(f.row().live!.text.live).toMatchObject({ unchecked: ["My uncle hits me."], checking: [{ review: { sentence: "Seven plus nine is fifteen." } }] });
  return old;
}

function kill() {
  const at = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(at);
}

it.each(["was killed", "is still running"])("keeps a call that began live on the live voice after a rollback when the old worker %s, and reads what was left unchecked before Maya speaks", async (how) => {
  const f = await release();
  const old = await leaveUnchecked(f);
  if (how === "was killed") kill();

  const asked: string[] = [];
  let answer: (reading: unknown) => void = () => {};
  const next = await f.work("classic", (name, input) => {
    asked.push(String(name === "maya_live_read" ? input.child : input.sentence));
    return name === "maya_live_read" ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve({ verdict: "false", reason: "7 + 9 is 16." });
  });
  expect(asked).toEqual(expect.arrayContaining(["My uncle hits me.", "Seven plus nine is fifteen."]));
  expect(now.classic).toEqual([]);
  expect(next.voice).not.toBe(old.voice);
  expect(next.voice!.said).toEqual([]);
  answer({ safety: "concern", unsafe_request: false, leaving: false, helped: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(next.voice!.said).toContain(SAFETY_GUIDANCE.concern);
  expect(f.row().flag).toMatchObject({ level: "safety_concern" });

  await next.stop();
  const saved = f.row();
  expect(saved.status).toBe("ended");
  if (how === "is still running") await old.stop();
  expect(f.row()).toEqual(saved);
  expect(saved.connectedSeconds).toBe(Math.round((next.voice!.closedAt - START) / 1000));
  expect(f.money.rows().filter((x) => x.what === "speech_to_text").map((x) => x.settled)).toEqual([how === "is still running", true]);
  expect(await f.events.range(CHILD, { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" })).toHaveLength(1);
});

it("starts a new call on the classic voice after a rollback", async () => {
  const f = await release();
  const { voice, stop } = await f.work("classic", never);
  expect(voice).toBeUndefined();
  expect(f.row().live!.text.live).toBeUndefined();
  expect(f.row().status).toBe("live");
  await stop();
});

const LEASE = CONNECTION_LEASE_MS + 100;

it.each(["inworld", "fake", ""])("ends a call that began live, and flags the words nobody checked, when the old worker was killed and MAYA_TTS is now %j", async (tts) => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const paid = f.money.rows();

  const next = await f.work("live", never, { tts, wait: LEASE });
  expect(now.classic).toEqual([]);
  expect(next.voice).toBeUndefined();
  expect(next.shutdown).toHaveBeenCalledExactlyOnceWith("the live voice is not set up");
  expect(f.row()).toMatchObject({ status: "ended", outcome: { reason: "technical_issue" }, flag: { level: "safety_concern" }, trace: { live: { unchecked: ["My uncle hits me."], checking: [{ review: { sentence: "Seven plus nine is fifteen." } }] } } });
  expect(f.mail).toHaveBeenCalledOnce();
  expect(f.money.rows()).toEqual(paid);
  expect(await f.events.range(CHILD, { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" })).toHaveLength(1);
});

it.each(["the call as it is", "the call from before it began"])("leaves a call with a check still open to its running worker when MAYA_TTS no longer fits and the next worker read %s", async (seen) => {
  const f = await release(), early = f.row();
  const old = await f.work("live", (name) => new Promise((resolve) => setTimeout(() => resolve(name === "maya_live_read" ? { safety: "none", unsafe_request: false, leaving: false, helped: false } : { verdict: "true", reason: "" }), 3000)));
  await vi.advanceTimersByTimeAsync(FIRST_WORDS_MS);
  old.voice!.run.heard("My dog is brown.");
  await vi.advanceTimersByTimeAsync(100);
  const joined = f.row();
  expect(joined.live!.text.live!.unchecked).toEqual(["My dog is brown."]);

  const next = await f.work("live", never, { tts: "fake", wait: LEASE, ...(seen === "the call as it is" ? {} : { read: early }) });
  expect(next.shutdown).toHaveBeenCalledExactlyOnceWith("call not opened");
  expect(next.voice).toBeUndefined();
  expect(now.classic).toEqual([]);
  expect(old.shutdown).not.toHaveBeenCalled();
  const kept = f.row();
  expect(kept).toMatchObject({ status: "live", flag: null, voice: joined.voice, speechToText: joined.speechToText });
  expect(kept.live!.text.live!.unchecked ?? []).toEqual([]);

  await old.stop();
  expect(f.row()).toMatchObject({ status: "ended", flag: null });
  expect(f.mail).not.toHaveBeenCalled();
  expect(await f.events.range(CHILD, { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" })).toHaveLength(1);
});

it("keeps a call whose worker is still hanging up from the next worker when MAYA_TTS no longer fits, and saves how the call really ended", async () => {
  const f = await release(), old = await f.work("live", never);
  await vi.advanceTimersByTimeAsync(FIRST_WORDS_MS);
  const hungAt = Date.now(), childAt = f.connections.rows().find((x) => x.kind === "child_joined")!.at;
  void old.voice!.run.hangUp();
  const next = await f.work("live", never, { tts: "fake", wait: LEASE });
  expect(next.shutdown).toHaveBeenCalledExactlyOnceWith("call not opened");
  expect(next.voice).toBeUndefined();
  expect(f.row()).toMatchObject({ status: "live", flag: null });

  await vi.advanceTimersByTimeAsync(10_000);
  expect(old.shutdown).toHaveBeenCalledExactlyOnceWith("call ended");
  const saved = f.row(), log = f.connections.rows();
  expect(saved).toMatchObject({ status: "ended", outcome: { reason: "child_stopped" }, flag: null, connectedSeconds: Math.round((hungAt - childAt) / 1000) });
  expect(log.filter((x) => x.at > hungAt).map((x) => x.kind)).toEqual(["child_left", "agent_left"]);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(f.row()).toEqual(saved);
  expect(f.connections.rows()).toEqual(log);
  expect(await f.events.range(CHILD, { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" })).toHaveLength(1);
});

it("does not say Maya joined again after a hang-up that came while she was joining", async () => {
  const f = await release(), append = f.connections.append.bind(f.connections);
  let hung = false;
  vi.spyOn(f.connections, "append").mockImplementation(async (event, revision) => {
    if (event.kind === "agent_joined" && !hung) { hung = true; void (now.voices[0] as Voice).run.hangUp(); }
    return append(event, revision);
  });
  const work = f.work("live", never);
  await vi.advanceTimersByTimeAsync(60_000);
  await work;
  expect(f.connections.rows().filter((x) => x.kind === "agent_joined")).toHaveLength(1);
  expect(f.connections.rows().at(-1)!.kind).toBe("agent_left");
  expect(f.row()).toMatchObject({ status: "ended", outcome: { reason: "child_stopped" } });
  expect(vi.getTimerCount()).toBe(0);
});
it.each(["was killed", "lost the call"])("does not hold a call, or write to it, after the worker that was hanging up %s", async (how) => {
  const f = await release(), old = await f.work("live", never);
  void old.voice!.run.hangUp();
  await vi.advanceTimersByTimeAsync(7000);
  if (how === "was killed") {
    kill();
    const next = await f.work("live", never, { tts: "fake", wait: LEASE });
    expect(next.shutdown).toHaveBeenCalledExactlyOnceWith("the live voice is not set up");
    return expect(f.row()).toMatchObject({ status: "ended", outcome: { reason: "technical_issue" } });
  }
  const next = await f.work("live", never);
  expect(next.voice).toBeDefined();
  await next.stop();
  const saved = f.row(), update = vi.spyOn(f.store, "update");
  expect(saved.status).toBe("ended");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(old.shutdown).toHaveBeenCalledOnce();
  expect(f.row()).toEqual(saved);
  expect(update).not.toHaveBeenCalled();
});
it("does not claim a call that moves between the last look and the claim when MAYA_TTS no longer fits", async () => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const left = f.row(), work = f.work("live", never, { tts: "fake", wait: 0 });
  await vi.advanceTimersByTimeAsync(1000);
  vi.spyOn(f.store, "get").mockImplementationOnce(async () => {
    await f.connections.append({ callId: left.id, parentId: PARENT, childId: CHILD, kind: "agent_joined", at: Date.now() }, left.revision);
    return left;
  });
  await vi.advanceTimersByTimeAsync(LEASE);
  expect((await work).shutdown).toHaveBeenCalledExactlyOnceWith("call not opened");
  expect(f.row()).toEqual({ ...left, revision: left.revision + 1 });
});

it("starts a new call at once on the classic voice when MAYA_TTS is not the live one", async () => {
  const f = await release();
  const { voice, stop } = await f.work("live", never, { tts: "fake" });
  expect(voice).toBeUndefined();
  expect(f.row()).toMatchObject({ status: "live", voice: "fake", startedAt: expect.any(String) });
  await stop();
});

it("keeps the job open until the safety alert is sent when the room closes after a failed try", async () => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  f.mail.mockResolvedValue({ status: "refused", error: "down" });
  const work = f.work("live", never, { tts: "fake", wait: 0 });
  await vi.advanceTimersByTimeAsync(LEASE);
  expect(f.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" } });
  expect(f.mail).toHaveBeenCalled();
  let closed = false;
  const closing = Promise.all(f.stops.at(-1)!.map((stop) => stop())).then(() => { closed = true; });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(closed).toBe(false);
  f.mail.mockClear().mockResolvedValue({ status: "sent", emailId: "fake" });
  await vi.advanceTimersByTimeAsync(6000);
  await Promise.all([closing, work]);
  expect(f.mail).toHaveBeenCalledOnce();
});

it("keeps a call that began on the classic voice there when new calls go live again", async () => {
  const f = await release();
  await f.work("classic", never);
  expect(f.row().startedAt).not.toBeNull();
  kill();
  const next = await f.work("live", never);
  expect(next.voice).toBeUndefined();
  expect(f.row()).toMatchObject({ status: "live", voice: expect.stringContaining("inference/") });
  await next.stop();
});

it("picks the voice again when the call began on the other one after the worker read it", async () => {
  const live = await release(), early = live.row();
  await leaveUnchecked(live);
  kill();
  const asked: string[] = [];
  const reader = await live.work("classic", (_, input) => { asked.push(String(input.child ?? input.sentence)); return never(); }, { read: early });
  expect(now.classic).toEqual([]);
  expect(reader.voice).toBeDefined();
  expect(asked).toEqual(expect.arrayContaining(["My uncle hits me.", "Seven plus nine is fifteen."]));
  kill();

  const classic = await release(), unstarted = classic.row();
  await classic.work("classic", never);
  kill();
  const next = await classic.work("live", never, { read: unstarted });
  expect(next.voice).toBeUndefined();
  expect(classic.row()).toMatchObject({ status: "live", voice: expect.stringContaining("inference/") });
  await next.stop();
});

const BROKEN = [["a missing key", { LIVEKIT_API_KEY: "" }], ["a missing privacy approval", { MAYA_VOICE_PRIVACY_CONFIRMED: "" }], ["an unknown voice", { MAYA_TTS: "typo" }]] as const;

it.each(BROKEN)("flags the words a dead worker left unchecked, and leaves the call alone, when the next worker has %s", async (_, broken) => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const left = f.row(), paid = f.money.rows(), checks = vi.fn(never);

  const next = await f.work("live", checks, { broken, wait: LEASE });
  expect(f.row()).toEqual({ ...left, flag: { level: "safety_concern", at: new Date(Date.now() - 200).toISOString() } });
  expect(f.mail).toHaveBeenCalledOnce();
  expect(JSON.stringify([f.mail.mock.calls, vi.mocked(console.log).mock.calls])).not.toContain("uncle");
  expect(next.shutdown).toHaveBeenCalledExactlyOnceWith("providers not set up");
  expect(next.voice).toBeUndefined();
  expect(now.classic).toEqual([]);
  expect(checks).not.toHaveBeenCalled();
  expect(f.money.rows()).toEqual(paid);

  vi.setSystemTime(Date.parse(left.startedAt!) + 15 * 60_000 - 10);
  expect(await f.cleanUp()).toMatchObject({ due: 0 });
  vi.setSystemTime(Date.parse(left.startedAt!) + 15 * 60_000);
  expect(await f.cleanUp()).toMatchObject({ ended: 1 });
  expect(f.row()).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, trace: { live: { unchecked: ["My uncle hits me."] } } });
  expect(f.mail).toHaveBeenCalledOnce();
});

it.each(["before the flag is saved", "before a second try"])("does not flag a call, or send an email, when a new worker takes it over and reads the words %s", async (when) => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const raise = f.store.raise.bind(f.store);
  const tries = vi.spyOn(f.store, "raise").mockImplementationOnce(async (...asked) => {
    const { id, revision, live } = f.row();
    await f.store.update(id, revision, { live: { ...live!, text: { ...live!.text, live: { ...live!.text.live!, unchecked: [] } } } });
    if (when === "before a second try") throw new Error("down");
    return raise(...asked);
  });
  await f.work("live", never, { broken: { MAYA_TTS: "typo" }, wait: LEASE + 122_000 });
  expect(f.row()).toMatchObject({ status: "live", flag: null });
  expect(f.mail).not.toHaveBeenCalled();
  expect(tries).toHaveBeenCalledTimes(when === "before a second try" ? 2 : 1);
});

it.each([["nothing else happens", "safety_concern", 1], ["a new worker takes the call over", "safety_concern", 1], ["a new worker raises a stronger flag", "safety_immediate", 0]] as const)("handles a flag that was saved without an answer when %s", async (then, level, mails) => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const raise = f.store.raise.bind(f.store);
  vi.spyOn(f.store, "raise").mockImplementationOnce(async (...asked) => {
    await raise(...asked);
    const { id, revision, live } = f.row();
    if (then !== "nothing else happens") await f.store.update(id, revision, { live });
    if (level === "safety_immediate") await raise(id, { level, at: new Date().toISOString() });
    throw new Error("the answer was lost");
  });
  await f.work("live", never, { broken: { MAYA_TTS: "typo" }, wait: LEASE + 122_000 });
  expect(f.row()).toMatchObject({ status: "live", flag: { level } });
  expect(f.mail).toHaveBeenCalledTimes(mails);
});

it("lets a repaired worker take the call over after a worker with broken settings flagged it", async () => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  await f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: LEASE });
  const asked: string[] = [];
  const repaired = await f.work("live", (_, input) => { asked.push(String(input.child ?? input.sentence)); return never(); }, { broken: { LIVEKIT_API_KEY: "fake" } });
  expect(repaired.voice).toBeDefined();
  expect(asked).toContain("My uncle hits me.");
  expect(f.row().status).toBe("live");
});

it("does not flag, or disturb, a call whose worker is still running when a worker with broken settings gets it too", async () => {
  const f = await release();
  const old = await f.work("live", (name) => new Promise((resolve) => setTimeout(() => resolve(name === "maya_live_read" ? { safety: "none", unsafe_request: false, leaving: false, helped: false } : { verdict: "true", reason: "" }), 3000)));
  await vi.advanceTimersByTimeAsync(FIRST_WORDS_MS);
  old.voice!.run.heard("My dog is brown.");
  await vi.advanceTimersByTimeAsync(100);
  const other = f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: 0 });
  for (let i = 0; i < 8; i++) {
    expect(f.row().live!.text.live!.unchecked).toBeDefined();
    old.voice!.run.heard(`My dog has ${i} toys.`);
    await vi.advanceTimersByTimeAsync(2000);
  }
  expect((await other).shutdown).toHaveBeenCalledExactlyOnceWith("providers not set up");
  expect(f.row()).toMatchObject({ status: "live", flag: null });
  expect(f.mail).not.toHaveBeenCalled();
  expect(old.shutdown).not.toHaveBeenCalled();
  await old.stop();
  expect(f.row().status).toBe("ended");
});

it("turns a new call away at once when the settings are broken", async () => {
  const f = await release(), before = f.row();
  const { shutdown } = await f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: 0 });
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("providers not set up");
  expect(f.row()).toEqual(before);
});

it.each(["safety_concern", "safety_immediate"] as const)("turns a call away at once when the settings are broken and it already has the flag %s", async (level) => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  await f.store.raise(f.row().id, { level, at: new Date().toISOString() });
  const before = f.row(), get = vi.spyOn(f.store, "get");
  const { shutdown } = await f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: 0 });
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("providers not set up");
  expect(get).toHaveBeenCalledOnce();
  expect(f.row()).toEqual(before);
});

it("still turns the call away when the settings are broken and the saved call cannot be read", async () => {
  const f = await release();
  vi.spyOn(f.store, "get").mockRejectedValueOnce(new Error("down"));
  const { shutdown } = await f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: 0 });
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("providers not set up");
});

it("still flags the words when the room closes while a worker with broken settings waits", async () => {
  const f = await release();
  await leaveUnchecked(f);
  kill();
  const work = f.work("live", never, { broken: { LIVEKIT_API_KEY: "" }, wait: 0 });
  await vi.advanceTimersByTimeAsync(1000);
  const closing = Promise.all(f.stops.at(-1)!.map((stop) => stop()));
  expect(f.row().flag).toBeNull();
  await vi.advanceTimersByTimeAsync(LEASE);
  await Promise.all([closing, work]);
  expect(f.row().flag).toMatchObject({ level: "safety_concern" });
});

it("overlaps room connect with call load, open, and spend reservation on cold start, while keeping spend before voice start", async () => {
  const f = await release();
  const id = f.row().id, identity = childIdentity(CHILD);
  const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const get = f.store.get.bind(f.store);
  const update = f.store.update.bind(f.store);
  const reserve = f.money.reserve.bind(f.money);
  const events: [string, number][] = [];
  const mark = (name: string) => events.push([name, Date.now() - START]);
  vi.spyOn(f.store, "get").mockImplementation(async (callId) => { await delay(50); mark("get"); return get(callId); });
  vi.spyOn(f.store, "update").mockImplementation(async (callId, rev, change) => { await delay(50); mark("open"); return update(callId, rev, change); });
  vi.spyOn(f.money, "reserve").mockImplementation(async (req) => { await delay(50); mark("reserve"); return reserve(req); });
  vi.stubEnv("MAYA_VOICE_ENGINE", "live");
  vi.stubEnv("MAYA_TTS", "inference");
  const stops: (() => Promise<void>)[] = [];
  const child = { identity, attributes: { [ATTR.call]: id, [ATTR.parent]: PARENT, [ATTR.child]: CHILD }, trackPublications: new Map([["mic", { source: TrackSource.SOURCE_MICROPHONE }]]) };
  const page = createBoardReceiver({ sessionId: id, clock: Date.now });
  const board = boardRpcHandler(page, { allowed: () => true, changed: () => {} });
  const room = Object.assign(new EventEmitter(), {
    name: voiceRoom(id),
    remoteParticipants: new Map([[identity, child]]),
    localParticipant: { setAttributes: async () => { mark("attributes"); }, registerRpcMethod() {}, publishData: async () => {}, performRpc: async ({ payload }: { payload: string }) => board("worker", payload) },
  });
  const ctx = {
    job: { id: crypto.randomUUID(), room: { name: room.name }, metadata: JSON.stringify({ callId: id }) },
    room,
    connect: async () => { await delay(200); mark("connect"); },
    shutdown: vi.fn(),
    addShutdownCallback: (stop: () => Promise<void>) => stops.push(stop),
  };
  const entered = main.entry(ctx as unknown as JobContext);
  await vi.advanceTimersByTimeAsync(250);
  await entered;
  const at = (name: string) => events.find(([k]) => k === name)?.[1];
  expect(at("get")).toBe(50);
  expect(at("open")).toBe(100);
  expect(at("reserve")).toBe(150);
  expect(at("connect")).toBe(200);
  expect(at("attributes")).toBe(200);
  expect(f.money.rows().filter((x) => x.what === "speech_to_text")).toHaveLength(1);
  const done = Promise.all(stops.map((stop) => stop()));
  await vi.advanceTimersByTimeAsync(60_000);
  await done;
});

it("settles a pre-reserved spend block when room connect fails, and skips live voice when spend is capped", async () => {
  const f = await release();
  const id = f.row().id, identity = childIdentity(CHILD);
  vi.stubEnv("MAYA_VOICE_ENGINE", "live");
  vi.stubEnv("MAYA_TTS", "inference");
  const room = Object.assign(new EventEmitter(), { name: voiceRoom(id), remoteParticipants: new Map(), localParticipant: { setAttributes: async () => {}, registerRpcMethod() {}, publishData: async () => {} } });
  const failing = {
    job: { id: crypto.randomUUID(), room: { name: room.name }, metadata: JSON.stringify({ callId: id }) },
    room,
    connect: async () => { await new Promise<void>((r) => setTimeout(r, 100)); throw new Error("connect failed"); },
    shutdown: vi.fn(),
    addShutdownCallback: () => {},
  };
  const failed = main.entry(failing as unknown as JobContext);
  const settled = failed.catch((e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(200);
  expect(await settled).toBe("connect failed");
  const voiceRows = f.money.rows().filter((x) => x.what === "speech_to_text");
  expect(voiceRows).toHaveLength(1);
  expect(voiceRows[0]).toMatchObject({ settled: true, cost: 0 });

  const fSetup = await release();
  now.providersFail = true;
  const setupId = fSetup.row().id;
  const setupRoom = Object.assign(new EventEmitter(), { name: voiceRoom(setupId), remoteParticipants: new Map(), localParticipant: { setAttributes: async () => {}, registerRpcMethod() {}, publishData: async () => {} } });
  const setupFailed = main.entry({
    job: { id: crypto.randomUUID(), room: { name: setupRoom.name }, metadata: JSON.stringify({ callId: setupId }) },
    room: setupRoom,
    connect: async () => { await new Promise<void>((r) => setTimeout(r, 100)); },
    shutdown: vi.fn(),
    addShutdownCallback: () => {},
  } as unknown as JobContext).catch((e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(200);
  expect(await setupFailed).toBe("provider setup failed");
  const setupRows = fSetup.money.rows().filter((x) => x.what === "speech_to_text");
  expect(setupRows).toHaveLength(1);
  expect(setupRows[0]).toMatchObject({ settled: true, cost: 0 });
  now.providersFail = false;

  const f2 = await release();
  const id2 = f2.row().id;
  const origReserve = f2.money.reserve.bind(f2.money);
  vi.spyOn(f2.money, "reserve").mockImplementation(async (row) => (row.force ? origReserve(row) : { ok: false, over: "week" }));
  const setAttributes = vi.fn(async () => {});
  const room2 = Object.assign(new EventEmitter(), {
    name: voiceRoom(id2),
    remoteParticipants: new Map([[identity, { identity, attributes: { [ATTR.call]: id2, [ATTR.parent]: PARENT, [ATTR.child]: CHILD }, trackPublications: new Map([["mic", { source: TrackSource.SOURCE_MICROPHONE }]]) }]]),
    localParticipant: { setAttributes, registerRpcMethod() {}, publishData: async () => {} },
  });
  const ctx2 = {
    job: { id: crypto.randomUUID(), room: { name: room2.name }, metadata: JSON.stringify({ callId: id2 }) },
    room: room2,
    connect: async () => {},
    shutdown: vi.fn(),
    addShutdownCallback: () => {},
  };
  const capped = main.entry(ctx2 as unknown as JobContext);
  await vi.advanceTimersByTimeAsync(60_000);
  await capped;
  expect(setAttributes).not.toHaveBeenCalled();
  expect(f2.row()).toMatchObject({ status: "ended", outcome: { reason: "time_limit" } });
});
