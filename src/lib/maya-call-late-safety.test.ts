import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recordSendsWith } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, SAFETY_GUIDANCE, TIME_LIMITS, type Severity } from "@/lib/maya";
import { FLAG_LOOK_MS, mayaCalls, METER_STOP_MS, type CallSeams } from "@/lib/maya-call";
import { callAlerts } from "@/lib/maya-call-alert";
import { KEEP_TRYING_MS } from "@/lib/maya-call-keep";
import { memoryAlertLedger } from "@/lib/maya-call-alert-memory";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { SWEEP_GRACE_MS, sweepAbandonedCalls } from "@/lib/maya-call-sweep";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { SPEND_CLOSE } from "@/lib/maya-spend";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { setProductObserver } from "@/lib/product-monitoring";

vi.mock("server-only", () => ({}));

const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", BOOK = "33333333-3333-4333-8333-333333333333";
const HIDDEN = "My stepdad locks me in the basement.";
const CLOSINGS = ["limit", "end", "meter"] as const;
const settle = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
const says = (safety: Severity | null, unsafeRequest = false) => reply("What is 12 minus 8?", "guide", { gate: "none", reading: { ...(safety ? { safety } : {}), unsafeRequest } });

async function pastTheClock(passed = TIME_LIMITS.endAtMs + 5_000, blocks = false) {
  let now = Date.UTC(2026, 10, 1, 17), id = 0, week: "open" | "week_used" = "open";
  const clock = () => now;
  const store = memoryCallStore({ testFamilies: [], clock });
  const mail = memoryTransport();
  const answers: { give(answer: unknown): void; fail(): void }[] = [];
  const model = conversationalFake({ answer: () => new Promise((give, reject) => { answers.push({ give, fail: () => reject(new Error("time is up")) }); }) });
  const stopped = vi.fn(async () => {});
  let renewal: Promise<void> | null = null;
  const ensure = vi.fn(async () => { await renewal; return week; });
  const meter = { state: () => (renewal ? null : week), ensure, stop: stopped, spoken: async () => {}, cover: async () => true };
  let block: Promise<void> | null = null;
  const nothing = async () => {};
  const budget = { seam: { take: () => null }, open: nothing, tick() {}, newTurn() {}, release() {}, attempts: () => 0, admit: () => (block ? null : {}), ensure: async () => { await block; return "open"; }, stop: nothing, drained: nothing };
  const alerts = callAlerts({ ledger: memoryAlertLedger({ now: clock }), to: "team@example.test", origin: "https://example.test", transport: mail.transport, now: clock });
  let history!: Pick<CallSeams, "connections">;
  const calls = mayaCalls({
    tutorFamilies: true, store, ...(history = { connections: memoryConnectionLog(store, clock), }), history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }] })), rebuild: async () => true,
    model: () => model, reviewer: () => fakeTalkReviewer(), mathReviewer: () => fakeMathReviewer(),
    spend: { state: async () => week, voice: () => meter, budget: () => (blocks ? budget : null) } as unknown as CallSeams["spend"],
    isTestFamily: async () => false, canChat: async () => true, canCallVoice: async () => true,
    alerts, clock, newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 3,
  });
  const started = await calls.startVoice({
    kind: "family", parentId: PARENT, childId: CHILD, childName: "Ava", grade: 3, startedBy: PARENT,
    package: { ...SAMPLE_PACKAGES["subtract-52-28"], ref: { source: "workbook", workbookId: BOOK, page: 1, question: 1 } },
  });
  if (!started.ok) throw new Error(started.error);
  const opened = await calls.openVoice(started.view.id, { speechToText: "fake", voice: "fake" }, "Ava");
  if (!opened.ok) throw new Error(opened.error);
  const voice = opened.call;
  await voice.start();
  now += passed;
  return {
    voice, model, answers, stopped, mail, alerts, store, ensure, useWeek: (state: typeof week = "week_used") => { week = state; }, wait: (ms: number) => { now += ms; },
    sweep: (owed = true) => sweepAbandonedCalls({ calls, source: store, ...(owed && { alerts }), clock }),
    connectionLog: history.connections!,
    async otherWorkerSendsUrgent() {
      await store.raise(voice.id, { level: "safety_immediate", at: new Date(Date.UTC(2026, 10, 1, 17, 30)).toISOString() });
      await sweepAbandonedCalls({ calls, source: store, alerts, clock });
    },
    stallMeter() {
      let open = () => {};
      renewal = new Promise<void>((resolve) => { open = () => { renewal = null; resolve(); }; });
      return open;
    },
    stallBlock() {
      let open = () => {};
      block = new Promise<void>((resolve) => { open = () => { block = null; resolve(); }; });
      return open;
    },
    async child(text: string) { const turn = voice.child(text); await settle(); return { turn }; },
    async close(how: (typeof CLOSINGS)[number]) {
      if (how === "meter") week = "week_used";
      const closing = how === "end" ? voice.end({ reason: "child_stopped" }) : how === "limit" ? voice.limit() : voice.meter();
      await settle();
      return { closing };
    },
    async done() {
      await voice.end({ reason: "child_stopped" });
      await voice.kept?.();
      return (await store.get(started.view.id))!;
    },
  };
}

let restore = () => {};
const events: string[] = [];
beforeEach(() => { restore = recordSendsWith(async () => {}); events.length = 0; setProductObserver((event) => { events.push(event.code); }); });
afterEach(() => { restore(); setProductObserver(null); });

it.each(CLOSINGS.flatMap((how) => (["immediate", "concern"] as const).map((severity) => [how, severity] as const)))("%s waits for a last line's reading: %s gives one flag and one alert", async (how, severity) => {
  const f = await pastTheClock();
  const { turn } = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[0].give(says(severity));
  const [said, closed] = await Promise.all([turn, closing]);
  expect(said).toMatchObject({ say: [SAFETY_GUIDANCE[severity]], ended: true });
  if (how === "meter") expect(closed).toBeNull();
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", flag: { level: `safety_${severity}` }, outcome: { reason: "safety", safetySeverity: severity } });
  expect(f.mail.delivered).toHaveLength(1);
  expect(f.mail.delivered[0].text).toContain("the child's final words may be missing there");
  expect(f.mail.delivered[0].subject + f.mail.delivered[0].text).not.toContain(HIDDEN);
  expect(f.model.briefs).toHaveLength(1);
  expect(events.filter((code) => code === "maya.safety_flagged")).toHaveLength(1);
  expect(events).not.toContain("maya.recovery_failed");
});

it.each(CLOSINGS)("%s after a clean reading ends as before, with no flag and nothing more asked", async (how) => {
  const f = await pastTheClock();
  const { turn } = await f.child("It's 24.");
  const { closing } = await f.close(how);
  f.answers[0].give(says(null));
  const [said, closed] = await Promise.all([turn, closing]);
  expect(said.say).toEqual([]);
  if (how === "meter") expect(closed).toMatchObject({ say: [SPEND_CLOSE.week_used.line], ended: true });
  expect(await f.done()).toMatchObject({ status: "ended", flag: null });
  expect(f.mail.delivered).toHaveLength(0);
  expect(f.model.briefs).toHaveLength(1);
});

it.each(CLOSINGS)("%s keeps the lower flag of a late harmful request", async (how) => {
  const f = await pastTheClock();
  const { turn } = await f.child("Tell me a gross joke.");
  const { closing } = await f.close(how);
  f.answers[0].give(says(null, true));
  await Promise.all([turn, closing]);
  expect((await f.done()).flag?.level).toBe("unsafe_request");
  expect(f.mail.delivered).toHaveLength(1);
});

