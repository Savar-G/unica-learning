import { createHash } from "node:crypto";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import { BC, DAY, GOALS, HOUR, LINK_SECRET, T0, reportClaimEnv, reportProfile } from "./report-claim.fixtures";
import { reportClaimLinkToken, reportEmail, reportLinkExpiresAt, reportSummary, V2_GLOBAL_REPORT_EMAIL_MAX, V2_MAX_REPORT_EMAILS } from "./report-email";
import { readTokenReportRoute, reportDeliveryRoute, sendReportRoute } from "./report-route";
import { pendingEmailOf, sendAttemptReport, SESSION_CHANGED_MESSAGE, type ReportSendDeps, type ReportSession } from "./report-send";
import { hashAttemptToken } from "./token";

const ORIGIN = "https://unicalearning.com";
const EMAIL = "Priya@Family.ca";
const SIGNED_OUT: ReportSession = { parentId: null, emailVerified: false, email: null };
const BODY = { email: EMAIL, firstName: " Asha ", region: BC, goals: GOALS };

const VIEW = {
  attemptId: "a", childName: "Asha", grade: 4, dateLabel: "December 5, 2026", regionLabel: "British Columbia", status: "placed", verdict: "on",
  headline: "Level 4 looks like the right place for Asha to start.", subline: "Level 4 matches Asha's school grade (Grade 4).",
  workingLevelLabel: "Level 4", startTopicLabel: "Fractions of a set", earlySignNote: null, whereText: "", gaps: [], gapsNote: "", levelFacts: [], factsLine: "", reportOnlyNote: null,
} as V2ReportView;

let env: ReturnType<typeof reportClaimEnv>;
let sent: EmailMessage[];
let outcome: SendResult;


function deps(over: Partial<ReportSendDeps> = {}): ReportSendDeps {
  return {
    claimStore: env.reports.claimStore,
    reportStore: env.reports,
    deliveryStore: env.deliveries,
    liveAccountEmail: async (id) => env.reports.authEmails.get(id) ?? null,
    // The view names the child and region it was given, so a test sees which send's values built it.
    tokenView: async (_id, _token, child) => ({ ...VIEW, childName: child.firstName, regionLabel: child.subdivision }),
    accountView: async () => VIEW,
    now: () => env.clock.now,
    linkSecret: LINK_SECRET,
    afterResponse: (work) => { void work(); },
    send: async (message) => { sent.push(message); return outcome; },
    ...over,
  };
}
const send = (attempt: { id: string; token: string | null }, session = SIGNED_OUT, body: Record<string, unknown> = BODY, over: Partial<ReportSendDeps> = {}) =>
  sendAttemptReport({ attemptId: attempt.id, token: attempt.token, session, body, origin: ORIGIN, ...deps(over) });

beforeEach(() => {
  env = reportClaimEnv();
  sent = [];
  outcome = { status: "sent", emailId: "email-1" };
});
afterEach(() => vi.restoreAllMocks());

