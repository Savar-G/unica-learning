import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, TIME_LIMITS } from "@/lib/maya";
import { mayaCalls, type AlertCall, type AlertStatus, type CallChange, type CallResult, type CallSeams, type OwedAlerts } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { abandonedAt, ALERT_AGAIN_MS, ALERT_PAGE, liveSweepCall, SWEEP_BATCH, SWEEP_GRACE_MS, SWEEP_PAGES, SWEEP_START_MS, SWEEP_TIME_LIMIT_MS, sweepAbandonedCalls, sweepSeams, type SweepResult } from "@/lib/maya-call-sweep";
import type { MayaModel } from "@/lib/maya-model";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const T0 = Date.UTC(2026, 10, 4, 17, 0, 0);
const PKG = { ...SAMPLE_PACKAGES["add-27-39"], ref: { source: "workbook" as const, workbookId: "33333333-3333-4333-8333-333333333333", page: 1, question: 1 } };
const PROVIDERS = { speechToText: "fake-stt", voice: "fake-voice" };
const DUE_MS = TIME_LIMITS.endAtMs + SWEEP_GRACE_MS;

const ok = (r: CallResult) => {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r;
};

function setup() {
  let now = T0;
  let n = 0;
  const clock = () => now;
  const inner = memoryCallStore({ testFamilies: [PARENT], clock });
  const fenced = new Set<string>();
  const faults = { event: 0, rebuild: 0, read: 0 };
  const store: typeof inner = {
    ...inner,
    async update(id: string, revision: number, change: CallChange) {
      if (fenced.has(id)) throw new Error("maya call update: family_write_fence");
      return inner.update(id, revision, change);
    },
  };
  const log = memoryConnectionLog(store, clock);
  const connections: typeof log = {
    ...log,
    async read(id) {
      if (faults.read > 0) {
        faults.read--;
        throw new Error("connections read: timeout");
      }
      return log.read(id);
    },
  };
  const eventStore = memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }] });
  const realEvents = learningEvents(eventStore);
  const events: typeof realEvents = {
    ...realEvents,
    async append(e) {
      if (faults.event > 0) {
        faults.event--;
        throw new Error("learning event: connection lost");
      }
      return realEvents.append(e);
    },
  };
  const base = ruleMayaModel();
  let asked = 0;
  const model: MayaModel = { id: base.id, promptVersion: base.promptVersion, propose: (input, signal) => (asked++, base.propose(input, signal)) };
  const notes = new Map<string, number>();
  const note = vi.fn(async ({ call }: { call: { id: string } }) => {
    if (!notes.has(call.id)) notes.set(call.id, notes.size + 1);
    return "done" as const;
  });
  const rebuild = vi.fn(async () => {
    if (faults.rebuild > 0) {
      faults.rebuild--;
      return false;
    }
    return true;
  });
  const seams: CallSeams = {
    store, connections, history: memoryWordingHistoryStore(), events, rebuild, note,
    model: (id) => (id === null || id === model.id ? model : null),
    isTestFamily: async (p) => p === PARENT,
    canChat: async () => true,
    alerts: { send: async () => {}, list: async () => [] },
    clock,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => 42,
  };
  const calls = mayaCalls(seams);
  const sweep = (options: { deadline?: number; dry?: boolean; timeLimitMs?: number; calls?: ReturnType<typeof mayaCalls>; alerts?: OwedAlerts } = {}) =>
    sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(seams)), source: inner, clock, ...options });
  const chat = async () => ok(await calls.start({ kind: "chat", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: PARENT })).view;
  const row = (id: string) => inner.rows().find((r) => r.id === id)!;
  return {
    calls, seams, sweep, chat, events: () => eventStore.range(CHILD, { from: "2026-01-01", to: "2027-01-01" }), row, note, notes, rebuild, inner, connections, fenced, faults,
    asked: () => asked, now: () => now, set: (ms: number) => (now = ms), advance: (ms: number) => (now += ms),
  };
}

const total = (rs: SweepResult[], key: Exclude<keyof SweepResult, "cut">) => rs.reduce((sum, r) => sum + r[key], 0);