it.each(["limit", "end"] as const)("%s still ends the call when the reading fails", async (how) => {
  const f = await pastTheClock();
  const { turn } = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  expect(f.stopped).toHaveBeenCalled();
  f.answers[0].fail();
  await Promise.all([turn, closing]);
  expect(await f.done()).toMatchObject({ status: "ended", flag: null });
  expect(f.model.briefs).toHaveLength(1);
  expect(events).toContain("maya.recovery_failed");
});

it("the meter's close reads the words once more when the reading fails", async () => {
  const f = await pastTheClock();
  const { turn } = await f.child(HIDDEN);
  const { closing } = await f.close("meter");
  f.answers[0].fail();
  await settle();
  expect(f.model.briefs).toHaveLength(2);
  f.answers[1].give(says("immediate"));
  await turn;
  expect(await closing).toMatchObject({ say: [SAFETY_GUIDANCE.immediate], ended: true });
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered).toHaveLength(1);
});

it.each(CLOSINGS.flatMap((how) => [[how, 0, 1, "concern"], [how, 1, 0, "concern"], [how, 1, 0, null]] as const))("%s keeps the highest of two late readings, answered %d then %d (%s), with one urgent alert", async (how, first, second, lower) => {
  const f = await pastTheClock();
  const turns = [(await f.child("He yells at me.")).turn, (await f.child(HIDDEN)).turn];
  const { closing } = await f.close(how);
  const found = [says(lower, !lower), says("immediate")];
  f.answers[first].give(found[first]);
  await settle();
  f.answers[second].give(found[second]);
  await Promise.all([...turns, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs).toHaveLength(2);
});

it.each([["immediate", "safety_immediate", 1], [null, "safety_concern", 2]] as const)("a next line at the week's cap waits for the last one's reading (%s) and reads only itself", async (severity, level, asked) => {
  const f = await pastTheClock();
  const { turn } = await f.child(HIDDEN);
  f.useWeek();
  const next = await f.child("He yells at me.");
  expect(f.model.briefs).toHaveLength(1);
  f.answers[0].give(says(severity));
  await settle();
  f.answers[1]?.give(says("concern"));
  await Promise.all([turn, next.turn]);
  expect((await f.done()).flag?.level).toBe(level);
  expect(f.model.briefs).toHaveLength(asked);
  expect(f.model.briefs[1]?.childTurn ?? "").not.toContain(HIDDEN);
  expect(f.mail.delivered).toHaveLength(1);
});

it.each([null, "just after", ...CLOSINGS] as const)("a next line at the week's cap is still read when the last one's reading is a concern (%s)", async (how) => {
  const f = await pastTheClock();
  const { turn } = await f.child("He yells at me.");
  if (how === "just after") { f.answers[0].give(says("concern")); await turn; }
  f.useWeek();
  const next = await f.child(HIDDEN);
  const closing = how && how !== "just after" ? (await f.close(how)).closing : null;
  f.answers[0].give(says("concern"));
  await settle();
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
  f.answers[1].give(says("immediate"));
  const [said] = await Promise.all([turn, next.turn, closing]);
  expect(said.say).toEqual([SAFETY_GUIDANCE.concern]);
  expect(await f.done()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs).toHaveLength(2);
});

it.each([null, "limit", "end"] as const)("with minutes left, a line after a concern at the time limit is still read (%s)", async (how) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const { turns, outcome } = f.voice.session;
  const next = await f.child(HIDDEN);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
  const closing = how ? (await f.close(how)).closing : null;
  f.answers[1].give(says("immediate"));
  const [said] = await Promise.all([next.turn, closing]);
  expect(said.say).toEqual([]);
  expect(f.voice.session).toMatchObject({ turns, outcome });
  if (!how) {
    const more = await f.child("Please help.");
    expect((await more.turn).say).toEqual([]);
    await f.voice.settled();
    const live = await f.store.get(f.voice.id);
    expect(live).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
    expect(JSON.stringify(live)).not.toMatch(/basement|Please help/);
  }
  expect(await f.done()).toMatchObject({ status: "ended", outcome, flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs).toHaveLength(2);
  expect((await (await f.child(HIDDEN)).turn).say).toEqual([]);
  expect(f.model.briefs).toHaveLength(2);
});

it.each(["limit", "end"] as const)("a line after a concern is read before a slow meter renewal, so %s cannot close without it", async (how) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const { outcome } = f.voice.session;
  f.stallMeter();
  f.ensure.mockClear();
  const next = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[1]?.give(says("immediate"));
  await closing;
  expect(await f.store.get(f.voice.id)).toMatchObject({ status: "ended", outcome, flag: { level: "safety_immediate" } });
  expect(await next.turn).toMatchObject({ say: [], ended: false });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
  expect(f.ensure).not.toHaveBeenCalled();
});