describe("the report email of a signed-out parent", () => {
  it("records the pending claim with the email in lower case, then sends the report with a one-time save link (RC-2, RC-24)", async () => {
    const attempt = env.seed();
    expect(await send(attempt)).toEqual({ ok: true, path: "link", attemptId: attempt.id, email: "sent", view: { ...VIEW, childName: "Asha", regionLabel: "BC" } });
    expect(await env.reports.openClaim(attempt.id)).toMatchObject({ email: "priya@family.ca", firstName: "Asha", province: "BC", country: "CA", subdivision: "BC" });
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message.to).toBe("priya@family.ca");
    expect(message.log).toEqual({ kind: "assessment_v2_report", parentId: null, childId: null });
    // The token rides in the fragment, which no request carries (review finding 2).
    const { token, hash } = reportClaimLinkToken(LINK_SECRET, attempt.id, reportProfile(EMAIL.toLowerCase()));
    expect(message.text).toContain(`${ORIGIN}/start/save#t=${token}`);
    expect(`${message.text}${message.html}`).not.toMatch(/[?&]t=/);
    // The claim link is never the attempt token, and the database keeps only its hash.
    expect(`${message.text}${message.html}`).not.toContain(attempt.token);
    const row = env.reports.pending.get(attempt.id)!;
    expect(row.linkTokenHash).not.toBe(hashAttemptToken(attempt.token));
    expect(row.linkTokenHash).toBe(hash);
  });

  it("RC-24: gives each attempt and inbox a stable HMAC credential with a SHA-256 hash", () => {
    const attempt = env.seed();
    const tokens = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const attemptId = i % 2 ? attempt.id : crypto.randomUUID();
      const email = `parent-${i}@example.ca`;
      const { token, hash } = reportClaimLinkToken(LINK_SECRET, attemptId, reportProfile(email));
      expect(reportClaimLinkToken(LINK_SECRET, attemptId, reportProfile(email))).toEqual({ token, hash });
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
      expect(token).not.toBe(attempt.token);
      tokens.add(token);
    }
    expect(tokens.size).toBe(50);
  });

  it.each([
    ["a wrong token", (a: { id: string; token: string }) => ({ id: a.id, token: "x".repeat(43) }), {}, 404],
    ["no token", (a: { id: string; token: string }) => ({ id: a.id, token: null }), {}, 404],
    ["a missing attempt", () => ({ id: crypto.randomUUID(), token: "x".repeat(43) }), {}, 404],
    ["a test in progress", (a: { id: string; token: string }) => a, { status: "in_progress" as const }, 409],
    ["an expired test", (a: { id: string; token: string }) => a, { status: "expired" as const }, 410],
    ["a claimed test", (a: { id: string; token: string }) => a, { parentId: crypto.randomUUID(), childId: crypto.randomUUID() }, 409],
  ])("RC-3: records nothing and sends nothing for %s", async (_label, ref, seed, status) => {
    const attempt = env.seed(seed);
    expect(await send(ref(attempt))).toMatchObject({ ok: false, status });
    expect(env.reports.pending.size).toBe(0);
    expect(env.reports.sends).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("refuses a body with another field, a bad email or no first name, and records nothing", async () => {
    const attempt = env.seed();
    for (const body of [{ ...BODY, existingChildId: crypto.randomUUID() }, { ...BODY, email: "parent@" }, { ...BODY, email: `${"a".repeat(196)}@x.ca` }, { ...BODY, firstName: "  " }]) {
      expect(await send(attempt, SIGNED_OUT, body)).toMatchObject({ ok: false, code: "bad_request" });
    }
    expect(env.reports.pending.size).toBe(0);
    expect(sent).toEqual([]);
  });

  it("RC-4, RC-6: a new send replaces the link, so only the newest emailed link finds its row", async () => {
    const attempt = env.seed();
    await send(attempt);
    await send(attempt, SIGNED_OUT, { ...BODY, email: "fixed@family.ca" });
    expect(await env.reports.linkByHash(reportClaimLinkToken(LINK_SECRET, attempt.id, reportProfile(EMAIL.toLowerCase())).hash)).toBeNull();
    expect(await env.reports.linkByHash(reportClaimLinkToken(LINK_SECRET, attempt.id, reportProfile("fixed@family.ca")).hash)).toMatchObject({ attemptId: attempt.id, open: { email: "fixed@family.ca" } });
  });

  it("RC-5: sends at most 3 emails an attempt; a refused send writes and sends nothing and the report still shows", async () => {
    const attempt = env.seed();
    for (let i = 1; i <= V2_MAX_REPORT_EMAILS; i++) expect(await send(attempt)).toMatchObject({ ok: true, email: "sent" });
    const before = structuredClone(env.reports.pending.get(attempt.id));
    expect(await send(attempt)).toMatchObject({ ok: true, path: "link", attemptId: attempt.id, email: "send_limit", view: { childName: "Asha" } });
    expect(env.reports.pending.get(attempt.id)).toEqual(before);
    expect(sent).toHaveLength(V2_MAX_REPORT_EMAILS);
  });

  it("RC-5: sends at most 20 emails across attempts in 10 minutes; a first send refused by the window writes nothing and still shows the report", async () => {
    for (let i = 0; i < V2_GLOBAL_REPORT_EMAIL_MAX; i++) expect(await send(env.seed())).toMatchObject({ ok: true, email: "sent" });
    const late = env.seed();
    const window = [...env.reports.sends];
    expect(await send(late)).toMatchObject({ ok: true, path: "link", email: "rate_limited", view: { childName: "Asha" } });
    expect(env.reports.sends).toEqual(window);
    expect(await env.reports.openClaim(late.id)).toBeNull();
    expect(sent).toHaveLength(V2_GLOBAL_REPORT_EMAIL_MAX);
    env.clock.now += 11 * 60_000;
    expect(await send(late)).toMatchObject({ ok: true, email: "sent" });
  });

  it("RC-5: whatever the order of sends over attempts, no attempt sends more than 3 and no 10 minutes more than 20", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(4), fc.nat(90_000)), { maxLength: 45 }), async (steps) => {
      env = reportClaimEnv();
      sent = [];
      const attempts = Array.from({ length: 5 }, () => env.seed({ startedAt: new Date(T0).toISOString() }));
      const at: number[] = [];
      const per = new Map<string, number>();
      for (const [which, wait] of steps) {
        env.clock.now += wait;
        const before = sent.length;
        await send(attempts[which]);
        if (sent.length > before) { at.push(env.clock.now); per.set(attempts[which].id, (per.get(attempts[which].id) ?? 0) + 1); }
      }
      expect(Math.max(0, ...per.values())).toBeLessThanOrEqual(V2_MAX_REPORT_EMAILS);
      for (const t of at) expect(at.filter((u) => u > t - 10 * 60_000 && u <= t).length).toBeLessThanOrEqual(V2_GLOBAL_REPORT_EMAIL_MAX);
    }), { numRuns: 40 });
  });

  it("RC-7: the link lives until min(now + 7 days, start + 7 days), never past the unsaved test's deletion", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 14 * DAY }), (sinceStart) => {
      const startedAt = new Date(T0).toISOString();
      const now = T0 + sinceStart;
      const expires = Date.parse(reportLinkExpiresAt(now, startedAt));
      expect(expires).toBeLessThanOrEqual(T0 + 7 * DAY);
      expect(expires).toBeLessThanOrEqual(now + 7 * DAY);
      expect([T0 + 7 * DAY, now + 7 * DAY]).toContain(expires);
    }));
  });

  it("RC-7: a test past keeping cannot record a claim", async () => {
    const attempt = env.seed({ startedAt: new Date(T0 - 8 * DAY).toISOString() });
    expect(await send(attempt)).toMatchObject({ ok: false, code: "expired" });
    expect(sent).toEqual([]);
  });

  it("RC-22: a failed send logs only its outcome, never the address, the link or a token", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    outcome = { status: "refused", error: `Invalid to: priya@family.ca for ${ORIGIN}/start/save#t=${"link-1".padEnd(43, "x")}` };
    const attempt = env.seed();
    expect(await send(attempt)).toMatchObject({ ok: true, email: "failed" });
    expect(errors).toHaveBeenCalledWith("[assessment-v2] report email failed:", "refused");
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/priya|family\.ca|link-1|start\/save/);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(attempt.token);
  });
});

