import { EventEmitter } from "node:events";
import { initializeLogger, type JobContext } from "@livekit/agents";
import { TrackSource } from "@livekit/rtc-node";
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
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { callSpend, createSpendLedger, spendConfig } from "@/lib/maya-spend";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { ATTR, childIdentity, voiceRoom } from "@/lib/maya-voice";
import type { LiveCallRun } from "./live";
import { FIRST_WORDS_MS } from "./live-times";

const now = vi.hoisted(() => ({ seams: null as unknown, store: null as unknown, checks: null as unknown, voices: [] as unknown[], classic: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: "Leah" } }) }) }) }) }) }) }));
vi.mock("@/lib/maya-call-store", () => ({ mayaCallStore: () => now.store }));
vi.mock("@/lib/maya-call-seams", () => ({ callSeams: () => now.seams }));
vi.mock("./live-service", () => ({ livekitService: () => ({ voice: () => ({}), checks: now.checks, math: now.checks }) }));
vi.mock("./providers", () => ({ makeProviders: async () => ({ stt: { provider: "fake" }, tts: { provider: "fake", prewarm() {} }, fake: true, fakeSpeech: null, patience: null }) }));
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
type Voice = { run: LiveCallRun; said: string[]; closedAt: number };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: START });
  now.voices.length = now.classic.length = 0;
  for (const [name, value] of Object.entries({ SUPABASE_URL: "https://fake.invalid", SUPABASE_SECRET_KEY: "fake", LIVEKIT_API_KEY: "fake", LIVEKIT_API_SECRET: "fake", MAYA_STT: "inference", MAYA_TTS: "inference", INWORLD_API_KEY: "fake", MAYA_VOICE: "fake", MAYA_VOICE_PRIVACY_CONFIRMED: "livekit-inference-zdr,inworld-retention,child-use-approved" })) vi.stubEnv(name, value);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { globalThis.fetch = systemFetch; vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function release() {
  const store = memoryCallStore({ testFamilies: [PARENT], clock: Date.now }), connections = memoryConnectionLog(store, Date.now), money = memorySpendStore({ clock: Date.now });
  const events = memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] });
  const newId = () => crypto.randomUUID();
  const mail = vi.fn(async () => ({ status: "sent" as const, emailId: "fake" }));
  const seams: CallSeams = {
    store, connections, history: memoryWordingHistoryStore(), events: learningEvents(events), rebuild: async () => true, model: () => ({ ...ruleMayaModel(), output: 3 as const }), isTestFamily: async () => true,
    alerts: callAlerts({ ledger: memoryAlertLedger(), to: "team@example.invalid", origin: "https://fake.invalid", transport: { send: mail } }),
    spend: callSpend(createSpendLedger({ store: money, clock: Date.now, config: spendConfig({}), zone: async () => "America/Toronto" }), { clock: Date.now, newId }), clock: Date.now, newId, seed: () => 42,
  };
  Object.assign(now, { seams, store });
  const made = await mayaCalls(seams).startVoice({ kind: "admin_test", startedBy: null, parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG });
  if (!made.ok) throw new Error(made.error);
  const { id } = made.view, identity = childIdentity(CHILD), page = createBoardReceiver({ sessionId: id, clock: Date.now });
  const work = async (engine: "live" | "classic", checks: (name: string, asked: Record<string, unknown>) => Promise<unknown>, { tts = "inference", read }: { tts?: string; read?: CallRecord } = {}) => {
    vi.stubEnv("MAYA_VOICE_ENGINE", engine);
    vi.stubEnv("MAYA_TTS", tts);
    if (read) vi.spyOn(store, "get").mockResolvedValueOnce(read);
    const before = now.voices.length;
    now.checks = { model: "check", json: ({ name, content }: { name: string; content: { text: string }[] }) => checks(name, JSON.parse(content[0].text)) };
    const stops: (() => Promise<void>)[] = [];
    const board = boardRpcHandler(page, { allowed: () => true, changed: () => {} });
    const child = { identity, attributes: { [ATTR.call]: id, [ATTR.parent]: PARENT, [ATTR.child]: CHILD }, trackPublications: new Map([["mic", { source: TrackSource.SOURCE_MICROPHONE }]]) };
    const room = Object.assign(new EventEmitter(), { name: voiceRoom(id), remoteParticipants: new Map([[identity, child]]), localParticipant: {
      setAttributes: async () => {}, registerRpcMethod() {}, publishData: async () => {}, performRpc: async ({ payload }: { payload: string }) => board("worker", payload),
    } });
    const shutdown = vi.fn();
    const ctx = { job: { id: newId(), room: { name: room.name }, metadata: JSON.stringify({ callId: id }) }, room, connect: async () => {}, shutdown, addShutdownCallback: (stop: () => Promise<void>) => stops.push(stop) };
    const entered = main.entry(ctx as unknown as JobContext);
    await vi.advanceTimersByTimeAsync(100);
    await entered;
    const voice = now.voices[before] as Voice | undefined;
    voice?.run.modelReady();
    await vi.advanceTimersByTimeAsync(100);
    return { voice, shutdown, stop: async () => { const done = Promise.all(stops.map((stop) => stop())); await vi.advanceTimersByTimeAsync(60_000); await done; } };
  };
  return { work, row: () => store.rows()[0], money, events, mail };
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

it.each([["was killed", "inworld"], ["was killed", "fake"], ["is still running", "fake"]])("ends a call that began live, and flags the words nobody checked, when the old worker %s and MAYA_TTS is now %s", async (how, tts) => {
  const f = await release();
  const old = await leaveUnchecked(f);
  if (how === "was killed") kill();
  const paid = f.money.rows();

  const next = await f.work("live", never, { tts });
  expect(now.classic).toEqual([]);
  expect(next.voice).toBeUndefined();
  expect(next.shutdown).toHaveBeenCalledOnce();
  const saved = f.row();
  expect(saved).toMatchObject({ status: "ended", outcome: { reason: "technical_issue" }, flag: { level: "safety_concern" }, trace: { live: { unchecked: ["My uncle hits me."], checking: [{ review: { sentence: "Seven plus nine is fifteen." } }] } } });
  expect(f.mail).toHaveBeenCalledOnce();
  expect(f.money.rows()).toEqual(paid);

  if (how === "is still running") await old.stop();
  expect(f.row()).toMatchObject({ status: "ended", revision: saved.revision, flag: saved.flag, connectedSeconds: saved.connectedSeconds });
  expect(await f.events.range(CHILD, { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" })).toHaveLength(1);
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