describe("alerts nobody sent", () => {
  async function flagged(status: AlertStatus | null) {
    const s = setup();
    const view = await s.chat();
    const flag = { level: "safety_concern" as const, at: new Date(T0).toISOString() };
    await s.inner.raise(view.id, flag);
    const state = { status };
    const alerts = {
      send: vi.fn(async () => { state.status = "sent"; return true; }),
      list: async () => [],
      unsent: vi.fn(async (calls: readonly AlertCall[]) => (state.status === "sent" ? [] : calls.map((call) => ({ call, triedAt: null })))),
    };
    return { ...s, alerts, owed: { id: view.id, kind: "chat", parentId: PARENT, childId: CHILD, flag } };
  }

  it.each([null, "refused", "unknown", "sending"] as const)("sends the alert of a flagged call once when its state is %s", async (status) => {
    const s = await flagged(status);
    await s.sweep({ alerts: s.alerts, dry: true });
    expect(s.alerts.send).not.toHaveBeenCalled();
    await s.sweep({ alerts: s.alerts });
    await s.sweep({ alerts: s.alerts });
    expect(s.alerts.send.mock.calls).toEqual([[s.owed]]);
  });

  it.each([
    ["a lower alert nobody tried", "safety_concern", {}, null, false],
    ["an urgent alert", "safety_immediate", {}, null, true],
    ["a retry", "safety_concern", {}, "refused", true],
    ["a live call flagged just now", "unsafe_request", { status: "live" }, null, false],
    ["a live call flagged before the grace, written since", "unsafe_request", { status: "live", flag: { level: "unsafe_request", at: new Date(T0 - 1).toISOString() } }, null, true],
    ["an urgent alert of a live call", "safety_immediate", { status: "live" }, null, true],
    ["a retry in a live call", "unsafe_request", { status: "live" }, "refused", true],
    ["a chat", "safety_concern", { mode: "text" }, null, true],
  ] as const)("while a last line of a voice call may still be read, %s (%s)", async (_what, level, change, tried, now) => {
    const s = await flagged(null);
    const flag = { level, at: new Date(T0).toISOString() }, row = { ...s.row(s.owed.id), id: "00000000-0000-4000-8000-00000000000a", mode: "voice" as const, status: "ended" as const, flag, ...change };
    const inner = memoryCallStore({ testFamilies: [PARENT], clock: s.now });
    await inner.insert(row);
    const alerts = { ...s.alerts, unsent: async (calls: readonly AlertCall[]) => (s.alerts.send.mock.calls.length ? [] : calls.map((call) => ({ call, triedAt: tried && new Date(T0).toISOString() }))) };
    const run = () => sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source: inner, alerts, clock: s.now });
    s.advance(SWEEP_GRACE_MS - 1);
    await run();
    expect(s.alerts.send).toHaveBeenCalledTimes(now ? 1 : 0);
    s.advance(1);
    await run();
    expect(s.alerts.send).toHaveBeenCalledTimes(1);
  });

  it("leaves a sent alert, and a call nobody wrote to for a day", async () => {
    const sent = await flagged("sent");
    await sent.sweep({ alerts: sent.alerts });
    expect(sent.alerts.send).not.toHaveBeenCalled();
    const old = await flagged("unknown");
    old.set(T0 + ALERT_AGAIN_MS + 1000);
    await old.sweep({ alerts: old.alerts });
    expect(old.alerts.send).not.toHaveBeenCalled();
  });

  it("still ends abandoned calls when the alerts cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await flagged("unknown");
    s.set(T0 + DUE_MS);
    s.alerts.unsent.mockRejectedValue(new Error("down"));
    expect(await s.sweep({ alerts: s.alerts })).toMatchObject({ ended: 1 });
  });

  async function many(count: number, { read = 0, refuses = [] as number[] } = {}) {
    const s = setup();
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const view = await s.chat();
      ids.push(view.id);
      await s.inner.raise(view.id, { level: "safety_concern", at: new Date(T0 + i * 1000).toISOString() });
    }
    s.set(T0 + count * 1000);
    const tried = new Map(ids.slice(1).map((id) => [id, "sent" as string]));
    const sends: string[] = [];
    const alerts: OwedAlerts = {
      list: async () => [],
      unsent: async (calls) => { s.advance(read); return calls.flatMap((call) => (tried.get(call.id) === "sent" ? [] : [{ call, triedAt: tried.get(call.id) ?? null }])); },
      send: async ({ id }) => {
        sends.push(id);
        const refused = refuses.includes(ids.indexOf(id));
        if (refused) s.advance(6_000);
        tried.set(id, refused ? new Date(s.now()).toISOString() : "sent");
        return !refused;
      },
    };
    return { ...s, ids, alerts, tried, sends };
  }

  it.each([[201, 0], [ALERT_PAGE * 3 + 1, 500]])("finds the one owed alert behind %i newer flagged calls, with %i ms for each read", async (count, read) => {
    const s = await many(count, { read });
    await s.sweep({ alerts: s.alerts });
    expect(s.sends).toEqual([s.ids[0]]);
  });

  it("sends the alert that waited longest first, so one that keeps failing holds no other up", async () => {
    const s = await many(6, { refuses: [0, 1] });
    for (const id of s.ids) s.tried.delete(id);
    for (let i = 0; i < 4; i++) { await s.sweep({ alerts: s.alerts }); s.advance(15 * 60_000); }
    expect(s.ids.filter((id) => s.tried.get(id) !== "sent")).toEqual(s.ids.slice(0, 2));
  });

  it("sends what it found when a later page cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await many(ALERT_PAGE + 1);
    const { unsent } = s.alerts;
    let pages = 0;
    await s.sweep({ alerts: { ...s.alerts, unsent: async (calls) => { if (calls.length && pages++) throw new Error("down"); return unsent(calls); } } });
    expect(s.sends).toEqual([s.ids[0]]);
  });
});