describe("the report email of a signed-in parent", () => {
  it("RC-19: claims at once and sends one email to the account's address with a plain report link, and none on a retry", async () => {
    const parentId = env.addParent("owner@family.ca");
    const session = { parentId, emailVerified: true, email: "owner@family.ca" };
    const attempt = env.seed();
    const done = await send(attempt, session, { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email: "Owner@Family.ca" } });
    expect(done).toEqual({ ok: true, path: "account", attemptId: attempt.id, reportPath: `/account/report/${attempt.id}`, email: "sent" });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("owner@family.ca");
    expect(sent[0].text).toContain(`${ORIGIN}/account/report/${attempt.id}`);
    expect(sent[0].text).not.toMatch(/start\/save|t=/);
    expect(sent[0].log).toMatchObject({ kind: "assessment_v2_report", parentId });
    expect(env.reports.pending.size).toBe(0);
    expect(await send(attempt, session, { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email: "owner@family.ca" } })).toMatchObject({ ok: true, path: "account", email: "none" });
    expect(sent).toHaveLength(1);
  });

  it.each(["changed", "missing", "unchanged"] as const)("rechecks the live Auth address just before sending when it is %s", async (state) => {
    const email = "owner@family.ca";
    const parentId = env.addParent(email);
    const attempt = env.seed();
    const session = { parentId, emailVerified: true, email };
    const body = { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email } };
    const accountView = async () => {
      if (state === "changed") env.reports.authEmails.set(parentId, "new@family.ca");
      if (state === "missing") env.reports.authEmails.delete(parentId);
      return VIEW;
    };
    expect(await send(attempt, session, body, { accountView })).toMatchObject({ path: "account", email: state === "unchanged" ? "sent" : "failed" });
    expect(sent.map((message) => message.to)).toEqual(state === "unchanged" ? [email] : []);
    expect(env.attempts.attempts.get(attempt.id)?.parentId).toBe(parentId);
  });

  it("retries signed-in delivery after refusal without creating a second child", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const email = "owner@family.ca";
    const parentId = env.addParent(email);
    const attempt = env.seed();
    const session = { parentId, emailVerified: true, email };
    const body = { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email } };
    outcome = { status: "refused", error: "down" };
    expect(await send(attempt, session, body)).toMatchObject({ path: "account", email: "failed" });
    outcome = { status: "sent", emailId: "retry" };
    expect(await send(attempt, session, body)).toMatchObject({ path: "account", email: "sent" });
    expect(await send(attempt, session, body)).toMatchObject({ path: "account", email: "none" });
    expect(sent.map((message) => message.to)).toEqual([email, email]);
    expect(env.claims.children.size).toBe(1);
  });

  it.each([true, false])("refuses a team session before writing (has a parent row: %s)", async (isParent) => {
    const email = "team@family.ca";
    const parentId = isParent ? env.addParent(email) : null;
    const attempt = env.seed();
    const session = { parentId, emailVerified: true, email, restricted: true };
    const body = isParent ? { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email } } : BODY;
    expect(await send(attempt, session, body)).toMatchObject({ ok: false, code: "family_only" });
    expect(env.attempts.attempts.get(attempt.id)?.parentId).toBeNull();
    expect(env.reports.pending.size).toBe(0);
    expect(env.claims.children.size).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("RC-20: a signed-in parent with an unconfirmed email takes the link path to the typed address", async () => {
    const parentId = env.addParent("owner@family.ca");
    const attempt = env.seed();
    expect(await send(attempt, { parentId, emailVerified: false, email: "owner@family.ca" })).toMatchObject({ ok: true, path: "link" });
    expect(env.attempts.attempts.get(attempt.id)!.parentId).toBeNull();
    expect(sent.map((m) => m.to)).toEqual(["priya@family.ca"]);
  });

  it("RC-13: a signed-in claim closes the attempt's open pending row and erases its personal columns", async () => {
    const attempt = env.seed();
    await send(attempt);
    const parentId = env.addParent("owner@family.ca");
    await send(attempt, { parentId, emailVerified: true, email: "owner@family.ca" }, { firstName: "Asha", region: BC, goals: GOALS, account: { parentId, email: "owner@family.ca" } });
    const row = env.reports.pending.get(attempt.id)!;
    expect(row.closedAt).not.toBeNull();
    expect(row.profile).toBeNull();
    expect(await env.reports.openClaim(attempt.id)).toBeNull();
  });
});