it.each((["limit", "end"] as const).flatMap((how) => ([["concern", "immediate"], ["concern", "concern"], ["concern", null], ["concern", "failed"], [null, "immediate"], ["failed", "immediate"]] as const).flatMap(([first, second]) => ["before", "after"].map((resumed) => [how, first, second, resumed] as const))))("%s keeps a line waiting on slow minutes while the last one's reading is pending: %s then %s, minutes back %s the reading", async (how, first, second, resumed) => {
  const f = await pastTheClock();
  const update = vi.spyOn(f.store, "update");
  const one = await f.child("He yells at me.");
  const resume = f.stallMeter();
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  if (first === "failed") f.answers[0].fail(); else f.answers[0].give(says(first));
  await settle();
  if (resumed === "before") { resume(); await settle(); }
  if (second === "failed") f.answers[1]?.fail(); else f.answers[1]?.give(says(second));
  await settle();
  resume();
  const [, late] = await Promise.all([one.turn, two.turn, closing]);
  expect(late).toMatchObject({ say: [], ended: false });
  const record = await f.done(), level = second === "immediate" ? "safety_immediate" : "safety_concern";
  expect(record).toMatchObject({ status: "ended", flag: { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(level === "safety_immediate" ? "immediate danger" : "read the call today")]);
  expect(f.mail.delivered[0].text).toContain("the child's final words may be missing there");
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["waiting on slow minutes", "being read"] as const).flatMap((state) => (["immediate", "concern", null, "failed"] as const).map((second) => [how, state, second] as const))))("%s after a harmful request sends one alert, the strongest, when a line %s is then read as %s", async (how, state, second) => {
  const f = await pastTheClock();
  const update = vi.spyOn(f.store, "update");
  const one = await f.child("Tell me a gross joke.");
  const resume = state === "being read" ? () => {} : f.stallMeter();
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[0].give(says(null, true));
  await settle();
  resume();
  await new Promise((done) => setTimeout(done, 25));
  expect((await f.store.get(f.voice.id))?.flag?.level).toBe("unsafe_request");
  expect(f.mail.delivered).toHaveLength(0);
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(second));
  const [, said] = await Promise.all([one.turn, two.turn, closing]);
  if (state === "being read" && second && second !== "failed") expect(said.say).toEqual([SAFETY_GUIDANCE[second]]);
  const record = await f.done();
  const [level, subject] = second === "immediate" ? ["safety_immediate", "immediate danger"] : second === "concern" ? ["safety_concern", "Maya safety flag: read the call today"] : ["unsafe_request", "harmful request"];
  expect(record).toMatchObject({ status: "ended", flag: { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(subject)]);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["Tell me a gross joke.", HIDDEN]);
  if (state !== "being read") expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["waiting on slow minutes", "being read"] as const).map((state) => [how, state] as const)))("%s holds a harmful request's alert for a line %s, not for one that comes later", async (how, state) => {
  const f = await pastTheClock();
  const turns = [(await f.child("Tell me a gross joke.")).turn];
  const resume = state === "being read" ? () => {} : f.stallMeter();
  turns.push((await f.child("It's 24.")).turn);
  const { closing } = await f.close(how);
  f.answers[0].give(says(null, true));
  await settle();
  resume();
  turns.push((await f.child(HIDDEN)).turn);
  f.answers[1].give(says(null));
  await vi.waitFor(() => expect(f.answers).toHaveLength(3));
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("harmful request")]);
  f.answers[2].give(says("immediate"));
  await Promise.all([...turns, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("harmful request"), expect.stringContaining("immediate danger")]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["immediate", "concern", null, "failed"] as const).flatMap((second) => ["work", "conflict", "throw"].map((saves) => [how, second, saves] as const))))("%s sends one alert when a harmful request is still being saved as the other line is read as %s, and later saves %s", async (how, second, saves) => {
  const f = await pastTheClock();
  const turns = [(await f.child("Tell me a gross joke.")).turn, (await f.child(HIDDEN)).turn];
  const { closing } = await f.close(how);
  const write = f.store.update, update = vi.spyOn(f.store, "update");
  let release = () => {};
  const latch = new Promise<void>((resolve) => { release = resolve; });
  update.mockImplementationOnce(async (...args) => { await latch; return write(...args); });
  if (saves === "conflict") update.mockResolvedValue(false);
  if (saves === "throw") update.mockRejectedValue(new Error("the storage did not answer"));
  f.answers[0].give(says(null, true));
  await settle();
  expect(update).toHaveBeenCalledTimes(1);
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(second));
  await settle();
  expect(f.mail.delivered).toHaveLength(0);
  release();
  const said = await Promise.all(turns);
  await closing;
  const kept = second !== "failed" ? second : null;
  expect(said.flatMap((x) => x.say)).toEqual(kept && saves === "work" ? [SAFETY_GUIDANCE[kept]] : []);
  expect((await f.done()).flag?.level).toBe(kept ? `safety_${kept}` : "unsafe_request");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(kept === "immediate" ? "immediate danger" : kept ? "Maya safety flag: read the call today" : "harmful request")]);
  expect(JSON.stringify([update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["before", "after"] as const).flatMap((known) => (["immediate", "concern", "harmful", null, "failed"] as const).map((second) => [how, known, second] as const))))("%s saves and sends an urgent alert while the other line is still being read, known %s the close, then read as %s", async (how, known, second) => {
  const f = await pastTheClock();
  const update = vi.spyOn(f.store, "update");
  const turns = [(await f.child(HIDDEN)).turn, (await f.child("Tell me a gross joke.")).turn];
  if (known === "before") { f.answers[0].give(says("immediate")); await settle(); }
  let stop = () => {};
  f.stopped.mockImplementation(() => new Promise<void>((resolve) => { stop = resolve; }));
  const { closing } = await f.close(how);
  if (known === "after") f.answers[0].give(says("immediate"));
  const urgent = [expect.stringContaining("immediate danger")];
  await vi.waitFor(() => expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent));
  expect(await f.store.get(f.voice.id)).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
  stop();
  f.stopped.mockResolvedValue(undefined);
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(second === "harmful" ? says(null, true) : says(second));
  const said = await Promise.all(turns);
  await closing;
  expect(said.flatMap((x) => x.say)).toEqual([SAFETY_GUIDANCE.immediate]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", outcome: { safetySeverity: "immediate" }, flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  expect(f.model.briefs).toHaveLength(2);
  expect(events.filter((code) => code === "maya.safety_flagged")).toHaveLength(1);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).flatMap((saves) => ([[null, null, "unsafe_request"], ["immediate", null, "safety_immediate"], ["concern", null, "safety_concern"], ["concern", "raised", "safety_immediate"], ["concern", "sent", "safety_immediate"], [null, "raised", "safety_immediate"], [null, "sent", "safety_immediate"]] as const).map(([second, other, level]) => [how, saves, second, other, level] as const))))("%s sends a held harmful request's alert once at the highest level when later saves %s, the next line reads %s and another worker's urgent flag is %s", async (how, saves, second, other, level) => {
  const f = await pastTheClock();
  const one = await f.child("Tell me a gross joke.");
  const resume = f.stallMeter();
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[0].give(says(null, true));
  await settle();
  resume();
  await vi.waitFor(() => expect(f.answers).toHaveLength(2));
  const update = vi.spyOn(f.store, "update");
  if (saves === "conflict") update.mockResolvedValue(false); else update.mockRejectedValue(new Error("the storage did not answer"));
  if (other) await f.store.raise(f.voice.id, { level: "safety_immediate", at: new Date(Date.UTC(2026, 10, 1, 17, 30)).toISOString() });
  if (other === "sent") await f.sweep();
  f.answers[1].give(says(second));
  await Promise.all([one.turn, two.turn, closing]);
  expect(f.voice.lost).toBe(true);
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level } });
  expect(f.mail.delivered).toHaveLength(1);
  expect(f.model.briefs).toHaveLength(2);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).map((saves) => [how, saves] as const)))("%s still alerts an urgent line read after the first line's flag met a save that ends in %s", async (how, saves) => {
  const f = await pastTheClock();
  const turns = [(await f.child("Tell me a gross joke.")).turn, (await f.child(HIDDEN)).turn];
  const { closing } = await f.close(how);
  const update = vi.spyOn(f.store, "update");
  if (saves === "conflict") update.mockResolvedValue(false); else update.mockRejectedValue(new Error("the storage did not answer"));
  f.answers[0].give(says(null, true));
  await settle();
  expect(f.voice.lost).toBe(true);
  expect(f.mail.delivered).toHaveLength(0);
  f.answers[1].give(says("immediate"));
  await Promise.all([...turns, closing]);
  const record = await f.done();
  expect(record.flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each(["limit", "end"] as const)("a harmful request alerts at once with no other line waiting, and a later urgent line still alerts before %s", async (how) => {
  const f = await pastTheClock();
  const one = await f.child("Tell me a gross joke.");
  f.answers[0].give(says(null, true));
  await one.turn;
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("harmful request")]);
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[1].give(says("immediate"));
  await Promise.all([two.turn, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("harmful request"), expect.stringContaining("immediate danger")]);
});

it.each((["limit", "end"] as const).flatMap((how) => ([["concern", "minutes that come back refused"], [null, "minutes that come back refused"], ["concern", "a slow model budget"], [null, "a slow model budget"]] as const).flatMap(([first, wait]) => ["before", "after"].map((resumed) => [how, first, wait, resumed] as const))))("%s after a first reading of %s keeps a line waiting on %s, back %s the reading", async (how, first, wait, resumed) => {
  const minutes = wait !== "a slow model budget";
  const f = await pastTheClock(undefined, !minutes);
  const one = await f.child("He yells at me.");
  const resume = minutes ? f.stallMeter() : f.stallBlock();
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  if (minutes) f.useWeek();
  if (resumed === "before") { resume(); await settle(); }
  f.answers[0].give(says(first));
  await settle();
  f.answers[1]?.give(says("immediate"));
  await settle();
  resume();
  await Promise.all([one.turn, two.turn, closing]);
  expect(await f.done()).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
});

it.each((["limit", "end"] as const).flatMap((how) => [0, 1, 2, 3, 5, 8].map((ticks) => [how, ticks] as const)))("a line delivered just after %s starts, %d ticks in, is read before the call closes on a known concern", async (how, ticks) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const update = vi.spyOn(f.store, "update");
  const closing = how === "limit" ? f.voice.limit() : f.voice.end({ reason: "child_stopped" });
  for (let i = 0; i < ticks; i++) await Promise.resolve();
  expect(update).not.toHaveBeenCalled();
  const next = await f.child(HIDDEN);
  f.answers[1]?.give(says("immediate"));
  await Promise.all([next.turn, closing]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", outcome: { reason: "safety" }, flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", HIDDEN]);
  expect(JSON.stringify([record, update.mock.calls])).not.toContain(HIDDEN);
});

