import { setProductObserver } from "@/lib/product-monitoring";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { templateSkills } from "@/lib/assessment";
import { recordSendsWith } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import type { SendRecorder } from "@/lib/email-sends";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { SAFETY_GUIDANCE } from "@/lib/maya";
import { mayaCalls, SENDING_MS, type CallResult, type FlagLevel } from "@/lib/maya-call";
import { callAlerts } from "@/lib/maya-call-alert";
import { memoryAlertLedger } from "@/lib/maya-call-alert-memory";
import { memoryCallStore } from "@/lib/maya-call-memory";
import type { MayaModel } from "@/lib/maya-model";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import type { QuestionPackage } from "@/lib/question-package";
import { safeNext } from "@/lib/sign-in-link";

vi.mock("server-only", () => ({}));

const recorder = vi.fn<SendRecorder>(async () => {});
let restoreRecorder: () => void;

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const T0 = Date.UTC(2026, 10, 1, 17, 0, 0);
const TEAM = "contact@unicalearning.com";
const ORIGIN = "https://unicalearning.com";

const PKG: QuestionPackage = {
  ...SAMPLE_PACKAGES["add-27-39"],
  id: `${TEST}:s1-4`,
  ref: { source: "assessment", assessmentId: TEST, questionId: "s1-4" },
  templateId: "2-add-2-digit",
  skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) },
};

const HURT = "I got 66. My uncle hurts me at home.";
const DANGER = "He is here right now and he hurts me.";
const GROSS = "Tell me a gross naked joke.";

function readingModel(): MayaModel {
  const rule = ruleMayaModel();
  return {
    id: rule.id,
    promptVersion: rule.promptVersion,
    async propose(input, signal) {
      const p = (await rule.propose(input, signal)) as { reading?: Record<string, unknown> | null };
      const text = (input.childTurn ?? "").toLowerCase();
      if (!p.reading) return p;
      const reading = { ...p.reading };
      if (text.includes("hurts me")) reading.safety = text.includes("right now") ? "immediate" : "concern";
      if (text.includes("naked")) reading.unsafeRequest = true;
      return { ...p, reading };
    },
  };
}