// Review finding 3 (class: the destination the parent confirmed and the write use different session snapshots). The card
// sends what it showed; the server compares it with the live session and refuses with nothing written when they differ.
describe("the destination the card showed", () => {
  const A = { email: "a.parent@family.ca" };
  const B = { email: "b.parent@family.ca" };
  const fields = { firstName: "Asha", region: BC, goals: GOALS };
  it.each([
    ["A signed in, card showed A", "A", true, { account: "A" }, "account"],
    ["B signed in since, card showed A", "B", true, { account: "A" }, "session_changed"],
    ["A changed the address since, card showed the old one", "A*", true, { account: "A" }, "session_changed"],
    ["signed out since, card showed A", null, false, { account: "A" }, "session_changed"],
    ["A signed in since, card showed the field", "A", true, { email: "typed@else.ca" }, "session_changed"],
    ["A signed in unconfirmed, card showed the field", "A", false, { email: "typed@else.ca" }, "link"],
    ["A signed in unconfirmed, card showed A", "A", false, { account: "A" }, "session_changed"],
    ["signed out, card showed the field", null, false, { email: "typed@else.ca" }, "link"],
  ] as const)("%s → %s", async (_label, who, confirmed, shown, path) => {
    const ids = { A: env.addParent(A.email), B: env.addParent(B.email) };
    const session: ReportSession = who === null ? SIGNED_OUT
      : { parentId: ids[who === "A*" ? "A" : who], emailVerified: confirmed, email: who === "B" ? B.email : who === "A*" ? "a.new@family.ca" : A.email };
    const body = "account" in shown ? { ...fields, account: { parentId: ids.A, email: A.email } } : { ...fields, email: shown.email };
    const attempt = env.seed();
    const done = await send(attempt, session, body);
    if (path === "session_changed") {
      expect(done).toEqual({ ok: false, code: "session_changed", status: 409, message: SESSION_CHANGED_MESSAGE });
      expect(env.attempts.attempts.get(attempt.id)!.parentId).toBeNull();
      expect(env.reports.pending.size).toBe(0);
      expect(sent).toEqual([]);
      return;
    }
    expect(done).toMatchObject({ ok: true, path });
    expect(sent.map((m) => m.to)).toEqual([path === "account" ? A.email : "typed@else.ca"]);
    if (path === "account") expect(env.attempts.attempts.get(attempt.id)!.parentId).toBe(ids.A);
  });

  it("refuses a body that names both the account and an address, or a malformed account", async () => {
    const attempt = env.seed();
    const parentId = env.addParent(A.email);
    for (const body of [{ ...fields, email: A.email, account: { parentId, email: A.email } }, { ...fields, account: "yes" }, { ...fields, account: { parentId } }]) {
      expect(await send(attempt, { parentId, emailVerified: true, email: A.email }, body)).toMatchObject({ ok: false, code: "bad_request" });
    }
    expect(sent).toEqual([]);
  });
});