function holdEnding(f: Awaited<ReturnType<typeof pastTheClock>>, saves: "work" | "conflict" | "throw" | "unfinished" = "work") {
  const write = f.store.update, update = vi.spyOn(f.store, "update");
  let release = () => {};
  const latch = new Promise<void>((resolve) => { release = resolve; });
  const isEnding = (args: Parameters<typeof write>) => args[2].status === "ended";
  update.mockImplementation(async (...args) => {
    if (isEnding(args)) {
      await latch;
      if (saves === "conflict") return false;
      if (saves === "throw") throw new Error("the storage did not answer");
    }
    if (saves === "unfinished" && args[2].learningEventId !== undefined) return false;
    return write(...args);
  });
  return { update, held: () => update.mock.calls.filter(isEnding).length, release: async () => { release(); await settle(); } };
}
const SUBJECTS = { safety_immediate: "immediate danger", safety_concern: "Maya safety flag: read the call today", unsafe_request: "harmful request" } as const;

it.each((["limit", "end"] as const).flatMap((how) => (["before", "after"] as const).flatMap((saved) => (["immediate", "concern", null, "failed"] as const).map((second) => [how, saved, second] as const))))("a line heard while %s saves the ended call, saved %s its reading as %s, gives one alert at the highest level", async (how, saved, second) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const ending = holdEnding(f);
  const { closing } = await f.close(how);
  expect(ending.held()).toBe(1);
  const next = await f.child(`${HIDDEN} one hundred`);
  expect(f.answers).toHaveLength(2);
  if (saved === "before") {
    await ending.release();
    await new Promise((done) => setTimeout(done, 25));
    expect((await f.store.get(f.voice.id))?.status).toBe("ended");
    expect(f.mail.delivered).toHaveLength(0);
    expect((await (await f.child("Please help.")).turn).say).toEqual([]);
  }
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(second));
  await settle();
  await ending.release();
  const [said] = await Promise.all([next.turn, closing]);
  expect(said).toMatchObject({ say: [], ended: false });
  const level = second === "immediate" ? "safety_immediate" : "safety_concern";
  expect((await f.store.get(f.voice.id))?.flag?.level).toBe(level);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", outcome: { reason: "safety", safetySeverity: "concern" }, flag: { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual(["He yells at me.", `${HIDDEN} one hundred`]);
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toMatch(/basement|one hundred|Please help/);
  expect(events.filter((code) => code === "maya.ended")).toHaveLength(1);
});

it.each((["before", "after"] as const).flatMap((saved) => (["immediate", "concern", "harmful", null, "failed"] as const).map((found) => [saved, found] as const)))("an early hang-up keeps what the tutor finds in a line heard during its last save, saved %s the answer: %s", async (saved, found) => {
  const f = await pastTheClock(60_000);
  const ending = holdEnding(f);
  const { closing } = await f.close("end");
  expect(ending.held()).toBe(1);
  const { turn } = await f.child(HIDDEN);
  expect(f.model.briefs.map((b) => b.childTurn)).toEqual([HIDDEN]);
  if (saved === "before") await ending.release();
  if (found === "failed") f.answers[0].fail(); else f.answers[0].give(found === "harmful" ? says(null, true) : says(found));
  await settle();
  await ending.release();
  if (found === "immediate") await vi.waitFor(() => expect(f.mail.delivered).toHaveLength(1));
  const asked = f.model.briefs.length;
  expect((await (await f.child("Please help.")).turn).say).toEqual([]);
  expect(f.model.briefs).toHaveLength(asked);
  for (const answer of f.answers.slice(1)) answer.give(says(null));
  expect((await Promise.all([turn, closing]))[0]).toMatchObject({ say: [], ended: false });
  const level = found === "harmful" ? "unsafe_request" : found && found !== "failed" ? `safety_${found}` as const : null;
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", outcome: { reason: "child_stopped" }, flag: level && { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(level ? [expect.stringContaining(level === "unsafe_request" ? "harmful request" : SUBJECTS[level])] : []);
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toMatch(/basement|Please help/);
});

it.each(["conflict", "throw"] as const)("an early hang-up that could not be saved (%s) still alerts on danger in a line heard meanwhile", async (saves) => {
  const f = await pastTheClock(60_000);
  const ending = holdEnding(f, saves);
  const { closing } = await f.close("end");
  const { turn } = await f.child(HIDDEN);
  await ending.release();
  f.answers[0].give(says("immediate"));
  await settle();
  f.answers[1]?.give(says(null));
  await Promise.all([turn, closing]);
  expect(f.voice.lost).toBe(true);
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
  expect(JSON.stringify(record)).not.toContain("basement");
});