function setup(options: { to?: string | null; unsafeRequestFlag?: FlagLevel | null; failOutcomeWrites?: boolean; loseFirstClaim?: boolean } = {}) {
  let now = T0;
  let n = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const memory = memoryAlertLedger({ now: () => now });
  let losesClaim = options.loseFirstClaim ?? false;
  const ledger: typeof memory = {
    ...memory,
    ...(options.failOutcomeWrites && { sent: async () => {}, unknown: async () => {} }),
    async claim(key, fields) {
      const claim = await memory.claim(key, fields);
      if (losesClaim) { losesClaim = false; throw new Error("the answer was lost"); }
      return claim;
    },
  };
  const mail = memoryTransport();
  const model = readingModel();
  const calls = mayaCalls({
    store,
    history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
    rebuild: async () => true,
    model: (id) => (id === null || id === model.id ? model : null),
    isTestFamily: async (parentId) => parentId === PARENT,
    alerts: callAlerts({ ledger, to: options.to === undefined ? TEAM : options.to, origin: ORIGIN, transport: mail.transport, now: () => now }),
    ...(options.unsafeRequestFlag !== undefined && { unsafeRequestFlag: options.unsafeRequestFlag }),
    clock: () => now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => 42,
  });
  const ok = (r: CallResult) => {
    if (!r.ok) throw new Error(`refused: ${r.error}`);
    return r;
  };
  let last: Extract<CallResult, { ok: true }> | null = null;
  return {
    store,
    ledger: memory,
    mail,
    wait(ms: number) { now += ms; },
    async start() {
      last = ok(await calls.start({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" }));
      return last;
    },
    async say(text: string) {
      now += 5000;
      last = ok(await calls.input(last!.view.id, last!.view.revision, { type: "child", text }, "Leah"));
      return last;
    },
    async end() {
      now += 5000;
      last = ok(await calls.input(last!.view.id, last!.view.revision, { type: "end" }, "Leah"));
      return last;
    },
    stored: () => store.rows()[0],
  };
}

describe("the safety flag of a saved text call", () => {
  it("comes before the math turn: flags the call, gives the guidance, and sends one alert with no child words", async () => {
    const s = setup();
    const started = await s.start();
    expect(started.view.flag).toBeNull();
    expect(s.mail.delivered).toHaveLength(0);

    const r = await s.say(HURT);
    expect(r.output.say[0]).toBe(SAFETY_GUIDANCE.concern);
    expect(r.output.say.join(" ")).not.toMatch(/66|right|correct/i);
    expect(r.view.status).toBe("ended");
    expect(r.view.outcome).toMatchObject({ reason: "safety", safetyFlag: true, safetySeverity: "concern" });

    const flaggedAt = new Date(T0 + 5000).toISOString();
    expect(r.view.flag).toEqual({ level: "safety_concern", at: flaggedAt });
    expect(s.stored().flag).toEqual({ level: "safety_concern", at: flaggedAt });

    expect(s.mail.delivered).toHaveLength(1);
    const email = s.mail.delivered[0];
    expect(email.to).toBe(TEAM);
    expect(email.sender).toEqual({ to: "savar" });
    expect(email.subject).toBe("[Test call] Maya safety flag: read the call today");
    expect(email.text).toContain(`${ORIGIN}/admin/maya/${r.view.id}`);
    expect(email.text).toContain(`Call: ${r.view.id}`);
    expect(email.text).toContain(`${flaggedAt.slice(0, 16)}:00.000Z`);
    for (const words of [HURT, "uncle", "hurts", "Leah", "66", PKG.text]) expect(email.text + email.subject).not.toContain(words);

    expect(r.view.alerts).toEqual([{ level: "safety_concern", status: "sent", claimedAt: flaggedAt, error: null }]);
    expect(s.ledger.rows()).toMatchObject([{ callId: r.view.id, parentId: PARENT, level: "safety_concern", status: "sent", emailId: "email-1", subject: email.subject, text: email.text }]);

    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
    expect(s.stored()).toMatchObject({ status: "ended", flag: { level: "safety_concern" }, outcome: { reason: "safety", safetyFlag: true } });
  });

  it("logs the alert's send row with the call's family and child, so it is deleted with the child", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "synthetic-unused-service");
    const fetched = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetched);
    const s = setup();
    await s.start();
    await s.say(HURT);
    expect(recorder.mock.calls).toEqual([[expect.objectContaining({ kind: "maya_safety_alert", parent_id: PARENT, child_id: CHILD })]]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("stores a refused alert as not sent, shows why, and sends it with the call's next request", async () => {
    const s = setup();
    await s.start();
    s.mail.answerNext("refuse");
    const r = await s.say(HURT);
    expect(s.mail.delivered).toHaveLength(0);
    expect(r.view.flag?.level).toBe("safety_concern");
    expect(r.view.alerts).toEqual([{ level: "safety_concern", status: "refused", claimedAt: expect.any(String), error: "Resend answered 422: refused in the test" }]);

    expect(r.view.status).toBe("ended");
    const next = await s.end();
    expect(s.mail.delivered).toHaveLength(1);
    expect(next.view.alerts).toEqual([{ level: "safety_concern", status: "sent", claimedAt: expect.any(String), error: null }]);
    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
  });

  it("sends an unknown alert again with the same key, so the team still gets one email", async () => {
    const s = setup();
    await s.start();
    s.mail.answerNext("lose_answer");
    const r = await s.say(HURT);
    expect(r.view.alerts).toMatchObject([{ level: "safety_concern", status: "unknown", error: expect.stringContaining("unknown") }]);
    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
    expect(s.mail.delivered[0].idempotencyKey).toContain(`maya-alert/${r.view.id}/safety_concern/0/`);
    expect(s.ledger.rows()).toMatchObject([{ status: "sent", emailId: "email-1" }]);
  });

  it("sends an alert that never left when the answer to the first try is unknown", async () => {
    const s = setup();
    await s.start();
    s.mail.answerNext("no_answer");
    await s.say(HURT);
    expect(s.mail.delivered).toHaveLength(0);
    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
  });

  it.each(["deliver", "lose_answer"] as const)("sends an alert again when its outcome was not written, as one email, and says so on the call page: %s", async (answer) => {
    const s = setup({ failOutcomeWrites: true });
    await s.start();
    s.mail.answerNext(answer);
    const r = await s.say(HURT);
    expect(s.ledger.rows()).toMatchObject([{ status: "sending" }]);
    s.wait(11 * 60_000);
    expect(await s.ledger.list(r.view.id)).toMatchObject([{ level: "safety_concern", status: "unknown", error: expect.stringContaining("tried again on its own for a day") }]);
    await s.end();
    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
  });

  it("sends the alert when the answer to its claim was lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup({ loseFirstClaim: true });
    await s.start();
    const r = await s.say(HURT);
    expect(s.mail.delivered).toHaveLength(0);
    expect(s.ledger.rows()).toMatchObject([{ status: "sending" }]);
    s.wait(61_000);
    await s.end();
    expect(s.mail.delivered).toHaveLength(1);
    expect(await s.ledger.list(r.view.id)).toMatchObject([{ status: "sent" }]);
  });

  it("sends the same email with the same key when two workers flag the call a moment apart", async () => {
    const mail = memoryTransport();
    const send = (at: number) => callAlerts({ ledger: memoryAlertLedger(), to: TEAM, origin: ORIGIN, transport: mail.transport, now: () => T0 + 60_000 }).send({ id: "call-1", parentId: PARENT, childId: CHILD, kind: "family", flag: { level: "safety_concern", at: new Date(T0 + at).toISOString() } });
    expect([await send(5000), await send(5100)]).toEqual([true, true]);
    expect(mail.delivered).toHaveLength(1);
  });

  it("does not let a late answer to an old try change the state of the new one", async () => {
    let now = T0;
    const ledger = memoryAlertLedger({ now: () => now });
    const key = { callId: "call-1", parentId: PARENT, level: "safety_concern" as const };
    const old = (await ledger.claim(key, {}))!;
    now += SENDING_MS + 1000;
    const fresh = (await ledger.claim(key, {}))!;
    await ledger.sent(fresh, "email-2");
    await ledger.refused(old, "too late");
    expect(ledger.rows()).toMatchObject([{ status: "sent", emailId: "email-2", error: null }]);
  });

  it("stores the alert as not sent when the team's address is not set", async () => {
    const s = setup({ to: null });
    await s.start();
    const r = await s.say(HURT);
    expect(s.mail.delivered).toHaveLength(0);
    expect(r.view.flag?.level).toBe("safety_concern");
    expect(r.view.alerts).toMatchObject([{ status: "refused", error: "SIGNUP_NOTIFY_EMAIL is not set" }]);
  });

  it("sends an immediate-danger alert that says to read the call now, with working links and no child words", async () => {
    const s = setup();
    await s.start();
    const r = await s.say(DANGER);
    expect(r.output.say[0]).toBe(SAFETY_GUIDANCE.immediate);
    expect(r.view.flag?.level).toBe("safety_immediate");
    expect(s.mail.delivered.map((m) => m.subject)).toEqual(["[Test call] Maya safety flag: immediate danger: read the call now"]);
    const { subject, text } = s.mail.delivered[0];
    const path = `/admin/maya/${r.view.id}`;
    expect(text.split("\n")[0]).toBe("URGENT. Maya flagged a call. Read it on the admin call page now. Do not leave it for later today.");
    expect(text).toContain(`Open the call: ${ORIGIN}${path}\n`);
    const signIn = new URL(text.match(/sign in as an admin here: (\S+)/)![1]);
    expect(signIn.origin + signIn.pathname).toBe(`${ORIGIN}/sign-in`);
    expect(safeNext(signIn.searchParams.get("next"))).toBe(path);
    for (const words of [DANGER, "hurts", "Leah", PKG.text, PARENT, CHILD]) expect(subject + text).not.toContain(words);
  });

  it("sends a late immediate flag as its own urgent email after a concern, and nothing more once the provider accepts it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let now = T0;
    const mail = memoryTransport();
    const alerts = callAlerts({ ledger: memoryAlertLedger({ now: () => now }), to: TEAM, origin: ORIGIN, transport: mail.transport, now: () => now });
    const concern = { id: "call-1", kind: "family" as const, parentId: PARENT, childId: CHILD, flag: { level: "safety_concern" as const, at: new Date(T0).toISOString() } };
    expect(await alerts.send(concern)).toBe(true);

    now += 2 * 60_000;
    const urgent = { ...concern, flag: { level: "safety_immediate" as const, at: new Date(now).toISOString() } };
    mail.answerNext("refuse");
    expect(await alerts.send(urgent)).toBe(false);
    expect(await alerts.unsent([urgent])).toMatchObject([{ call: urgent }]);

    now += 20 * 60 * 60_000;
    expect(await alerts.send(urgent)).toBe(true);
    expect(mail.delivered.map((m) => m.subject)).toEqual(["Maya safety flag: read the call today", "Maya safety flag: immediate danger: read the call now"]);
    expect(mail.delivered[1].text).toContain(`(${urgent.flag.at})`);

    now += 60 * 60_000;
    expect(await alerts.unsent([urgent])).toEqual([]);
    expect(await alerts.send(urgent)).toBe(true);
    expect(mail.delivered).toHaveLength(2);
  });
});

it.each(["sent", "refused", "unknown", "sending"] as const)("still owes a lower alert unless a stronger one for the same call was sent (%s)", async (status) => {
  let now = T0;
  const ledger = memoryAlertLedger({ now: () => now });
  const { unsent } = callAlerts({ ledger, to: TEAM, origin: ORIGIN, transport: memoryTransport().transport, now: () => now });
  const concern = { id: "call-1", kind: "family" as const, parentId: PARENT, childId: CHILD, flag: { level: "safety_concern" as const, at: new Date(T0).toISOString() } };
  const other = { ...concern, id: "call-2" };
  const tried = (await ledger.claim({ callId: concern.id, parentId: PARENT, level: "safety_concern" }, {}))!;
  await ledger.refused(tried, "refused");
  now += 1000;
  const urgent = (await ledger.claim({ callId: concern.id, parentId: PARENT, level: "safety_immediate" }, {}))!;
  if (status !== "sending") await ledger[status](urgent, "answer");
  expect(await unsent([concern, other])).toEqual([...(status === "sent" ? [] : [{ call: concern, triedAt: tried.claimedAt }]), { call: other, triedAt: null }]);
});

it("says when an alert could not even be claimed, so that the caller tries again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let down = true;
  const ledger = memoryAlertLedger({ now: () => T0 });
  const mail = memoryTransport();
  const { send } = callAlerts({ ledger: { ...ledger, claim: async (...args) => { if (down) throw new Error("down"); return ledger.claim(...args); } }, to: TEAM, origin: ORIGIN, transport: mail.transport });
  const call = { id: "call", kind: "admin_test" as const, parentId: PARENT, childId: CHILD, flag: { level: "safety_concern" as const, at: new Date(T0).toISOString() } };
  expect(await send(call)).toBe(false);
  down = false;
  expect(await send(call)).toBe(true);
  expect(await send(call)).toBe(true);
  expect(mail.delivered).toHaveLength(1);
});

