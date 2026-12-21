import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startAttempt } from "./test-client";
import type { TablesInsert } from "@/lib/database";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb, frozenBank, levelIdOf } = await import("./attempt.fixtures");
const { recordSendsWith, sendEmail } = await import("@/lib/email-delivery");
const { memoryTransport } = await import("@/lib/email-delivery-memory");
const { SECRET_SEND_KINDS } = await import("@/lib/email-send-kinds");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { clearLocalChildName, localChildNameKey, parseResumeParams, resolveResumeState, saveLocalChildName } = await import("./resume-client");
const { resumeLinkUrl, sendResumeLinkEmail } = await import("./resume-email");
const { resumeLinkRoute } = await import("./resume-route");
const { resumePageState, startAttemptRoute, submitAnswerRoute } = await import("./routes");
const { readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { generateAttemptToken } = await import("./token");
const { V2_GLOBAL_RESUME_WINDOW_MINUTES } = await import("./types");
type AssessmentV2Store = import("./types").AssessmentV2Store;
type EmailMessage = import("@/lib/email-delivery").EmailMessage;

const HOUR = 3_600_000;
const MINUTE = 60_000;
const T0 = Date.parse("2026-12-04T17:00:00.000Z");
const ORIGIN = "https://unicalearning.test";
const EMAIL = "priya.parent@family.example";

interface StoreCase { name: string; make(): { store: AssessmentV2Store; dump(): string; status(id: string): unknown; sends(): unknown[] } }

const CASES: StoreCase[] = [
  {
    name: "memoryAssessmentV2Store",
    make() {
      const store = memoryAssessmentV2Store();
      return {
        store, dump: () => JSON.stringify([[...store.attempts.values()], [...store.answers.values()], store.resumeSends]),
        status: (id) => store.attempts.get(id)?.status, sends: () => store.resumeSends,
      };
    },
  },
  {
    name: "supabaseAssessmentV2Store (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      return {
        store: supabaseAssessmentV2Store(fake.db), dump: () => JSON.stringify([fake.attempts, fake.answers, fake.resumeSends]),
        status: (id) => fake.attempts.find((row) => row.id === id)?.status, sends: () => fake.resumeSends,
      };
    },
  },
];

let bank: MemoryBankStore;
let twoId: string;

beforeAll(async () => {
  const built = await frozenBank();
  bank = built.bank;
  twoId = levelIdOf(built.two);
}, 180_000);