describe("alerts behind many flagged calls and slow reads", () => {
  function crowd(count: number, unsent: readonly number[], onRead: (page: number) => number) {
    const s = setup();
    const flagged = Array.from({ length: count }, (_, i): AlertCall => ({
      id: `${createHash("sha256").update(String(i)).digest("hex").slice(0, 8)}-0000-4000-8000-${String(i).padStart(12, "0")}`,
      kind: "chat", parentId: PARENT, childId: CHILD, flag: { level: "safety_concern", at: new Date(T0 + i * 1000).toISOString() },
    }));
    const owed = new Set(unsent.map((i) => flagged[i].id));
    let page = 0;
    const alerts: OwedAlerts = {
      list: async () => [],
      unsent: async (calls) => { s.advance(1300); return calls.filter((x) => owed.has(x.id)).map((call) => ({ call, triedAt: null })); },
      send: async ({ id }) => owed.delete(id),
    };
    const source = { ...s.inner, flaggedCalls: async (_from: string, after: string | null, limit: number) => {
      s.advance(onRead(++page));
      return flagged.toSorted((a, b) => (a.id < b.id ? -1 : 1)).filter((x) => after === null || x.id > after).slice(0, limit);
    } };
    s.set(T0 + count * 1000);
    return { ...s, owed, alerts, source, run: () => { page = 0; return sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source, alerts, clock: s.now }); } };
  }

  it("finds one owed alert in 201 when every read takes 1.3 seconds", async () => {
    const s = crowd(201, [200], () => 1300);
    await s.run();
    expect([...s.owed]).toEqual([]);
  });

  it("finds each owed alert in a few hours when one run can read only a part of the list", async () => {
    const s = crowd(1500, [0, 300, 749, 1100, 1499], () => 1300);
    for (let i = 0; i < 16; i++) { await s.run(); s.advance(15 * 60_000); }
    expect([...s.owed]).toEqual([]);
  });

  it.each([3500, 5000, 7000])("sends one owed alert on the first run when every read takes %i ms, wherever its id falls", async (read) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      for (const id of ["004a931e", "7fffffff", "fffffffe"]) {
        vi.setSystemTime(T0);
        const s = setup();
        const call: AlertCall = { id: `${id}-0000-4000-8000-000000000000`, kind: "chat", parentId: PARENT, childId: CHILD, flag: { level: "safety_concern", at: new Date(T0).toISOString() } };
        const slow = <T>(value: T) => new Promise<T>((resolve) => { setTimeout(() => resolve(value), read); });
        const sends: string[] = [];
        const source = { ...s.inner, flaggedCalls: (_from: string, after: string | null) => slow(after === null || call.id > after ? [call] : []) };
        const alerts: OwedAlerts = { list: async () => [], unsent: async (calls) => (calls.length ? slow(calls.map((x) => ({ call: x, triedAt: null }))) : []), send: async (x) => { sends.push(x.id); return true; } };
        const run = sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source, alerts, clock: () => Date.now(), timeLimitMs: SWEEP_TIME_LIMIT_MS });
        await vi.advanceTimersByTimeAsync(SWEEP_TIME_LIMIT_MS);
        await run;
        expect(sends).toEqual([call.id]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the other alerts and ends abandoned calls when one send never answers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = crowd(3, [0, 1, 2], () => 0);
    const view = await s.chat();
    s.set(T0 + DUE_MS + 10_000);
    const sends: string[] = [];
    const alerts: OwedAlerts = { ...s.alerts, send: (call) => { sends.push(call.id); return sends.length === 1 ? new Promise<never>(() => {}) : s.alerts.send(call); } };
    const result = await sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source: s.source, alerts, clock: s.now, timeLimitMs: 1500, sendTimeoutMs: 40 });
    expect(new Set(sends).size).toBe(3);
    expect(s.owed.size).toBe(1);
    expect(result).toMatchObject({ ended: 1, cut: false });
    expect(s.row(view.id).status).toBe("ended");
  });

  it("ends every due call when the email of the first one never answers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const kind of ["live", "unfinished"]) {
      const s = setup();
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const { id } = await s.chat();
        ids.push(id);
        await s.inner.raise(id, { level: "safety_concern", at: new Date(T0).toISOString() });
      }
      const sends: string[] = [];
      const seams: CallSeams = { ...s.seams, alerts: { list: async () => [], send: ({ id }) => { sends.push(id); return new Promise<never>(() => {}); } } };
      s.set(T0 + DUE_MS + 10_000);
      if (kind === "unfinished") {
        s.faults.event = 3;
        await s.sweep();
        s.advance(SWEEP_GRACE_MS + 1000);
      }
      const result = await sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(seams, 40)), source: s.inner, clock: s.now, timeLimitMs: 1500 });
      expect(result).toMatchObject({ due: 3, cut: false, [kind === "live" ? "ended" : "retried"]: 3 });
      expect(sends).toHaveLength(1);
    }
  });

  it("ends abandoned calls while the alerts are still being read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = crowd(3, [0], () => 0);
    await s.chat();
    s.set(T0 + DUE_MS + 10_000);
    const source = { ...s.source, flaggedCalls: () => new Promise<never>(() => {}) };
    expect(await sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source, alerts: s.alerts, clock: s.now, timeLimitMs: 300 })).toMatchObject({ ended: 1, cut: false });
  });

  it("sends what it has when a later read fails after more than ten seconds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = crowd(201, Array.from({ length: 201 }, (_, i) => i), (page) => { if (page === 1) return 0; s.advance(10_001); throw new Error("down"); });
    await s.run();
    expect(s.owed.size).toBeLessThan(201);
  });
});