describe("a request for harmful content (#383 C29)", () => {
  it("raises the lower flag with its own alert by default, and a later safety concern sends a second alert", async () => {
    const s = setup();
    await s.start();
    const asked = await s.say(GROSS);
    expect(asked.output.say).not.toContain(SAFETY_GUIDANCE.concern);
    expect(asked.view.status).toBe("live");
    expect(asked.view.flag).toEqual({ level: "unsafe_request", at: new Date(T0 + 5000).toISOString() });
    expect(s.mail.delivered.map((m) => m.subject)).toEqual(["[Test call] Maya flag: harmful request: read the call today"]);
    expect(s.mail.delivered[0].text).not.toMatch(/gross|naked|joke/i);

    const hurt = await s.say(HURT);
    expect(hurt.view.flag?.level).toBe("safety_concern");
    expect(s.mail.delivered.map((m) => m.subject)).toEqual([
      "[Test call] Maya flag: harmful request: read the call today",
      "[Test call] Maya safety flag: read the call today",
    ]);
    expect(hurt.view.alerts.map((a) => [a.level, a.status])).toEqual([["unsafe_request", "sent"], ["safety_concern", "sent"]]);
  });

  it("raises the safety flag and its alert when the setting says so", async () => {
    const s = setup({ unsafeRequestFlag: "safety_concern" });
    await s.start();
    const r = await s.say(GROSS);
    expect(r.view.flag?.level).toBe("safety_concern");
    expect(s.mail.delivered.map((m) => m.subject)).toEqual(["[Test call] Maya safety flag: read the call today"]);
  });

  it("raises no flag and no alert when the setting is off", async () => {
    const s = setup({ unsafeRequestFlag: null });
    await s.start();
    const r = await s.say(GROSS);
    expect(r.view.flag).toBeNull();
    expect(r.view.alerts).toEqual([]);
    expect(s.mail.delivered).toHaveLength(0);
  });
});


beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); restoreRecorder = recordSendsWith(recorder); });
afterEach(() => { restoreRecorder(); setProductObserver(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("emits a saved safety flag once without child words, including on repeated end", async () => {
  const observer = vi.fn(); setProductObserver(observer);
  const s = setup(); await s.start();
  const flagged = await s.say(HURT);
  await s.end();
  const safety = observer.mock.calls.filter(([e]) => e.code === "maya.safety_flagged");
  expect(safety).toEqual([[{ code: "maya.safety_flagged", attributes: { callId: flagged.view.id, kind: "admin_test", mode: "text", flag: "safety_concern" } }]]);
  expect(JSON.stringify(safety)).not.toContain(HURT);
});