let rows: TablesInsert<"email_sends">[];
let restoreRecorder: () => void;
beforeEach(() => {
  rows = [];
  restoreRecorder = recordSendsWith(async (row) => { rows.push(row); });
  vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-3");
});
afterEach(() => {
  restoreRecorder();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(CASES)("resume and the finish-later email over $name", ({ make }) => {
  let store: AssessmentV2Store;
  let dump: () => string;
  let status: (id: string) => unknown;
  let sends: () => unknown[];
  let clock: number;
  let mail: ReturnType<typeof memoryTransport>;
  const deps = (token: string) => ({ store, bankStore: bank, now: () => clock, newSeed: () => 7, newToken: () => token });
  const send = (message: EmailMessage) => sendEmail(message, { transport: mail.transport });

  beforeEach(() => {
    ({ store, dump, status, sends } = make());
    clock = T0;
    mail = memoryTransport();
  });

  async function pinned(id: string): Promise<LadderInput> {
    const read = await readLadderAtVersions(bank, (await store.readAttempt(id))!.attempt.ladderVersions);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    return read;
  }

  const boxesFor = (ladder: LadderInput, questionId: string) => {
    const key = ladder.answers[questionId];
    return key.levelId === twoId ? [...key.boxes] : key.boxes.map((box, i) => (i === 0 ? `${Number(box) + 1}` : box));
  };

  async function start(token = generateAttemptToken()) {
    const started = await startAnonymousAttempt({ grade: 4, ...deps(token) });
    if (!started.ok) throw new Error(started.message);
    return started;
  }

  async function run(pauseAfter: number, pauseMs: number) {
    const { attemptId, token } = await start("same-token");
    const ladder = await pinned(attemptId);
    const asked: string[] = [];
    let view = await readAttempt({ attemptId, token, ...deps(token) });
    while (view.ok && view.view.status === "in_progress") {
      if (asked.length === pauseAfter) {
        clock += pauseMs;
        const resumed = await readAttempt({ attemptId, token, ...deps(token) });
        expect(resumed).toEqual(view);
      }
      const questionId = view.view.question.question.id;
      asked.push(questionId);
      clock += 10_000;
      view = await submitAttemptAnswer({ attemptId, token, questionId, boxes: boxesFor(ladder, questionId), timeMs: 9000, ...deps(token) });
    }
    if (!view.ok || view.view.status !== "completed") throw new Error("the test did not finish");
    return { asked, result: view.view.result };
  }

  it("resumes within 24 hours with the same questions, none twice, and the identical result", async () => {
    const straight = await run(-1, 0);
    expect(straight.asked.length).toBeGreaterThan(3);
    clock = T0;
    const half = Math.floor(straight.asked.length / 2);
    const paused = await run(half, 24 * HOUR - MINUTE);
    expect(new Set(paused.asked).size).toBe(paused.asked.length);
    expect(paused.asked).toEqual(straight.asked);
    expect(JSON.stringify(paused.result)).toBe(JSON.stringify(straight.result));
  }, 120_000);

  it("expires 24 hours and 1 ms after the last answer, refuses answers and sends no email", async () => {
    const { attemptId, token, question } = await start();
    const ladder = await pinned(attemptId);
    clock += 10_000;
    const first = await submitAttemptAnswer({ attemptId, token, questionId: question.question.id, boxes: boxesFor(ladder, question.question.id), timeMs: 9000, ...deps(token) });
    if (!first.ok || first.view.status !== "in_progress") throw new Error("expected a next question");
    const nextId = first.view.question.question.id;
    clock += 24 * HOUR + 1;
    expect(await sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send })).toMatchObject({ ok: false, code: "expired", status: 410 });
    expect(status(attemptId)).toBe("expired");
    expect(await readAttempt({ attemptId, token, ...deps(token) })).toMatchObject({ ok: true, view: { status: "expired", answeredCount: 1 } });
    expect(await submitAttemptAnswer({ attemptId, token, questionId: nextId, boxes: boxesFor(ladder, nextId), timeMs: 9000, ...deps(token) })).toMatchObject({ ok: false, code: "expired", status: 410 });
    expect(await sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send })).toMatchObject({ ok: false, code: "expired", status: 410 });
    expect(mail.delivered).toEqual([]);
    expect(rows).toEqual([]);
  });

  it("emails the resume link once and stores the address nowhere", async () => {
    const { attemptId, token, resumeUntil } = await start();
    const sent = await sendResumeLinkEmail({ attemptId, token, email: `  ${EMAIL} `, origin: ORIGIN, store, now: () => clock, send });
    expect(sent).toEqual({ ok: true, resumeUntil });
    expect(mail.delivered).toHaveLength(1);
    const [message] = mail.delivered;
    expect(message.to).toBe(EMAIL);
    expect(message.subject).toBe("Finish your child's math test");
    expect(message.text).toContain("If you didn't ask for this email, you can ignore it.\n\nFinish the test:");
    expect(message.log).toBeUndefined();
    const url = resumeLinkUrl(ORIGIN, attemptId, token);
    expect(message.text).toContain(url);
    expect(message.html).toContain(url.replace("&", "&amp;"));
    expect(message.text).toMatch(/24 hours after the last answer/);
    expect(message.text).toMatch(/first name again/);
    expect(`${message.subject}${message.text.replace(url, "")}`).not.toMatch(/pagewise|attempt|token/i);
    expect(parseResumeParams(new URL(url).searchParams)).toEqual({ attemptId, token });
    expect(SECRET_SEND_KINDS).toContain("assessment_v2_resume_link");
    expect(rows).toEqual([{
      kind: "assessment_v2_resume_link", parent_id: null, child_id: null, outcome: "sent", email_id: "email-1", error: null, from_address: '"Cedric and Savar, co-founders of Unica Learning" <contact@unicalearning.com>',
      to_address: null, reply_to: null, subject: null, text_body: null, html_body: null,
    }]);
    expect(JSON.stringify(rows)).not.toContain("family.example");
    expect(dump()).not.toMatch(/family\.example|priya/i);
  });

  it("sends at most 3 resume links an attempt: the 4th is refused with 429 and sends nothing", async () => {
    const { attemptId, token } = await start();
    const ask = () => sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send });
    for (let i = 0; i < 3; i++) expect(await ask()).toMatchObject({ ok: true });
    expect(await ask()).toMatchObject({ ok: false, code: "rate_limited", status: 429 });
    expect(mail.delivered).toHaveLength(3);
    expect(dump()).not.toMatch(/family\.example|priya/i);
  });

  it("sends at most 3 resume links for a burst of 5 requests at once, and refuses the rest with 429", async () => {
    const { attemptId, token } = await start();
    const done = await Promise.all(Array.from({ length: 5 }, () => sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send })));
    expect(done.filter((one) => one.ok)).toHaveLength(3);
    expect(done.filter((one) => !one.ok)).toEqual(Array.from({ length: 2 }, () => expect.objectContaining({ ok: false, code: "rate_limited", status: 429 })));
    expect(mail.delivered).toHaveLength(3);
    expect(dump()).not.toMatch(/family\.example|priya/i);
  });

  it("caps resume links across new attempts in a sliding window, keeping only send times, and sends again after it", async () => {
    const limits = { maxSends: 3, globalMax: 4, windowMinutes: V2_GLOBAL_RESUME_WINDOW_MINUTES };
    const ask = (attempt: { attemptId: string; token: string }) =>
      sendResumeLinkEmail({ ...attempt, email: EMAIL, origin: ORIGIN, store, now: () => clock, send, limits });
    for (let i = 0; i < 2; i++) {
      const attempt = await start();
      clock += MINUTE;
      expect(await ask(attempt)).toMatchObject({ ok: true });
      expect(await ask(attempt)).toMatchObject({ ok: true });
    }
    const fresh = await start();
    expect(await ask(fresh)).toMatchObject({ ok: false, code: "rate_limited", status: 429 });
    expect(mail.delivered).toHaveLength(4);
    expect(sends()).toHaveLength(4);
    expect(JSON.stringify(sends())).not.toMatch(/@|family|priya/i);
    clock = T0 + MINUTE + V2_GLOBAL_RESUME_WINDOW_MINUTES * MINUTE + 1;
    expect(await ask(fresh)).toMatchObject({ ok: true });
    expect(mail.delivered).toHaveLength(5);
    expect(sends()).toHaveLength(3);
    expect(dump()).not.toMatch(/family\.example|priya/i);
  });

  it.each(["refused", "unknown"] as const)("keeps the address and the token out of the send log and the server log when a send is %s", async (outcome) => {
    const { attemptId, token } = await start();
    const echo = { send: async (m: EmailMessage) => ({ status: outcome, error: `Rejected ${m.to}: ${m.text}` }) };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const sent = await sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send: (m) => sendEmail(m, { transport: echo }) });
    expect(sent).toMatchObject({ ok: false, code: "email_failed", status: 502 });
    expect(rows).toEqual([expect.objectContaining({ kind: "assessment_v2_resume_link", outcome, error: outcome, to_address: null, text_body: null })]);
    const written = JSON.stringify([rows, logged.mock.calls]);
    expect(logged).toHaveBeenCalledWith("[assessment-v2] resume link email failed:", outcome);
    for (const secret of [EMAIL, token, encodeURIComponent(token)]) expect(written).not.toContain(secret);
  });

  it("keeps the same attributed attempt when a family opens a resume link on another device", async () => {
    const token = generateAttemptToken();
    const capture = vi.fn(async () => {});
    const routeDeps = () => ({ ...deps(token), capture });
    const gate = async () => ({ open: true, parentId: null });
    const landing = "/math-assessment/us";
    const response = await startAttemptRoute(new Request(ORIGIN, {
      method: "POST",
      headers: { cookie: "unica_activity_consent=granted", "x-assessment-source": "chatgpt:tag:other", "x-assessment-page": landing },
      body: JSON.stringify({ grade: 3 }),
    }), gate, routeDeps);
    expect(response.status).toBe(201);
    const { attemptId } = await response.json();
    expect(capture).toHaveBeenCalledWith(attemptId, { channel: "chatgpt", evidence: "tag", landing });

    clock += HOUR;
    const link = new URL(resumeLinkUrl(ORIGIN, attemptId, token));
    expect(await resumePageState(link.searchParams, gate, routeDeps)).toMatchObject({ kind: "test", attemptId });
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("blocks a new guest start while the existing token resumes and submits", async () => {
    const { attemptId, token, question } = await start();
    const gate = () => assessmentV2Access(process.env, { signedIn: async () => null, db: null });
    const routeDeps = vi.fn(() => deps(token));
    const request = (body: unknown, bearer = token) => new Request(ORIGIN, {
      method: "POST", headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify(body),
    });
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    const before = dump();
    for (const body of [{ grade: 3 }, { grade: 3, attemptId }]) {
      const paused = await startAttemptRoute(request(body), gate, routeDeps);
      expect(paused.status).toBe(409);
      expect(paused.headers.get("cache-control")).toBe("no-store");
      expect(await paused.json()).toEqual({ error: "signup_paused" });
    }
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "off");
    const closed = await startAttemptRoute(request({ grade: 3 }), gate, routeDeps);
    expect(closed.status).toBe(404);
    expect(await closed.json()).toEqual({ error: "not_found" });
    expect(routeDeps).not.toHaveBeenCalled();
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
    expect(await resumePageState(new URLSearchParams({ attempt: attemptId, token: generateAttemptToken() }), gate, routeDeps)).toEqual({ kind: "missing" });
    expect(dump()).toBe(before);
    expect(await resumePageState(new URLSearchParams({ attempt: attemptId, token }), gate, routeDeps)).toMatchObject({ kind: "test", attemptId, token });
    const questionId = question.question.id;
    const boxes = boxesFor(await pinned(attemptId), questionId);
    const answer = { questionId, boxes, timeMs: 9000 };
    expect((await submitAnswerRoute(request(answer, generateAttemptToken()), attemptId, gate, routeDeps)).status).toBe(404);
    const continued = await submitAnswerRoute(request(answer), attemptId, gate, routeDeps);
    expect(continued.status).toBe(200);
    expect(await continued.json()).toMatchObject({ attemptId, answeredCount: 1 });

    vi.stubEnv("SIGNUP_PAUSE_FROM", "");
    const afterRollback = await startAttemptRoute(request({ grade: 3 }), gate, () => deps(generateAttemptToken()));
    expect(afterRollback.status).toBe(201);
    const body = await afterRollback.clone().json();
    expect(body.attemptId).not.toBe(attemptId);
    const fetchStub = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(afterRollback);
    try {
      expect(await startAttempt(3)).toEqual({ ok: true, body });
    } finally {
      fetchStub.mockRestore();
    }
  });

  it("refuses a wrong token, an unknown attempt, a finished test, a bad address and a closed gate, sending nothing", async () => {
    const { attemptId, token } = await start();
    const ask = (extra: Record<string, unknown>) => sendResumeLinkEmail({ attemptId, token, email: EMAIL, origin: ORIGIN, store, now: () => clock, send, ...extra });
    expect(await ask({ token: generateAttemptToken() })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await ask({ token: null })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await ask({ attemptId: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    for (const email of ["not-an-email", "", "a@b", 42, null, `${"a".repeat(320)}@x.example`, "pri\0ya@family.example"]) {
      expect(await ask({ email })).toMatchObject({ ok: false, code: "bad_request", status: 400 });
    }
    const post = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
      new Request(`${ORIGIN}/api/assessment-v2/attempts/${attemptId}/resume-link`, { method: "POST", body: JSON.stringify(body), headers });
    const routeDeps = () => deps(token);
    const closed = () => assessmentV2Access({ ASSESSMENT_V2_ENABLED: "off" }, { signedIn: async () => null, db: null });
    const visitor = () => assessmentV2Access({}, { signedIn: async () => null, db: null });
    const open = async () => ({ open: true, parentId: null });
    const options = { origin: () => ORIGIN, send };
    expect((await resumeLinkRoute(post({ email: EMAIL }), attemptId, closed, routeDeps, options)).status).toBe(404);
    expect((await resumeLinkRoute(post({ email: EMAIL }), attemptId, visitor, routeDeps, options)).status).toBe(404);
    expect((await resumeLinkRoute(post({ email: EMAIL }, {}), attemptId, open, routeDeps, options)).status).toBe(404);
    expect((await resumeLinkRoute(post({ email: EMAIL, firstName: "Asha" }), attemptId, open, routeDeps, options)).status).toBe(400);
    expect((await resumeLinkRoute(post({ email: "nope" }), attemptId, open, routeDeps, options)).status).toBe(400);
    expect((await resumeLinkRoute(post({ email: EMAIL }), "not-a-uuid", open, routeDeps, options)).status).toBe(404);
    expect(mail.delivered).toEqual([]);
    const ok = await resumeLinkRoute(post({ email: EMAIL }, { "x-attempt-token": token }), attemptId, open, routeDeps, options);
    expect(ok.status).toBe(200);
    const text = await ok.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["ok", "resumeUntil"]);
    expect(text).not.toContain(token);
    expect(text).not.toContain("family.example");
    mail.delivered.length = 0;
    rows.length = 0;
    mail.answerNext("refuse");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ask({})).toMatchObject({ ok: false, code: "email_failed", status: 502 });
    const ladder = await pinned(attemptId);
    let view = await readAttempt({ attemptId, token, ...deps(token) });
    while (view.ok && view.view.status === "in_progress") {
      const questionId = view.view.question.question.id;
      clock += 10_000;
      view = await submitAttemptAnswer({ attemptId, token, questionId, boxes: boxesFor(ladder, questionId), timeMs: 9000, ...deps(token) });
    }
    expect(view.ok && view.view.status).toBe("completed");
    expect(await ask({})).toMatchObject({ ok: false, code: "not_in_progress", status: 409 });
    expect(mail.delivered).toEqual([]);
    expect(dump()).not.toMatch(/family\.example/);
  }, 60_000);
});