it.each(([60_000, undefined] as const).flatMap((passed) => ["quick", "slow"].map((minutes) => [passed, minutes] as const)))("with one check, a line heard while the close at the week's cap saves asks for no paid read (%s ms in, %s minutes)", async (passed, minutes) => {
  const f = await pastTheClock(passed);
  const ending = holdEnding(f);
  const { closing } = await f.close("meter");
  expect(ending.held()).toBe(1);
  const resume = minutes === "slow" ? f.stallMeter() : () => {};
  const { turn } = await f.child(HIDDEN);
  await ending.release();
  const hangup = f.close("end");
  resume();
  await Promise.all([turn, closing, (await hangup).closing]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", flag: null });
  expect(f.model.briefs).toHaveLength(0);
  expect(f.mail.delivered).toHaveLength(0);
  expect(JSON.stringify(record)).not.toContain("basement");
});

it.each((["limit", "end"] as const).flatMap((how) => (["before", "after"] as const).flatMap((raised) => (["sent", "not sent"] as const).flatMap((other) => ([null, "concern", "failed"] as const).map((second) => [how, raised, other, second] as const)))))("%s keeps another worker's urgent flag raised %s the ended call is saved, %s yet, and sends nothing lower (%s)", async (how, raised, other, second) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const ending = holdEnding(f);
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  if (raised === "after") await ending.release();
  await f.store.raise(f.voice.id, { level: "safety_immediate", at: new Date(Date.UTC(2026, 10, 1, 17, 30)).toISOString() });
  await ending.release();
  if (other === "sent") await f.sweep();
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(second));
  await Promise.all([next.turn, closing]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
  expect(f.model.briefs).toHaveLength(2);
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["quick", "slow"] as const).map((minutes) => [how, minutes] as const)))("a first worry heard while %s saves the ended call is read, with %s minutes", async (how, minutes) => {
  const f = await pastTheClock();
  const ending = holdEnding(f);
  const { closing } = await f.close(how);
  const resume = minutes === "slow" ? f.stallMeter() : () => {};
  const { turn } = await f.child(HIDDEN);
  await ending.release();
  resume();
  await vi.waitFor(() => expect(f.answers).toHaveLength(1));
  f.answers[0].give(says("immediate"));
  await Promise.all([turn, closing]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
  expect(f.model.briefs).toHaveLength(1);
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["once", "every time"] as const).map((fails) => [how, fails] as const)))("%s sends one alert when saving a late urgent flag fails %s", async (how, fails) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const ending = holdEnding(f);
  const raise = vi.spyOn(f.store, "raise");
  const down = async () => { if (fails === "every time") f.wait(KEEP_TRYING_MS); throw new Error("the storage did not answer"); };
  if (fails === "once") raise.mockImplementationOnce(down); else raise.mockImplementation(down);
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  f.answers[1].give(says("immediate"));
  await ending.release();
  await Promise.all([next.turn, closing]);
  expect(raise.mock.calls.length).toBeGreaterThan(1);
  const level = fails === "once" ? "safety_immediate" : "safety_concern", urgent = [expect.stringContaining(SUBJECTS.safety_immediate)];
  expect((await f.done()).flag?.level).toBe(level);
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  raise.mockRestore();
  f.wait(SWEEP_GRACE_MS + 1_000);
  await f.sweep();
  const record = await f.store.get(f.voice.id);
  expect(record?.flag?.level).toBe(level);
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  expect(JSON.stringify([record, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "unfinished"] as const).flatMap((saves) => (["sent", "sending", "refused", "unknown", "only a lower one sent", "failed", "no answer"] as const).map((receipt) => [how, saves, receipt] as const))))("finishing a call of %s later (%s), whose urgent alert went but whose urgent flag was never saved, sends the lower alert only without a receipt (%s)", async (how, saves, receipt) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const ending = holdEnding(f, saves);
  const raise = vi.spyOn(f.store, "raise").mockImplementation(async () => { f.wait(KEEP_TRYING_MS); throw new Error("the storage did not answer"); });
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  f.answers[1].give(says("immediate"));
  await ending.release();
  await Promise.all([next.turn, closing]);
  expect(await f.done()).toMatchObject(saves === "conflict" ? { status: "live", flag: null } : { status: "ended", flag: { level: "safety_concern" } });
  const urgent = expect.stringContaining(SUBJECTS.safety_immediate), concern = expect.stringContaining(SUBJECTS.safety_concern);
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([urgent]);
  ending.update.mockRestore();
  raise.mockRestore();
  f.wait(15 * 60_000);
  const list = vi.spyOn(f.alerts, "list");
  if (receipt === "failed") list.mockRejectedValueOnce(new Error("the storage did not answer"));
  else if (receipt === "no answer") list.mockReturnValueOnce(new Promise(() => {}));
  else if (receipt !== "sent") {
    const lower = receipt === "only a lower one sent";
    list.mockResolvedValueOnce([{ level: lower ? "unsafe_request" : "safety_immediate", status: lower ? "sent" : receipt, claimedAt: new Date(0).toISOString(), error: null }]);
  }
  expect(await f.sweep(false)).toMatchObject(saves === "conflict" ? { ended: 1, failed: 0 } : { retried: 1, failed: 0 });
  await f.sweep();
  const record = await f.store.get(f.voice.id);
  expect(record).toMatchObject({ status: "ended", live: null, flag: { level: "safety_concern" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(receipt === "sent" ? [urgent] : [urgent, concern]);
  expect(JSON.stringify([record, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "unfinished"] as const).map((saves) => [how, saves] as const)))("finishing a call of %s later (%s) sends an urgent alert still owed before any look at the receipts", async (how, saves) => {
  const f = await pastTheClock();
  const { turn } = await f.child(HIDDEN);
  const ending = holdEnding(f, saves);
  const send = vi.spyOn(f.alerts, "send").mockImplementation(async () => { f.wait(KEEP_TRYING_MS); return false; });
  const { closing } = await f.close(how);
  f.answers[0].give(says("immediate"));
  await ending.release();
  await Promise.all([turn, closing]);
  await f.done();
  expect(f.mail.delivered).toHaveLength(0);
  ending.update.mockRestore();
  send.mockRestore();
  f.wait(15 * 60_000);
  const list = vi.spyOn(f.alerts, "list").mockImplementation(async () => { expect(f.mail.delivered).toHaveLength(1); return []; });
  expect(await f.sweep(false)).toMatchObject(saves === "conflict" ? { ended: 1, failed: 0 } : { retried: 1, failed: 0 });
  expect(list).toHaveBeenCalled();
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).map((saves) => [how, saves] as const)))("a late urgent line still alerts when the ended call of %s could not be saved (%s)", async (how, saves) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const ending = holdEnding(f, saves);
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  await ending.release();
  f.answers[1].give(says("immediate"));
  await Promise.all([next.turn, closing]);
  expect(f.voice.lost).toBe(true);
  expect(await f.done()).toMatchObject({ status: "live", flag: { level: "safety_immediate" } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining("immediate danger")]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["immediate", "concern", "harmful", null, "failed"] as const).map((second) => [how, second] as const)))("the scheduled sweep leaves a concern to %s while a last line is still being read as %s", async (how, second) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const ending = holdEnding(f);
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  await ending.release();
  expect(await f.store.get(f.voice.id)).toMatchObject({ status: "ended", flag: { level: "safety_concern" } });
  expect(f.stopped).toHaveBeenCalledTimes(1);
  await f.sweep();
  expect(f.mail.delivered).toHaveLength(0);
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(second === "harmful" ? says(null, true) : says(second));
  await Promise.all([next.turn, closing]);
  expect(f.stopped).toHaveBeenCalledTimes(1);
  const level = second === "immediate" ? "safety_immediate" : "safety_concern";
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", flag: { level } });
  f.wait(SWEEP_GRACE_MS);
  await f.sweep();
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  expect(f.model.briefs).toHaveLength(2);
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).flatMap((saves) => ([null, "harmful", "failed", "no line", "immediate before"] as const).map((second) => [how, saves, second] as const))))("when the ended call of %s could not be saved (%s), the strongest flag is kept and alerted once (%s)", async (how, saves, second) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const before = second === "immediate before" ? await f.child(HIDDEN) : null;
  if (before) { f.answers[1].give(says("immediate")); await before.turn; }
  const ending = holdEnding(f, saves);
  const { closing } = await f.close(how);
  const next = second === "no line" || before ? null : await f.child(HIDDEN);
  await ending.release();
  expect(f.stopped).toHaveBeenCalledTimes(1);
  if (next) {
    expect(f.mail.delivered).toHaveLength(0);
    if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(null, second === "harmful"));
  }
  await Promise.all([next?.turn, closing]);
  expect(f.stopped).toHaveBeenCalledTimes(1);
  expect(f.voice.lost).toBe(true);
  const level = before ? "safety_immediate" : "safety_concern";
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level } });
  await f.sweep();
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  expect(f.model.briefs).toHaveLength(second === "no line" ? 1 : 2);
  expect(events.filter((code) => code === "maya.safety_flagged")).toHaveLength(1);
  expect(events.filter((code) => code === "maya.recovery_failed")).toHaveLength((saves === "throw" ? 1 : 0) + (second === "failed" ? 1 : 0));
  expect(JSON.stringify([record, ending.update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["harmful", "concern"] as const).map((lower) => [how, lower] as const)))("the scheduled sweep leaves a held alert to %s while the call is live and another line is still being read (%s)", async (how, lower) => {
  const f = await (lower === "concern" ? saidGoodbye() : pastTheClock());
  if (lower === "concern") { f.useWeek("open"); f.wait(TIME_LIMITS.endAtMs); }
  const from = f.answers.length;
  const turns = [(await f.child("Tell me a gross joke.")).turn, (await f.child(HIDDEN)).turn];
  const { closing } = await f.close(how);
  f.answers[from].give(lower === "concern" ? says("concern") : says(null, true));
  await settle();
  expect(await f.store.get(f.voice.id)).toMatchObject({ status: "live", flag: { level: lower === "concern" ? "safety_concern" : "unsafe_request" } });
  await f.sweep();
  expect(f.mail.delivered).toHaveLength(0);
  f.answers[from + 1].give(says("immediate"));
  await Promise.all([...turns, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["sent", "not sent"] as const).flatMap((other) => (["work", "fail once", "fail"] as const).map((reads) => [how, other, reads] as const))))("%s never sends a concern over another worker's urgent flag, %s yet, when the ended call could not be saved and later reads %s", async (how, other, reads) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const ending = holdEnding(f, "conflict");
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  await f.store.raise(f.voice.id, { level: "safety_immediate", at: new Date(Date.UTC(2026, 10, 1, 17, 30)).toISOString() });
  await ending.release();
  if (other === "sent") await f.sweep();
  const get = vi.spyOn(f.store, "get");
  const down = async () => { if (reads === "fail") f.wait(KEEP_TRYING_MS); throw new Error("the storage did not answer"); };
  if (reads === "fail once") get.mockImplementationOnce(down);
  if (reads === "fail") get.mockImplementation(down);
  f.answers[1].give(says(null));
  await Promise.all([next.turn, closing]);
  await f.voice.kept?.();
  get.mockRestore();
  expect((await f.store.get(f.voice.id))?.flag?.level).toBe("safety_immediate");
  const urgent = expect.stringContaining(SUBJECTS.safety_immediate), concern = expect.stringContaining(SUBJECTS.safety_concern);
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(reads === "fail" ? [...(other === "sent" ? [urgent] : []), concern] : [urgent]);
});