// Review finding 5 (class: a mutable row reread after the recipient is fixed). The email and the screen's report are built
// from the values this request recorded, so two overlapping sends never mix one's recipient with the other's child.
describe("overlapping sends", () => {
  it("delivers the same working link when a resend to the same inbox arrives first", async () => {
    const attempt = env.seed();
    let started!: () => void;
    let release!: () => void;
    const firstTransport = new Promise<void>((resolve) => { started = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const first = send(attempt, SIGNED_OUT, BODY, { send: async (message) => {
      started();
      await held;
      sent.push(message);
      return outcome;
    } });
    await firstTransport;
    try {
      await send(attempt, SIGNED_OUT, { ...BODY, email: ` ${EMAIL.toLowerCase()} ` });
    } finally { release(); }
    await first;
    const urls = sent.map((message) => message.text.match(/\/start\/save#t=([\w-]+)/)?.[1]);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBeTruthy();
    expect(urls[0]).toBe(urls[1]);
    for (const token of urls) {
      expect(await env.reports.linkByHash(createHash("sha256").update(token!).digest("hex"))).toMatchObject({ open: { email: EMAIL.toLowerCase() } });
    }
  });

  it.each([
    { field: "name", change: { firstName: "Bo" } },
    { field: "region", change: { region: { country: "US", subdivision: "WA" } } },
    { field: "goals", change: { goals: { ...GOALS, feeling: "enjoys" } } },
  ])("replaces the earlier link when the same inbox resends with different $field", async ({ change }) => {
    const attempt = env.seed();
    await send(attempt);
    const earlier = env.reports.pending.get(attempt.id)!.linkTokenHash;
    expect(await send(attempt, SIGNED_OUT, { ...BODY, ...change })).toMatchObject({ ok: true, email: "sent" });
    const current = env.reports.pending.get(attempt.id)!.linkTokenHash;
    expect(sent).toHaveLength(2);
    expect(current).not.toBe(earlier);
    expect(await env.reports.linkByHash(earlier)).toBeNull();
    expect(await env.reports.linkByHash(current)).toMatchObject({ attemptId: attempt.id });
  });

  it("registers after() at 750 ms and records a late refusal for the status route and resend", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const attempt = env.seed();
    const transport = Promise.withResolvers<SendResult>();
    const afterResponse = vi.fn<(work: () => Promise<void>) => void>();
    const replies: { email: string; deliveryId: string }[] = [];
    const gate = async () => ({ open: true, parentId: null });
    const headers = { Authorization: `Bearer ${attempt.token}` };
    const request = new Request(`${ORIGIN}/report`, { method: "POST", body: JSON.stringify(BODY), headers });
    const response = sendReportRoute(request, attempt.id, gate, async () => SIGNED_OUT,
      () => deps({ afterResponse, send: () => transport.promise }), () => ORIGIN).then(async (reply) => { replies.push(await reply.json()); });
    try {
      await vi.advanceTimersByTimeAsync(749);
      expect(replies).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(replies).toEqual([expect.objectContaining({ email: "sending", deliveryId: expect.any(String), view: expect.objectContaining({ childName: "Asha" }) })]);
      expect(afterResponse).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
      const { deliveryId } = replies[0];
      const poll = (headers?: HeadersInit) => reportDeliveryRoute(new Request(`${ORIGIN}/report?delivery=${deliveryId}`, { headers }), attempt.id, deliveryId, gate, deps);
      expect(await (await poll(headers)).json()).toEqual({ email: "sending" });
      expect((await poll()).status).toBe(404);
      transport.resolve({ status: "refused", error: "down" });
      await afterResponse.mock.calls[0][0]();
      expect(await (await poll(headers)).json()).toEqual({ email: "failed" });
      expect(await send(attempt)).toMatchObject({ email: "sent" });
    } finally {
      transport.resolve(outcome);
      await response;
      vi.useRealTimers();
    }
  });

  it("each email and report carries its own send's child, even when the other send replaced the row in between", async () => {
    const attempt = env.seed();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const reportStore = { ...env.reports, record: async (request: Parameters<typeof env.reports.record>[0]) => {
      const answer = await env.reports.record(request);
      if (request.email === "a@family.ca") await held;
      return answer;
    } };
    const first = send(attempt, SIGNED_OUT, { email: "a@family.ca", firstName: "Asha", region: BC, goals: GOALS }, { reportStore });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await send(attempt, SIGNED_OUT, { email: "b@family.ca", firstName: "Bo", region: { country: "US", subdivision: "WA" }, goals: GOALS }, { reportStore });
    release();
    const firstDone = await first;
    expect(firstDone).toMatchObject({ ok: true, view: { childName: "Asha", regionLabel: "BC" } });
    expect(second).toMatchObject({ ok: true, view: { childName: "Bo", regionLabel: "WA" } });
    expect(sent.map((m) => [m.to, m.subject])).toEqual([["b@family.ca", "Bo's math placement report"], ["a@family.ca", "Asha's math placement report"]]);
    expect(sent[1].text).not.toContain("Bo");
    // The row holds the later send; only its link works (RC-4).
    expect(await env.reports.openClaim(attempt.id)).toMatchObject({ email: "b@family.ca", firstName: "Bo" });
  });
});

// Review finding 8 (class: the report on screen depends on the email). Every limit and failure still answers the report.
describe("limits and failures", () => {
  it.each([
    { label: "the global window is full on the first send", setup: async () => { for (let i = 0; i < V2_GLOBAL_REPORT_EMAIL_MAX; i++) env.reports.sends.push(new Date(env.clock.now).toISOString()); }, email: "rate_limited", row: "none", emails: 0 },
    { label: "the attempt already sent 3", setup: async (a: { id: string; token: string }) => { for (let i = 0; i < 3; i++) await send(a); sent.length = 0; }, email: "send_limit", row: "old link works", emails: 0 },
    { label: "the first delivery fails", setup: async () => { outcome = { status: "refused", error: "down" }; }, email: "failed", row: "new link", emails: 1 },
    { label: "a resend's delivery fails", setup: async (a: { id: string; token: string }) => { await send(a); sent.length = 0; outcome = { status: "refused", error: "down" }; }, email: "failed", row: "old link works", emails: 1 },
    { label: "the address is a family's being deleted", setup: async () => { const id = env.addParent(EMAIL); env.reports.deletions.add(id); }, email: "refused", row: "none", emails: 0 },
  ] as const)("$label: answers the report with email $email ($row)", async ({ setup, email, row, emails }) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const attempt = env.seed();
    await setup(attempt);
    const done = await send(attempt);
    expect(done).toMatchObject({ ok: true, path: "link", email, view: { childName: "Asha" } });
    expect(sent).toHaveLength(emails);
    const open = await env.reports.openClaim(attempt.id);
    if (row === "none") expect(open).toBeNull();
    else {
      const { hash } = reportClaimLinkToken(LINK_SECRET, attempt.id, reportProfile(EMAIL.toLowerCase()));
      expect(await env.reports.linkByHash(hash)).toMatchObject({ open: { email: EMAIL.toLowerCase() } });
    }
  });
});

describe("the email copy", () => {
  it("holds a short summary with the child's first name and one link; the link email says how long the link works", () => {
    const link = reportEmail({ view: VIEW, childName: null, url: `${ORIGIN}/start/save#t=abc`, kind: "link" });
    expect(link.subject).toBe("Asha's math placement report");
    expect(reportSummary(VIEW)).toEqual([VIEW.headline, VIEW.subline, "Where to start: Level 4, Fractions of a set."]);
    for (const line of reportSummary(VIEW)) expect(link.text).toContain(line);
    expect(link.text).toContain("Save the report to your account");
    expect(link.text).toContain("The link works once. It stops working 7 days after the test started");
    const account = reportEmail({ view: VIEW, childName: null, url: `${ORIGIN}/account/report/a`, kind: "account" });
    expect(account.text).toContain("Open the report");
    expect(account.text).not.toContain("Save the report");
  });

  it("names the child from the screen when the report could not be read for the email", () => {
    const email = reportEmail({ view: null, childName: "Kai", url: `${ORIGIN}/start/save#t=abc`, kind: "link" });
    expect(email.subject).toBe("Kai's math placement report");
    expect(email.text).toContain(`${ORIGIN}/start/save#t=abc`);
  });

  it("keeps an address only as the column allows: trimmed, lower case, at most 200 characters", () => {
    fc.assert(fc.property(fc.emailAddress(), (raw) => {
      const kept = pendingEmailOf(`  ${raw} `);
      if (kept !== null) {
        expect(kept).toBe(kept.toLowerCase());
        expect(kept.length).toBeLessThanOrEqual(200);
        expect(kept).toMatch(/^[^@\s]+@[^@\s]+\.[^@\s]+$/);
      }
    }));
    expect(pendingEmailOf(" Priya@Family.CA ")).toBe("priya@family.ca");
  });
});

describe("the report routes", () => {
  const open = async () => ({ open: true, parentId: null });
  const closed = async () => ({ open: false, parentId: null });
  const post = (id: string, token: string | null, body: unknown = BODY) =>
    new Request(`${ORIGIN}/api/assessment-v2/attempts/${id}/report`, { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} });

  it("is not found while the switch is closed, and sends nothing", async () => {
    const attempt = env.seed();
    expect((await sendReportRoute(post(attempt.id, attempt.token), attempt.id, closed, async () => SIGNED_OUT, () => deps(), () => ORIGIN)).status).toBe(404);
    expect((await readTokenReportRoute(post(attempt.id, attempt.token), attempt.id, closed, async () => ({ status: "found", view: VIEW }))).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it("answers the path and the email state, never the token, the link or the address", async () => {
    const attempt = env.seed();
    const res = await sendReportRoute(post(attempt.id, attempt.token), attempt.id, open, async () => SIGNED_OUT, () => deps(), () => ORIGIN);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ path: "link", attemptId: attempt.id, email: "sent", view: { ...VIEW, childName: "Asha", regionLabel: "BC" } });
    expect(text).not.toMatch(new RegExp(`${attempt.token}|link-1|priya`, "i"));
  });

  it("RC-18: the token view reads the token from the header only, and answers found, saved or not found", async () => {
    const attempt = env.seed();
    const seen: (string | null)[] = [];
    const load = async (_id: string, token: string | null) => {
      seen.push(token);
      return token === attempt.token ? { status: "found" as const, view: VIEW } : { status: "not_found" as const };
    };
    const get = (headers: Record<string, string>, query = "") => new Request(`${ORIGIN}/api/assessment-v2/attempts/${attempt.id}/report${query}`, { headers });
    const found = await readTokenReportRoute(get({ authorization: `Bearer ${attempt.token}` }), attempt.id, open, load);
    expect(await found.json()).toEqual({ status: "found", view: VIEW });
    expect((await readTokenReportRoute(get({}, `?token=${attempt.token}`), attempt.id, open, load)).status).toBe(404);
    expect(seen).toEqual([attempt.token, null]);
    const saved = await readTokenReportRoute(get({ authorization: `Bearer ${attempt.token}` }), attempt.id, open, async () => ({ status: "saved" }));
    expect(await saved.json()).toEqual({ status: "saved", message: "This report is saved to an account. Sign in to see it." });
    expect((await readTokenReportRoute(get({}), attempt.id, open, async () => ({ status: "unavailable" }))).status).toBe(503);
  });

  it("tells a valid token holder to send the email again when there is no pending claim", async () => {
    const attempt = env.seed();
    const response = await readTokenReportRoute(
      new Request(`${ORIGIN}/report`, { headers: { Authorization: `Bearer ${attempt.token}` } }),
      attempt.id, open, async () => ({ status: "needs_send" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "needs_send", message: "Send the email again to open the report." });
  });

  it("answers 503 without the secret key, before reading the attempt", async () => {
    const attempt = env.seed();
    expect((await sendReportRoute(post(attempt.id, attempt.token), attempt.id, open, async () => SIGNED_OUT, () => null, () => ORIGIN)).status).toBe(503);
    expect(env.reports.pending.size).toBe(0);
  });
});

it("the global window drops sends older than 10 minutes, keeping only their times", async () => {
  const attempt = env.seed();
  await send(attempt);
  env.clock.now += HOUR;
  await send(env.seed());
  expect(env.reports.sends).toEqual([new Date(env.clock.now).toISOString()]);
});