describe("cross-device resume (resume-client)", () => {
  const ID = "3f2b8c1e-5d4a-4b6f-9e2d-1a7c0b9e8f61";
  const TOKEN = "A".repeat(43);
  const memoryStorage = () => {
    const map = new Map<string, string>();
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  };

  it("reads the attempt and token of a resume link and refuses malformed ones", () => {
    expect(parseResumeParams(new URLSearchParams({ attempt: ID, token: TOKEN }))).toEqual({ attemptId: ID, token: TOKEN });
    for (const params of [{ attempt: "nope", token: TOKEN }, { attempt: ID, token: "short" }, { attempt: ID, token: `${TOKEN}!` }, { attempt: ID }, { token: TOKEN }] as Record<string, string>[]) {
      expect(parseResumeParams(new URLSearchParams(params))).toBeNull();
    }
  });

  it("gives the saved first name on the same device and asks again on another", () => {
    const same = memoryStorage();
    expect(saveLocalChildName(ID, "  Asha  ", same)).toBe(true);
    expect(same.map.get(localChildNameKey(ID))).toBe("Asha");
    expect(localChildNameKey(ID)).toBe(`unica_v2_child_name:${ID}`);
    expect(resolveResumeState(ID, same)).toEqual({ childFirstName: "Asha", needsFirstName: false });
    const other = memoryStorage();
    expect(resolveResumeState(ID, other)).toEqual({ childFirstName: null, needsFirstName: true });
    saveLocalChildName(ID, "Asha", other);
    expect(resolveResumeState(ID, other)).toEqual({ childFirstName: "Asha", needsFirstName: false });
    expect([...other.map.keys()]).toEqual([localChildNameKey(ID)]);
    expect(clearLocalChildName(ID, other)).toBe(true);
    expect(resolveResumeState(ID, other).needsFirstName).toBe(true);
  });

  it("asks for the name when storage is missing or throws", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(resolveResumeState(ID, broken)).toEqual({ childFirstName: null, needsFirstName: true });
    expect(saveLocalChildName(ID, "Asha", broken)).toBe(false);
    expect(resolveResumeState(ID, null)).toEqual({ childFirstName: null, needsFirstName: true });
  });
});