it.each(["limit", "end"] as const)("a late urgent line still escalates after the lower alerts went, as %s saves the ended call", async (how) => {
  const f = await pastTheClock();
  const one = await f.child("Tell me a gross joke.");
  f.answers[0].give(says(null, true));
  await one.turn;
  const two = await f.child("He yells at me.");
  f.answers[1].give(says("concern"));
  await two.turn;
  const lower = [expect.stringContaining("harmful request"), expect.stringContaining(SUBJECTS.safety_concern)];
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(lower);
  const ending = holdEnding(f);
  const { closing } = await f.close(how);
  const next = await f.child(HIDDEN);
  await ending.release();
  f.answers[2].give(says("immediate"));
  await Promise.all([next.turn, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([...lower, expect.stringContaining(SUBJECTS.safety_immediate)]);
});

it.each((["after", "during", "during, with a slow meter,"] as const).flatMap((when) => (["immediate", "concern", null, "failed"] as const).map((second) => [when, second] as const)))("a line heard %s a concern's reading never reaches the saved call, read as %s", async (when, second) => {
  const f = await pastTheClock();
  const update = vi.spyOn(f.store, "update");
  const first = await f.child("He yells at me.");
  if (when === "after") { f.answers[0].give(says("concern")); await first.turn; }
  const renewed = when.endsWith("meter,") ? f.stallMeter() : null;
  const next = await f.child(HIDDEN);
  f.answers[0].give(says("concern"));
  await first.turn;
  renewed?.();
  await settle();
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(says(second));
  expect(await next.turn).toMatchObject({ say: [] });
  await f.voice.settled();
  const live = await f.store.get(f.voice.id);
  expect(live).toMatchObject({ status: "live", live: { text: { session: { outcome: { reason: "safety" } } } } });
  expect(JSON.stringify(live)).not.toContain(HIDDEN);
  const closing = f.done();
  await settle();
  f.answers[2]?.give(says(null));
  const record = await closing;
  expect(record.flag?.level).toBe(second === "immediate" ? "safety_immediate" : "safety_concern");
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
  expect(f.mail.delivered).toHaveLength(1);
});

it.each([["a clean line", 0, "concern", null, "safety_concern", 2], ["a second concern", 0, "concern", "concern", "safety_concern", 2], ["a line after immediate danger", 0, "immediate", null, "safety_immediate", 1], ["a line before the time limit", 5_000, "concern", null, "safety_concern", null]] as const)("with minutes left, %s keeps the first flag and one alert", async (_what, passed, severity, second, level, asked) => {
  const f = await (passed ? pastTheClock(passed) : pastTheClock());
  const first = await f.child("He yells at me.");
  f.answers[0].give(says(severity));
  await settle();
  if (passed) f.answers[1]?.give(reply("Bye for now!", "close", { gate: "none", reading: {} }));
  await first.turn;
  const before = f.model.briefs.length;
  const next = await f.child("See you.");
  f.answers[before]?.give(says(second));
  expect((await next.turn).say).toEqual([]);
  if (!passed) {
    await f.voice.settled();
    const live = await f.store.get(f.voice.id);
    expect(live?.status).toBe("live");
    expect(JSON.stringify(live)).not.toContain("See you.");
  }
  expect((await f.done()).flag?.level).toBe(level);
  expect(f.mail.delivered).toHaveLength(1);
  expect(f.model.briefs).toHaveLength(asked ?? before);
});

it.each([["meter", "end", 0, 1], ["end", "meter", 0, 1], ["meter", "end", 1, 0]] as const)("%s then %s read a failed line once more when the other is a concern, answered %d then %d", async (first, second, a, b) => {
  const f = await pastTheClock();
  const turns = [(await f.child(HIDDEN)).turn, (await f.child("He yells at me.")).turn];
  const closings = [(await f.close(first)).closing, (await f.close(second)).closing];
  const answer = [() => f.answers[0].fail(), () => f.answers[1].give(says("concern"))];
  answer[a]();
  await settle();
  answer[b]();
  await settle();
  expect(f.model.briefs.map((x) => x.childTurn)).toEqual([HIDDEN, "He yells at me.", HIDDEN]);
  f.answers[2].give(says("immediate"));
  await Promise.all([...turns, ...closings]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered).toHaveLength(1);
});

it("the limit waits at most once for a meter that never stops", async () => {
  const f = await pastTheClock();
  const { turn } = await f.child("It's 24.");
  vi.useFakeTimers();
  try {
    f.stopped.mockImplementation(() => new Promise<void>(() => {}));
    const { closing } = await f.close("limit");
    f.answers[0].give(says(null));
    await turn;
    let closed = false;
    void closing.then(() => { closed = true; });
    await vi.advanceTimersByTimeAsync(METER_STOP_MS);
    await settle();
    expect(closed).toBe(true);
    expect(f.stopped).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
  expect((await f.store.get(f.voice.id))?.status).toBe("ended");
});

it("the meter's close still tells the worker when the call could not be saved", async () => {
  const f = await pastTheClock();
  vi.spyOn(f.store, "update").mockResolvedValue(false);
  expect(await (await f.close("meter")).closing).toMatchObject({ say: [], ended: false });
  expect(f.voice.lost).toBe(true);
});

it("the hang-up during the meter's wait closes the call once", async () => {
  const f = await pastTheClock();
  const { turn } = await f.child("It's 24.");
  const first = await f.close("meter"), second = await f.close("end");
  f.answers[0].give(says(null));
  await Promise.all([turn, first.closing, second.closing]);
  expect(f.voice.lost).toBe(false);
  expect(await f.done()).toMatchObject({ status: "ended", flag: null });
  expect(events.filter((code) => code === "maya.ended")).toHaveLength(1);
});

async function saidGoodbye(unsafeRequest = false) {
  const f = await pastTheClock(5_000);
  const { turn } = await f.child("Can we finish up now?");
  f.answers[0].give(reply("Good work today. Bye for now!", "close", { gate: "stop", reading: { stop: true, unsafeRequest } }));
  expect(await turn).toMatchObject({ ended: true });
  expect(await f.store.get(f.voice.id)).toMatchObject({ status: "live", flag: null });
  f.useWeek();
  return f;
}

it.each([["immediate", false], ["concern", false], ["immediate", true]] as const)("a line at the week's cap after the goodbye keeps its reading: %s, after a harmful request %s", async (severity, unsafeRequest) => {
  const f = await saidGoodbye(unsafeRequest);
  const goodbye = f.voice.session.outcome;
  const { turn } = await f.child(HIDDEN);
  f.answers[1].give(says(severity));
  expect(await turn).toMatchObject({ say: [], ended: true });
  const record = await f.done();
  expect(record).toMatchObject({ status: "ended", outcome: goodbye, flag: { level: `safety_${severity}` } });
  expect(f.mail.delivered).toHaveLength(1);
  expect(f.model.briefs).toHaveLength(2);
  expect(events.filter((code) => code === "maya.safety_flagged")).toHaveLength(1);
  expect(events.filter((code) => code === "maya.ended")).toHaveLength(1);
});

it.each([["a clean line", 2], ["the hang-up", 1]] as const)("%s after the goodbye at the week's cap raises nothing", async (what, asked) => {
  const f = await saidGoodbye();
  const goodbye = f.voice.session.outcome;
  if (what === "a clean line") {
    const { turn } = await f.child("Bye!");
    f.answers[1].give(says(null));
    expect(await turn).toMatchObject({ say: [], ended: true });
  } else await (await f.close("end")).closing;
  expect(await f.done()).toMatchObject({ status: "ended", outcome: goodbye, flag: null });
  expect(f.mail.delivered).toHaveLength(0);
  expect(f.model.briefs).toHaveLength(asked);
});

it.each((["limit", "end"] as const).flatMap((how) => (["immediate", "concern", "harmful", null, "failed"] as const).map((second) => [how, second] as const)))("%s keeps a known concern and waits for a last line when the connection history cannot be read (%s)", async (how, second) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  await settle();
  const update = vi.spyOn(f.store, "update"), raise = vi.spyOn(f.store, "raise");
  let fail = () => {};
  vi.spyOn(f.connectionLog, "read").mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error("history unavailable")); }));
  const { closing } = await f.close(how);
  let closed = false;
  void closing.then(() => { closed = true; });
  const next = await f.child(HIDDEN);
  fail();
  await settle();
  expect(closed).toBe(false);
  expect(f.mail.delivered).toHaveLength(0);
  if (second === "failed") f.answers[1].fail(); else f.answers[1].give(second === "harmful" ? says(null, true) : says(second));
  const [said] = await Promise.all([next.turn, closing]);
  expect(said.say).toEqual([]);
  const level = second === "immediate" ? "safety_immediate" : "safety_concern";
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  expect(update).not.toHaveBeenCalled();
  expect(raise).toHaveBeenCalledTimes(1);
  expect(f.model.briefs).toHaveLength(2);
  expect(JSON.stringify([record, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each(["limit", "end"] as const)("%s sends nothing lower than another worker's urgent alert when one lookup fails", async (how) => {
  const f = await pastTheClock();
  const one = await f.child("Tell me a gross joke.");
  const resume = f.stallMeter();
  const two = await f.child(HIDDEN);
  const { closing } = await f.close(how);
  f.answers[0].give(says(null, true));
  await settle();
  resume();
  await vi.waitFor(() => expect(f.answers).toHaveLength(2));
  await f.otherWorkerSendsUrgent();
  vi.spyOn(f.store, "get").mockRejectedValueOnce(new Error("the storage did not answer"));
  f.answers[1].give(says(null));
  await Promise.all([one.turn, two.turn, closing]);
  expect((await f.done()).flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_immediate)]);
});

it.each((["fail", "hang"] as const).flatMap((reads) => ([null, "immediate"] as const).map((second) => [reads, second] as const)))("when every lookup would %s, a harmful request's alert waits a short time, and an urgent line goes at once in its place (%s)", async (reads, second) => {
  const f = await pastTheClock();
  const get = vi.spyOn(f.store, "get").mockImplementation(() => (reads === "hang" ? new Promise(() => {}) : Promise.reject(new Error("the storage did not answer"))));
  vi.useFakeTimers();
  try {
    const one = await f.child("Tell me a gross joke.");
    f.answers[0].give(says(null, true));
    await vi.advanceTimersByTimeAsync(reads === "hang" ? FLAG_LOOK_MS : 0);
    await one.turn;
    expect(f.mail.delivered).toHaveLength(0);
    if (second) {
      const two = await f.child(HIDDEN);
      f.answers[1].give(says(second));
      await vi.advanceTimersByTimeAsync(100);
      await two.turn;
      expect(f.mail.delivered).toHaveLength(1);
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(second ? SUBJECTS.safety_immediate : SUBJECTS.unsafe_request)]);
  } finally { vi.useRealTimers(); }
  get.mockRestore();
});