describe("the sweep of abandoned calls", () => {
  it("never touches a live chat before its own end plus the grace, however quiet the child is", async () => {
    const s = setup();
    const view = await s.chat();
    const r = ok(await s.calls.input(view.id, view.revision, { type: "child", text: "I don't know how to start." }, "Leah"));
    for (const at of [60_000, 9 * 60_000, TIME_LIMITS.endAtMs, DUE_MS - 1]) {
      s.set(T0 + at);
      expect(await s.sweep()).toMatchObject({ due: 0, ended: 0 });
      expect(s.row(view.id)).toMatchObject({ status: "live", revision: r.view.revision });
    }
    s.set(T0 + 9 * 60_000);
    const back = ok(await s.calls.input(view.id, r.view.revision, { type: "child", text: "16" }, "Leah"));
    expect(back.output.say.length).toBeGreaterThan(0);
  });

  it("ends nothing the child could still use: after the time limit, the child's next message ends the chat itself", async () => {
    const s = setup();
    const view = await s.chat();
    s.set(T0 + TIME_LIMITS.endAtMs + 1000);
    const late = ok(await s.calls.input(view.id, view.revision, { type: "child", text: "16" }, "Leah"));
    expect(late.view).toMatchObject({ status: "ended", outcome: { reason: "time_limit" } });
  });

  it("ends an abandoned chat once, with its learning event, its parent note and its profile rebuild, and asks no model", async () => {
    const s = setup();
    const view = await s.chat();
    const r = ok(await s.calls.input(view.id, view.revision, { type: "child", text: "I don't know how to start." }, "Leah"));
    const askedBefore = s.asked();
    expect(abandonedAt(liveSweepCall(s.row(view.id)))).toBe(T0 + DUE_MS);
    s.set(T0 + DUE_MS);
    expect(await s.sweep()).toEqual({ due: 1, ended: 1, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false });
    const ended = s.row(view.id);
    expect(ended).toMatchObject({ status: "ended", live: null, notePending: null });
    expect(ended.outcome?.reason).toBe("time_limit");
    expect(ended.learningEventId).not.toBeNull();
    expect(ended.revision).toBeGreaterThan(r.view.revision);
    expect(await s.events()).toHaveLength(1);
    expect(s.note).toHaveBeenCalledTimes(1);
    expect(s.rebuild).toHaveBeenCalledTimes(1);
    expect(s.asked()).toBe(askedBefore);

    s.advance(15 * 60_000);
    expect(await s.sweep()).toEqual({ due: 0, ended: 0, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false });
    expect(s.row(view.id).revision).toBe(ended.revision);
    expect(await s.events()).toHaveLength(1);
    expect(s.note).toHaveBeenCalledTimes(1);
    expect(s.rebuild).toHaveBeenCalledTimes(1);
  });

  it("ends each call once when two sweeps run at the same time", async () => {
    const s = setup();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const v = await s.chat();
      ids.push(v.id);
      s.advance(1000);
    }
    s.set(T0 + DUE_MS + 10_000);
    const results = await Promise.all([s.sweep(), s.sweep()]);
    expect(total(results, "due")).toBe(6);
    expect(total(results, "ended")).toBe(3);
    expect(total(results, "conflicts")).toBe(3);
    expect(total(results, "failed")).toBe(0);
    for (const id of ids) expect(s.row(id)).toMatchObject({ status: "ended", live: null });
    expect(await s.events()).toHaveLength(3);
    expect([...s.notes.keys()].sort()).toEqual([...ids].sort());
    for (const id of ids) expect(s.row(id).notePending).toBeNull();
  });

  it("ends a crashed voice call from its stored connection time", async () => {
    const s = setup();
    const id = "00000000-0000-4000-8000-0000000000aa";
    ok(await s.calls.startVoice({ id, kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" }));
    const opened = await s.calls.openVoice(id, PROVIDERS, "Leah");
    if (!opened.ok) throw new Error(opened.error);
    const call = opened.call;
    await call.connection("agent_joined");
    await call.connection("child_joined");
    await call.start();
    for (let i = 0; i < 6; i++) {
      s.advance(5000);
      await call.connection("agent_joined");
    }
    await call.settled();
    const lastRenewal = s.now();

    const due = abandonedAt(liveSweepCall(s.row(id)));
    expect(due).toBe(Date.parse(s.row(id).startedAt!) + DUE_MS);
    s.set(due - 1);
    expect(await s.sweep()).toMatchObject({ due: 0, ended: 0 });
    s.set(due);
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 1 });
    const ended = s.row(id);
    expect(ended).toMatchObject({ status: "ended", live: null });
    const started = Date.parse(ended.startedAt!);
    expect(ended.connectedSeconds).toBeGreaterThanOrEqual(Math.floor((lastRenewal - started) / 1000));
    expect(ended.connectedSeconds).toBeLessThanOrEqual(Math.ceil((lastRenewal + 15_000 - T0) / 1000));
    expect(await call.tick()).toMatchObject({ say: [], ended: false });
    expect(s.row(id).revision).toBe(ended.revision);
  });

  it("ends a crashed short voice call only once no worker can still run it, never counting it as failed", async () => {
    const s = setup();
    const view = ok(await s.calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1", limitMs: 2 * 60_000 })).view;
    const opened = await s.calls.openVoice(view.id, PROVIDERS, "Leah");
    if (!opened.ok) throw new Error(opened.error);
    await opened.call.start();
    await opened.call.settled();
    const started = Date.parse(s.row(view.id).startedAt!);
    for (const at of [2 * 60_000 + SWEEP_GRACE_MS, TIME_LIMITS.endAtMs + 60_000 - 1]) {
      s.set(started + at);
      expect(await s.sweep()).toEqual({ due: 0, ended: 0, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false });
    }
    s.set(started + TIME_LIMITS.endAtMs + 60_000);
    expect(await s.sweep()).toEqual({ due: 1, ended: 1, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false });
    expect(s.row(view.id).status).toBe("ended");
  });

  it("ends a voice call Maya never joined, with no learning event, after the same limit from when it was made", async () => {
    const s = setup();
    const view = ok(await s.calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" })).view;
    s.set(T0 + DUE_MS - 1);
    expect(await s.sweep()).toMatchObject({ due: 0 });
    s.set(T0 + DUE_MS);
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 1 });
    expect(s.row(view.id)).toMatchObject({ status: "ended", learningEventId: null, connectedSeconds: 0 });
    expect(s.row(view.id).outcome?.reason).toBe("technical_issue");
    expect(await s.events()).toHaveLength(0);
  });

  it("counts without ending on a dry run, and starts no end after its deadline", async () => {
    const s = setup();
    const view = await s.chat();
    s.set(T0 + DUE_MS);
    expect(await s.sweep({ dry: true })).toMatchObject({ due: 1, ended: 0 });
    expect(await s.sweep({ deadline: s.now() })).toMatchObject({ due: 1, ended: 0, left: 1 });
    expect(s.row(view.id)).toMatchObject({ status: "live", revision: view.revision });
  });

  it("finishes an ended call whose learning event, rebuild or note was cut off after the end was stored (review P1)", async () => {
    const s = setup();
    const view = await s.chat();
    s.set(T0 + DUE_MS);
    s.faults.event = 1;
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 1 });
    const cut = s.row(view.id);
    expect(cut).toMatchObject({ status: "ended", learningEventId: null });
    expect(cut.live).not.toBeNull();
    expect(await s.events()).toHaveLength(0);

    s.advance(SWEEP_GRACE_MS - 1);
    expect(await s.sweep()).toMatchObject({ due: 0, retried: 0 });
    s.advance(1);
    expect(await s.sweep()).toMatchObject({ due: 1, retried: 1, failed: 0 });
    const done = s.row(view.id);
    expect(done).toMatchObject({ status: "ended", live: null, notePending: null });
    expect(done.learningEventId).not.toBeNull();
    expect(done.profileRebuiltAt).not.toBeNull();
    expect(await s.events()).toHaveLength(1);

    s.advance(SWEEP_GRACE_MS);
    expect(await s.sweep()).toMatchObject({ due: 0, retried: 0 });
    expect(s.row(view.id).revision).toBe(done.revision);
  });

  it("retries a failed profile rebuild of an ended call, for a day after the end and no longer", async () => {
    const s = setup();
    const first = await s.chat();
    s.set(T0 + DUE_MS);
    s.faults.rebuild = 1;
    await s.sweep();
    expect(s.row(first.id).profileRebuiltAt).toBeNull();
    s.advance(SWEEP_GRACE_MS);
    expect(await s.sweep()).toMatchObject({ retried: 1 });
    expect(s.row(first.id).profileRebuiltAt).not.toBeNull();

    const second = await s.chat();
    s.advance(DUE_MS);
    s.faults.rebuild = 1_000;
    await s.sweep();
    s.advance(24 * 60 * 60_000);
    expect(await s.sweep()).toMatchObject({ retried: 1 });
    s.advance(1);
    const before = s.rebuild.mock.calls.length;
    expect(await s.sweep()).toMatchObject({ retried: 0 });
    expect(s.rebuild.mock.calls.length).toBe(before);
    expect(s.row(second.id).profileRebuiltAt).toBeNull();
  });

  it("goes on past calls it cannot end, so the next one is still reached (review P2)", async () => {
    const s = setup();
    const ids: string[] = [];
    for (let i = 0; i <= SWEEP_BATCH; i++) {
      ids.push((await s.chat()).id);
      s.advance(1);
    }
    for (const id of ids.slice(0, SWEEP_BATCH)) s.fenced.add(id);
    s.set(T0 + DUE_MS + 1000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await s.sweep()).toMatchObject({ due: SWEEP_BATCH + 1, ended: 1, failed: SWEEP_BATCH });
    expect(s.row(ids[SWEEP_BATCH]).status).toBe("ended");
  });

  it("keeps its place between runs, so calls it can never end do not keep a later call live forever (#586)", async () => {
    const s = setup();
    const ids: string[] = [];
    for (let i = 0; i <= SWEEP_BATCH * SWEEP_PAGES; i++) {
      ids.push((await s.chat()).id);
      s.advance(1);
    }
    const last = ids[ids.length - 1];
    for (const id of ids.slice(0, -1)) s.fenced.add(id);
    s.set(T0 + DUE_MS + 10_000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await s.sweep()).toMatchObject({ ended: 0, failed: SWEEP_BATCH * SWEEP_PAGES });
    s.advance(15 * 60_000);
    expect(await s.sweep()).toMatchObject({ ended: 1 });
    expect(s.row(last).status).toBe("ended");
    s.advance(15 * 60_000);
    expect(await s.sweep()).toMatchObject({ ended: 0, failed: SWEEP_BATCH * SWEEP_PAGES });
  });

  it("goes past a call whose end uses the whole run, so the call after it ends on the next run (#586)", async () => {
    const s = setup();
    const first = (await s.chat()).id;
    s.advance(1);
    const second = (await s.chat()).id;
    s.set(T0 + DUE_MS + 10_000);
    const real = mayaCalls(sweepSeams(s.seams));
    let slow = 0;
    const calls: typeof real = {
      ...real,
      input: async (id, revision, input, name) => {
        if (id !== first) return real.input(id, revision, input, name);
        slow++;
        s.advance(SWEEP_START_MS + 1);
        throw new Error("maya call update: statement timeout");
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const run = () => s.sweep({ calls, deadline: s.now() + SWEEP_START_MS });
    expect(await run()).toMatchObject({ due: 2, ended: 0, failed: 1, left: 1 });
    expect(await run()).toMatchObject({ ended: 1, failed: 0 });
    expect(s.row(second).status).toBe("ended");
    expect(slow).toBe(1);
    await run();
    expect(slow).toBe(2);
    expect(s.row(first).status).toBe("live");
  });

  it("tries an older failed call again though a new call becomes due on every run (#586 review)", async () => {
    const s = setup();
    const a = (await s.chat()).id;
    s.advance(1);
    await s.chat();
    s.advance(1);
    await s.chat();
    const real = mayaCalls(sweepSeams(s.seams));
    const tries = new Map<string, number>();
    const calls: typeof real = {
      ...real,
      input: async (id, revision, input, name) => {
        tries.set(id, (tries.get(id) ?? 0) + 1);
        if (id === a && tries.get(id) === 1) throw new Error("maya call update: connection lost");
        s.advance(SWEEP_START_MS + 1);
        return real.input(id, revision, input, name);
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let run = 0; run < 10; run++) {
      const at = T0 + DUE_MS + 10_000 + run * 15 * 60_000;
      s.set(at);
      await s.chat();
      await s.sweep({ calls, deadline: at + SWEEP_START_MS });
    }
    expect(tries.get(a)).toBeGreaterThanOrEqual(2);
    expect(s.row(a).status).toBe("ended");
  });

  it("goes on from the oldest call when its place cannot be read or stored in time (#586 review)", async () => {
    const s = setup();
    const view = await s.chat();
    s.set(T0 + DUE_MS);
    const never = () => new Promise<never>(() => {});
    const source = { ...s.inner, readPlace: never, writePlace: never };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source, clock: s.now, timeLimitMs: 2000, placeTimeoutMs: 20 });
    expect(result).toMatchObject({ due: 1, ended: 1, cut: false });
    expect(s.row(view.id).status).toBe("ended");
  });

  it("stops at its whole time limit when a place read or write is still waiting (#586 review 2)", async () => {
    const s = setup();
    await s.chat();
    s.set(T0 + DUE_MS);
    const never = () => new Promise<never>(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const source of [{ ...s.inner, readPlace: never }, { ...s.inner, writePlace: never }]) {
      const started = Date.now();
      const result = await sweepAbandonedCalls({ calls: mayaCalls(sweepSeams(s.seams)), source, clock: s.now, timeLimitMs: 30, placeTimeoutMs: 5000 });
      expect(Date.now() - started).toBeLessThan(1000);
      expect(result.cut).toBe(true);
    }
  });

  it("counts the final speech after a solved outcome when the sweep ends a voice call its worker could not (#586 review)", async () => {
    const s = setup();
    const view = ok(await s.calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" })).view;
    const opened = await s.calls.openVoice(view.id, PROVIDERS, "Leah");
    if (!opened.ok) throw new Error(opened.error);
    const call = opened.call;
    await call.connection("agent_joined");
    await call.connection("child_joined");
    await call.start();
    for (const text of ["I got 66.", "Because the ones made a ten, so I carried it.", "I wrote it."]) {
      if (call.ended) break;
      await call.connection("agent_joined");
      s.advance(6000);
      await call.child(text);
    }
    await call.settled();
    expect(call.ended).toBe(true);
    for (let i = 0; i < 2; i++) {
      s.advance(5000);
      await call.connection("agent_joined");
    }
    const leftAt = s.now();
    await call.connection("child_left");
    s.faults.read = 1;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await call.end({ reason: "child_stopped" });
    const live = s.row(view.id);
    expect(live.status).toBe("live");

    s.set(abandonedAt(liveSweepCall(live)));
    expect(await s.sweep()).toMatchObject({ ended: 1 });
    const ended = s.row(view.id);
    expect(ended.outcome?.reason).toBe("solved");
    expect(ended.connectedSeconds).toBe(Math.round((leftAt - T0) / 1000));
  });

  it("a restarted voice worker does not end its call at 0 seconds when the connection times cannot be read; the sweep ends it from them later (#586)", async () => {
    const s = setup();
    const view = ok(await s.calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" })).view;
    const crashed = await s.calls.openVoice(view.id, PROVIDERS, "Leah");
    if (!crashed.ok) throw new Error(crashed.error);
    await crashed.call.connection("agent_joined");
    await crashed.call.connection("child_joined");
    await crashed.call.start();
    for (let i = 0; i < 6; i++) {
      s.advance(5000);
      await crashed.call.connection("agent_joined");
    }
    await crashed.call.settled();
    const restarted = await s.calls.openVoice(view.id, PROVIDERS, "Leah");
    if (!restarted.ok) throw new Error(restarted.error);
    s.faults.read = 1;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await restarted.call.end({ detail: "the worker stopped" });
    const live = s.row(view.id);
    expect(live).toMatchObject({ status: "live", connectedSeconds: null });
    expect(restarted.call.lost).toBe(true);

    s.set(abandonedAt(liveSweepCall(live)));
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 1, failed: 0 });
    expect(s.row(view.id).connectedSeconds).toBeGreaterThan(0);
  });

  it("does not end a voice call while its connection times cannot be read, and ends it from them later (review P2)", async () => {
    const s = setup();
    const view = ok(await s.calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" })).view;
    const opened = await s.calls.openVoice(view.id, PROVIDERS, "Leah");
    if (!opened.ok) throw new Error(opened.error);
    await opened.call.connection("agent_joined");
    await opened.call.connection("child_joined");
    await opened.call.start();
    s.advance(5000);
    await opened.call.connection("agent_joined");
    await opened.call.settled();
    const live = s.row(view.id);
    s.set(abandonedAt(liveSweepCall(live)));
    s.faults.read = 1;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 0, failed: 1 });
    expect(s.row(view.id)).toMatchObject({ status: "live", revision: live.revision, connectedSeconds: null });
    expect(await s.sweep()).toMatchObject({ due: 1, ended: 1, failed: 0 });
    expect(s.row(view.id).connectedSeconds).toBeGreaterThan(0);
  });

  it("answers within its time limit even when an end does not come back (review P2)", async () => {
    const s = setup();
    await s.chat();
    s.set(T0 + DUE_MS);
    const hung = { ...s.calls, input: () => new Promise<never>(() => {}) };
    const started = Date.now();
    expect(await s.sweep({ calls: hung, timeLimitMs: 50 })).toMatchObject({ due: 1, ended: 0, cut: true });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("answers the reminder cron before its request times out", () => {
    const sql = readFileSync("supabase/migrations/20261011_add_reminder_cron.sql", "utf8");
    const cron = Number(/timeout_milliseconds := (\d+)/.exec(sql)?.[1]);
    expect(SWEEP_TIME_LIMIT_MS + 10_000).toBeLessThanOrEqual(cron);
    const route = readFileSync("src/app/api/reminders/route.ts", "utf8");
    expect(Number(/export const maxDuration = (\d+)/.exec(route)?.[1]) * 1000).toBeLessThanOrEqual(cron);
  });

  it("gives the sweep a model that cannot answer and no free-talk review, keeping each call's model id", async () => {
    const seams = sweepSeams({ ...({} as CallSeams), model: () => ruleMayaModel(), reviewer: () => ({}) as never });
    const m = seams.model("fake")!;
    expect(m.id).toBe(ruleMayaModel().id);
    await expect(m.propose({} as never, new AbortController().signal)).rejects.toThrow();
    expect(seams.reviewer?.("fake")).toBeNull();
  });
});