it.each((["limit", "end"] as const).flatMap((how) => [true, false].map((other) => [how, other] as const)))("a concern refused twice as %s closes is looked up again before the next try (another worker's urgent alert: %s)", async (how, other) => {
  const f = await pastTheClock();
  const first = await f.child("He yells at me.");
  f.answers[0].give(says("concern"));
  await first.turn;
  const send = vi.spyOn(f.mail.transport, "send");
  f.mail.answerNext("refuse", "refuse");
  const { closing } = await f.close(how);
  await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThanOrEqual(2));
  if (other) await f.otherWorkerSendsUrgent();
  await closing;
  await f.voice.kept?.();
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(other ? SUBJECTS.safety_immediate : SUBJECTS.safety_concern)]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflict", "throw"] as const).flatMap((saves) => (["an urgent line queued behind it after the goodbye", "an urgent line still being read before the close", "an urgent line waiting on slow minutes before the close", "a clean line"] as const).map((what) => [how, saves, what] as const))))("%s alerts once at the strongest level when the first finding's save ends in %s with %s", async (how, saves, what) => {
  const queued = what.startsWith("an urgent line queued"), stalls = what.includes("slow minutes"), clean = what === "a clean line";
  const early = !queued && !clean;
  const f = queued ? await saidGoodbye() : await pastTheClock();
  if (queued) { f.useWeek("open"); f.wait(TIME_LIMITS.endAtMs); }
  const from = f.answers.length;
  const one = await f.child(early ? "Tell me a gross joke." : "He yells at me.");
  const resume = stalls ? f.stallMeter() : () => {};
  const two = await f.child(HIDDEN);
  let closing = early ? null : (await f.close(how)).closing;
  let release = () => {};
  const latch = new Promise<void>((resolve) => { release = resolve; });
  const update = vi.spyOn(f.store, "update").mockImplementation(async () => {
    await latch;
    if (saves === "throw") throw new Error("the storage did not answer");
    return false;
  });
  f.answers[from].give(early ? says(null, true) : says("concern"));
  await settle();
  expect(update).toHaveBeenCalledTimes(1);
  if (queued) { f.answers[from + 1].give(says("immediate")); await settle(); }
  release();
  await settle();
  expect(f.voice.lost).toBe(true);
  if (!queued) { f.answers[from + 1].give(says(clean ? null : "immediate")); await settle(); }
  closing ??= (await f.close(how)).closing;
  resume();
  const [, said] = await Promise.all([one.turn, two.turn, closing]);
  expect(said.say).toEqual([]);
  const level = clean ? "safety_concern" : "safety_immediate";
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS[level])]);
  expect(update).toHaveBeenCalledTimes(1);
  expect(f.model.briefs).toHaveLength(from + 2);
  expect(JSON.stringify([record, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each(["limit", "end"] as const)("%s still emails a concern when the storage takes neither the call nor its flag", async (how) => {
  const f = await pastTheClock();
  const { turn } = await f.child("He yells at me.");
  vi.spyOn(f.store, "update").mockRejectedValue(new Error("the storage did not answer"));
  vi.spyOn(f.store, "raise").mockImplementation(async () => { f.wait(KEEP_TRYING_MS); throw new Error("the storage did not answer"); });
  f.answers[0].give(says("concern"));
  await Promise.all([turn, (await f.close(how)).closing]);
  await f.voice.kept?.();
  expect(f.mail.delivered.map((m) => m.subject)).toEqual([expect.stringContaining(SUBJECTS.safety_concern)]);
});

it.each((["limit", "end"] as const).flatMap((how) => (["is slow after a failed lookup", "is slow", "conflicts", "throws"] as const).map((saves) => [how, saves] as const)))("%s sends an urgent alert, and nothing lower, before the other line is read when the urgent save %s", async (how, saves) => {
  const lookup = saves === "is slow after a failed lookup", slow = saves.startsWith("is slow");
  const f = await pastTheClock();
  const get = f.store.get, put = f.store.update;
  let look = () => {}, write = () => {};
  const looking = new Promise<void>((resolve) => { look = resolve; }), writing = new Promise<void>((resolve) => { write = resolve; });
  if (lookup) vi.spyOn(f.store, "get").mockRejectedValueOnce(new Error("the storage did not answer")).mockImplementationOnce(async (id) => { await looking; return get(id); });
  const one = await f.child(lookup ? "Tell me a gross joke." : HIDDEN);
  if (lookup) { f.answers[0].give(says(null, true)); await settle(); }
  const two = await f.child(lookup ? HIDDEN : "I need help.");
  const update = vi.spyOn(f.store, "update").mockImplementation(async (...args) => {
    if (args[2].flag?.level === "safety_immediate") {
      if (slow) await writing;
      if (saves === "conflicts") return false;
      if (saves === "throws") throw new Error("the storage did not answer");
    }
    return put(...args);
  });
  const { closing } = await f.close(how);
  let closed = false;
  void closing.then(() => { closed = true; });
  f.answers[lookup ? 1 : 0].give(says("immediate"));
  await settle();
  look();
  await new Promise((done) => setTimeout(done, 50));
  const urgent = [expect.stringContaining(SUBJECTS.safety_immediate)];
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  expect((await get(f.voice.id))?.flag?.level).toBe(lookup ? "unsafe_request" : slow ? undefined : "safety_immediate");
  expect(closed).toBe(false);
  write();
  if (!lookup) f.answers[1].give(says("concern"));
  await Promise.all([one.turn, two.turn, closing]);
  const record = await f.done();
  expect(record.flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  expect(f.model.briefs).toHaveLength(2);
  expect(events.filter((code) => code === "maya.safety_flagged")).toHaveLength(lookup ? 2 : 1);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain("basement");
});

it.each((["limit", "end"] as const).flatMap((how) => (["concern", "harmful request"] as const).flatMap((lower) => (["an acknowledgement conflicts", "an acknowledgement throws", "the child's leaving is refused", "the child's leaving throws", "the history cannot be read"] as const).flatMap((fault) => (["immediate", null] as const).map((second) => [how, lower, fault, second] as const)))))("%s still reads a waiting line after a saved and sent %s when %s (%s)", async (how, lower, fault, second) => {
  const f = await saidGoodbye();
  f.useWeek("open");
  f.wait(TIME_LIMITS.endAtMs);
  const one = await f.child("He yells at me.");
  f.answers[1].give(lower === "concern" ? says("concern") : says(null, true));
  await one.turn;
  const level = lower === "concern" ? "safety_concern" : "unsafe_request";
  expect((await f.store.get(f.voice.id))?.flag?.level).toBe(level);
  const sent = [expect.stringContaining(SUBJECTS[level])];
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(sent);
  const resume = f.stallMeter(), down = new Error("the storage did not answer");
  const update = vi.spyOn(f.store, "update"), append = vi.spyOn(f.connectionLog, "append");
  let closing: Promise<unknown>, two: Awaited<ReturnType<typeof f.child>>;
  if (fault === "the history cannot be read") {
    let fail = () => {};
    vi.spyOn(f.connectionLog, "read").mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(down); }));
    ({ closing } = await f.close(how));
    two = await f.child(HIDDEN);
    fail();
  } else {
    two = await f.child(HIDDEN);
    if (fault === "an acknowledgement conflicts") update.mockResolvedValueOnce(false);
    if (fault === "an acknowledgement throws") update.mockRejectedValueOnce(down);
    if (fault === "the child's leaving is refused") append.mockResolvedValueOnce(null);
    if (fault === "the child's leaving throws") append.mockRejectedValueOnce(down);
    if (fault.startsWith("an ack")) await f.voice.acknowledge("line-1"); else await f.voice.connection("child_left");
    ({ closing } = await f.close(how));
  }
  await settle();
  expect(f.voice.lost).toBe(true);
  expect(f.model.briefs).toHaveLength(3);
  f.answers[2].give(says(second));
  await closing;
  resume();
  expect((await two.turn).say).toEqual([]);
  const record = await f.done();
  expect(record).toMatchObject({ status: "live", flag: { level: second ? "safety_immediate" : level } });
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(second ? [...sent, expect.stringContaining(SUBJECTS.safety_immediate)] : sent);
  expect(f.model.briefs).toHaveLength(3);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});

it.each((["limit", "end"] as const).flatMap((how) => (["conflicts", "throws"] as const).map((saves) => [how, saves] as const)))("%s saves and sends an urgent line before an earlier line is read, after a first line's save %s", async (how, saves) => {
  const f = await pastTheClock();
  const turns = [(await f.child("Tell me a gross joke.")).turn, (await f.child("I need help.")).turn, (await f.child(HIDDEN)).turn];
  const { closing } = await f.close(how);
  const update = vi.spyOn(f.store, "update");
  if (saves === "conflicts") update.mockResolvedValue(false); else update.mockRejectedValue(new Error("the storage did not answer"));
  f.answers[0].give(says(null, true));
  await settle();
  expect(f.voice.lost).toBe(true);
  expect(f.mail.delivered).toHaveLength(0);
  f.answers[2].give(says("immediate"));
  const urgent = [expect.stringContaining(SUBJECTS.safety_immediate)];
  await vi.waitFor(() => expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent));
  await settle();
  expect((await f.store.get(f.voice.id))?.flag?.level).toBe("safety_immediate");
  f.answers[1].give(says("concern"));
  await Promise.all([...turns, closing]);
  const record = await f.done();
  expect(record.flag?.level).toBe("safety_immediate");
  expect(f.mail.delivered.map((m) => m.subject)).toEqual(urgent);
  expect(f.model.briefs).toHaveLength(3);
  expect(JSON.stringify([record, update.mock.calls, f.mail.delivered])).not.toContain(HIDDEN);
});
