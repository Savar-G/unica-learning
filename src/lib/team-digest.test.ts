import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { adVisitRow } from "@/lib/ad-visits";
import { usageRow } from "@/lib/ai-usage";
import type { Database } from "@/lib/database";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { buildTeamDigest, campaignLabel, digestDay, digestPeriod, readFrom, teamDigestEmail, type TeamDigestRows } from "@/lib/team-digest";
import { emptyDigestRows, memoryTeamDigestStore } from "@/lib/team-digest-memory";
import { runTeamDigest } from "@/lib/team-digest-send";
import { teamDigestStore } from "@/lib/team-digest-store";

vi.mock("server-only", () => ({}));

// The team's daily digest (docs/team-digest.md) through its builder, its run and the in-memory store, with a passed-in clock.
const ORIGIN = "https://unicalearning.com";
const TO = "team@unicalearning.com";
/** 2026-11-<day> at hh:mm in Vancouver (permanent PDT, UTC-7, as the family time rules have it). */
const pt = (day: number, hh: number, mm = 0) => Date.UTC(2026, 10, day, hh + 7, mm);
const iso = (ms: number) => new Date(ms).toISOString();
// 2026-11-12 is a Thursday, 2026-11-13 a Friday.
const THURSDAY = "2026-11-12";
const FRIDAY = "2026-11-13";

const REAL = "11111111-aaaa-4aaa-8aaa-000000000001";
const TEST = "22222222-bbbb-4bbb-8bbb-000000000002";
const ADMIN = "33333333-cccc-4ccc-8ccc-000000000003";
const CHILD = "44444444-dddd-4ddd-8ddd-000000000004";

function rows(patch: Partial<TeamDigestRows>): TeamDigestRows {
  return { ...emptyDigestRows(), testFamilies: [TEST, ADMIN], ...patch };
}

describe("the digest period", () => {
  it("covers 7 a.m. Pacific the day before up to 7 a.m. Pacific, and adds the weeks on a Friday only", () => {
    const thu = digestPeriod(THURSDAY);
    expect([thu.from, thu.to]).toEqual([pt(11, 7), pt(12, 7)]);
    expect(thu.week).toBeNull();
    expect(readFrom(thu)).toBe(pt(11, 7));
    const fri = digestPeriod(FRIDAY);
    expect(fri.week).toEqual({ from: pt(6, 7), to: pt(13, 7), previousFrom: Date.UTC(2026, 9, 30, 14) });
    expect(readFrom(fri)).toBe(fri.week!.previousFrom);
  });
  it("is due from 7 a.m. Pacific", () => {
    expect(digestDay(pt(13, 6, 59))).toEqual({ day: FRIDAY, due: false });
    expect(digestDay(pt(13, 7))).toEqual({ day: FRIDAY, due: true });
  });
});

describe("the digest builder", () => {
  it("on an empty day says nothing is new and has no sections", () => {
    const d = buildTeamDigest(emptyDigestRows(), digestPeriod(THURSDAY));
    expect(d.sections).toEqual([]);
    expect(d.quiet).toBe(true);
    expect(d.week).toBeNull();
    const email = teamDigestEmail(d, ORIGIN);
    expect(email.subject).toBe("Unica daily digest 2026-11-12: nothing new");
    expect(email.text).toContain("Nothing new in the last day");
  });

  it("leaves test and admin families out of the family signals, and keeps only the period", () => {
    const at = iso(pt(12, 3));
    const d = buildTeamDigest(rows({
      signups: [{ parentId: REAL, at }, { parentId: TEST, at }, { parentId: ADMIN, at }, { parentId: REAL, at: iso(pt(10, 9)) }],
      finishedTests: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", parentId: TEST, at }],
      feedback: [{ parentId: TEST, status: "new", at }],
      workbookRuns: [{ id: "rrrrrrrr-0000-4000-8000-000000000001", childId: CHILD, parentId: TEST, status: "failed", at }],
      planStates: [{ childId: CHILD, parentId: TEST, kind: "payment_failed", eventAt: at }],
    }), digestPeriod(THURSDAY));
    expect(d.sections.map((s) => s.title)).toEqual(["New families"]);
    expect(d.sections[0].lines).toEqual([
      { text: "1 new parent signup", path: "/admin/dashboard" },
      { text: "Family 11111111", path: `/admin/parents/${REAL}` },
    ]);
  });

  it("keeps every safety alert, marks a test family's, and links each signal to its admin page", () => {
    const at = iso(pt(12, 1));
    const d = buildTeamDigest(rows({
      safetyAlerts: [{ callId: "cccccccc-0000-4000-8000-00000000000c", parentId: TEST, level: "safety_immediate", at }],
      emailProblems: [{ type: "bounced", parentId: REAL, at }, { type: "bounced", parentId: null, at }, { type: "complained", parentId: REAL, at }],
      feedback: [{ parentId: REAL, status: "new", at }, { parentId: REAL, status: "new", at }],
      scanWaiting: 3,
      workbookRuns: [{ id: "rrrrrrrr-0000-4000-8000-000000000001", childId: CHILD, parentId: REAL, status: "stale", at }],
      book1Pending: [{ draftId: "dddddddd-0000-4000-8000-000000000001", childId: CHILD, parentId: REAL, reason: "no-planning-capture", at }],
      planStates: [{ childId: CHILD, parentId: REAL, kind: "payment_failed", eventAt: iso(pt(1, 1)) }],
      planStarts: [{ parentId: REAL, state: "open", startedAt: iso(pt(10, 1)), finishedAt: null }, { parentId: REAL, state: "open", startedAt: iso(pt(12, 5)), finishedAt: null }],
      adVisits: [{ visitId: "v1", campaign: "bc-launch-test", at }, { visitId: "v2", campaign: "bc-launch-test", at }, { visitId: "v3", campaign: null, at }],
      adSteps: [{ visitId: "v1", step: "start_open", at }, { visitId: "v1", step: "code_sent", at }],
      aiUsage: [{ feature: "maya", provider: "openrouter", costUsd: 0.5, calls: 2, at }, { feature: "workbook", provider: "subscription", costUsd: null, calls: 1, at }],
    }), digestPeriod(THURSDAY));
    const section = (title: string) => d.sections.find((s) => s.title === title)!.lines;
    expect(section("Maya safety alerts")).toEqual([{ text: "immediate safety (test family), call cccccccc", path: "/admin/maya/cccccccc-0000-4000-8000-00000000000c" }]);
    expect(section("Email delivery problems")).toEqual([
      { text: "2 emails bounced", path: "/admin/emails" }, { text: "1 email marked as spam", path: "/admin/emails" },
    ]);
    expect(section("Parent feedback")).toEqual([{ text: "2 messages from 1 family", path: "/admin/feedback" }]);
    expect(section("Plans")).toEqual([
      { text: "Payment failed (now), child 44444444", path: `/admin/children/${CHILD}` },
      { text: "1 plan start open for more than 24 hours", path: "/admin/next-steps" },
    ]);
    expect(section("Waiting for the team").map((l) => l.path)).toEqual(["/admin/scans", "/admin/workbooks/runs/rrrrrrrr-0000-4000-8000-000000000001", "/admin/next-steps"]);
    expect(section("Ad visits by campaign").map((l) => l.text)).toEqual(["bc-launch-test: 2 visits, 1 opened /start, 1 got an email code", "(no campaign): 1 visit"]);
    expect(section("AI cost").map((l) => l.text)).toEqual([
      "USD 0.50 for 2 calls with a reported cost", "1 subscription call, no per-call charge", "maya: USD 0.50 for 2 calls", "workbook: 1 subscription call",
    ]);
    expect(d.quiet).toBe(false);
  });

  it("adds This week on a Friday: totals against the week before, and the rule-made things to look at", () => {
    const thisWeek = iso(pt(10, 12));
    const lastWeek = iso(pt(3, 12));
    const many = (n: number, at: string, parentId = REAL) => Array.from({ length: n }, () => ({ parentId, at }));
    const d = buildTeamDigest(rows({
      signups: [...many(2, thisWeek), ...many(6, lastWeek), ...many(9, thisWeek, TEST)],
      emailProblems: [{ type: "failed", parentId: REAL, at: thisWeek }, { type: "failed", parentId: REAL, at: thisWeek }, { type: "bounced", parentId: null, at: thisWeek }],
      aiUsage: [{ feature: "maya", provider: "openrouter", costUsd: 9, calls: 10, at: thisWeek }, { feature: "maya", provider: "openrouter", costUsd: 2, calls: 3, at: lastWeek }],
      adVisits: Array.from({ length: 20 }, (_, i) => ({ visitId: `w${i}`, campaign: "bc-round-3", at: thisWeek })),
    }), digestPeriod(FRIDAY));
    expect(d.weekly).toBe(true);
    expect(d.week!.current).toMatchObject({ signups: 2, finishedTests: 0, emailProblems: 3, adVisits: 20, adCodesSent: 0, aiCostUsd: 9 });
    expect(d.week!.previous).toMatchObject({ signups: 6, aiCostUsd: 2 });
    expect(d.week!.lookAt.map((l) => l.text)).toEqual([
      "2 families signed up this week and none finished a test.",
      "Signups fell from 6 to 2.",
      "3 emails had a delivery problem this week (last week 0).",
      "AI cost rose to USD 9.00 from USD 2.00.",
      'Campaign "bc-round-3" had 20 or more visits this week and no email code was sent.',
    ]);
    const email = teamDigestEmail(d, ORIGIN);
    expect(email.subject).toContain("with this week");
    expect(email.text).toContain("THIS WEEK");
    expect(email.text).toContain("- New parent signups: 2 (6)");
    expect(email.text).toContain(`THINGS TO LOOK AT\n- 2 families signed up this week and none finished a test: ${ORIGIN}/admin/dashboard`);
    expect(email.html).toContain("<h3 style=\"margin:24px 0 6px;font-size:15px\">This week</h3>");
  });

  it("puts no child name, parent email or message text in the email: the rows carry none, and the output holds only ids and counts", () => {
    const at = iso(pt(12, 2));
    // Extra fields a careless reader might pass through must not reach the email.
    const leaky = { parentId: REAL, status: "new", at, text: "My child Emma cannot log in", email: "parent@example.com", name: "Emma" };
    const d = buildTeamDigest(rows({ feedback: [leaky], signups: [leaky], finishedTests: [{ ...leaky, id: "aaaaaaaa-0000-4000-8000-000000000001" }] }), digestPeriod(FRIDAY));
    const email = teamDigestEmail(d, ORIGIN);
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toMatch(/Emma|example\.com|cannot log in|@/);
    }
  });

  it("never prints a campaign outside our tag style, and says when a read hit its row limit", () => {
    const at = iso(pt(12, 2));
    const d = buildTeamDigest(rows({ adVisits: [{ visitId: "x", campaign: "<b>x</b>", at }], capped: ["AI usage"] }), digestPeriod(THURSDAY));
    const email = teamDigestEmail(d, ORIGIN);
    expect(email.text).toContain("(other tagged visits): 1 visit");
    expect(email.html + email.text).not.toMatch(/<b>x|&lt;b&gt;/);
    expect(email.text).toContain("The AI usage read stopped at its row limit");
  });
});

describe("the digest run", () => {
  const setup = (data = emptyDigestRows()) => {
    const mail = memoryTransport();
    const db = memoryTeamDigestStore(data);
    const run = (now: number, enabled: string | undefined = "on") => runTeamDigest(db.store, now, { enabled, to: TO, origin: ORIGIN, transport: mail.transport });
    return { mail, db, run };
  };

  it("is off unless TEAM_DIGEST_EMAIL_ENABLED is exactly on: no read, no claim, no email", async () => {
    for (const enabled of [undefined, "", "true", "ON", " on"]) {
      const { mail, db } = setup();
      expect(await runTeamDigest(db.store, pt(12, 9), { enabled, to: TO, origin: ORIGIN, transport: mail.transport })).toEqual({ status: "off" });
      expect(db.reads).toHaveLength(0); expect(db.days.size).toBe(0); expect(mail.delivered).toHaveLength(0);
    }
  });

  it("waits for 7 a.m. Pacific, then sends once a day even when the run repeats every 15 minutes", async () => {
    const { mail, db, run } = setup();
    expect(await run(pt(12, 6, 45))).toEqual({ status: "too_early" });
    expect(await run(pt(12, 7, 5))).toEqual({ status: "sent", weekly: false });
    expect(await run(pt(12, 7, 20))).toEqual({ status: "already_sent" });
    expect(mail.delivered).toHaveLength(1);
    expect(mail.delivered[0]).toMatchObject({ to: TO, subject: "Unica daily digest 2026-11-12: nothing new" });
    expect(db.days.get(THURSDAY)).toMatchObject({ state: "sent", weekly: false });
    expect(db.reads).toEqual([{ from: pt(11, 7), to: pt(12, 7) }]);
  });

  it("reads two weeks on a Friday and marks the claim weekly", async () => {
    const { db, run } = setup();
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(db.reads).toEqual([{ from: digestPeriod(FRIDAY).week!.previousFrom, to: pt(13, 7) }]);
    expect(db.days.get(FRIDAY)?.weekly).toBe(true);
  });

  it("gives the day back after a refused send, and keeps it after an unknown one", async () => {
    const refused = setup();
    refused.mail.answerNext("refuse");
    expect(await refused.run(pt(12, 8))).toEqual({ status: "refused", weekly: false });
    expect(refused.db.days.size).toBe(0);
    expect(await refused.run(pt(12, 8, 15))).toEqual({ status: "sent", weekly: false });

    const lost = setup();
    lost.mail.answerNext("lose_answer");
    expect(await lost.run(pt(12, 8))).toEqual({ status: "unknown", weekly: false });
    expect(await lost.run(pt(12, 8, 15))).toEqual({ status: "already_sent" });
    expect(lost.mail.delivered).toHaveLength(1);
  });
});

// The database reader on a fixture that answers each table with its rows (filters are not applied: the reader's own rules are
// what these tests prove).
function fixtureReader(tables: Record<string, unknown[]>) {
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => {
      const table = new URL(String(input)).pathname.split("/").pop()!;
      if (table === "scan_team_waiting_count") return Response.json(0);
      return Response.json(tables[table] ?? []);
    } },
  });
  const period = digestPeriod(FRIDAY);
  return { period, read: () => teamDigestStore(db).read(readFrom(period), period.to) };
}

describe("the review findings of PR #999", () => {
  const at = iso(pt(12, 9));

  it("never prints public campaign text that is not in our tag style, in either body", async () => {
    // Wrong if: a name, an email address or a message typed into utm_campaign reaches the email.
    const privateText = "Emma parent@example.com cannot log in";
    const accepted = adVisitRow({ visitId: REAL, utm_source: "meta", utm_campaign: privateText });
    expect(accepted?.utm_campaign).toBe(privateText);
    const fixture = fixtureReader({ ad_visits: [{ id: 1, ...accepted, visited_at: at }] });
    const email = teamDigestEmail(buildTeamDigest(await fixture.read(), fixture.period), ORIGIN);
    expect(email.text + email.html).not.toMatch(/Emma|example\.com|cannot log in|parent@/);
    expect(email.text).toContain("(other tagged visits): 1 visit");
    for (const ok of ["bc-launch-test", "bc_fee_research_20261101", "door-to-door"]) expect(campaignLabel(ok)).toBe(ok);
    for (const bad of ["Emma", "a@b.co", "two words", "x".repeat(41), "<b>", "emma-watson", "my-child-emma-needs-help"]) expect(campaignLabel(bad)).toBe("(other tagged visits)");
    expect(campaignLabel("  ")).toBe("(no campaign)");
  });

  it("leaves out an email problem whose copy belongs to a test family, and keeps one with no known family", async () => {
    const fixture = fixtureReader({
      test_accounts: [{ parent_id: TEST }],
      email_copies: [{ id: "copy1", parent_id: TEST, email_id: "email1" }, { id: "copy2", parent_id: REAL, email_id: "email2" }],
      email_events: [
        { id: "e1", email_id: "email1", type: "bounced", occurred_at: at },
        { id: "e2", email_id: "email2", type: "failed", occurred_at: at },
        { id: "e3", email_id: "email3", type: "bounced", occurred_at: at },
      ],
    });
    const d = buildTeamDigest(await fixture.read(), fixture.period);
    expect(d.sections.find((s) => s.title === "Email delivery problems")!.lines.map((l) => l.text)).toEqual(["1 email bounced", "1 email failed"]);
    expect(d.week!.current.emailProblems).toBe(2);
  });

  it("shows a Book 1 record only for the draft's newest approved revision with no baseline", async () => {
    const draft = "55555555-dddd-4ddd-8ddd-000000000005";
    const other = "66666666-dddd-4ddd-8ddd-000000000006";
    const pending = (draftId: string, revision: number) => ({ draft_id: draftId, revision, child_id: CHILD, parent_id: REAL, reason: "planning-capture-missing", created_at: at });
    const approved = (id: number, workbookId: string, revision: number) => ({ id, workbook_id: workbookId, action: "workbook-approved", detail: { revision }, at });
    // draft: revision 1 pending, then revision 2 approved and its baseline saved. other: revision 3 is still the newest.
    const fixture = fixtureReader({
      workbook_book1_baseline_pending: [pending(draft, 1), pending(other, 3)],
      workbook_audit: [approved(1, draft, 1), approved(2, draft, 2), approved(3, other, 3)],
      workbook_book1_baselines: [{ id: "b1", draft_id: draft, draft_revision: 2 }],
    });
    const rows = await fixture.read();
    expect(rows.book1Pending.map((b) => b.draftId)).toEqual([other]);
    const saved = fixtureReader({
      workbook_book1_baseline_pending: [pending(other, 3)],
      workbook_audit: [approved(3, other, 3)],
      workbook_book1_baselines: [{ id: "b2", draft_id: other, draft_revision: 3 }],
    });
    expect((await saved.read()).book1Pending).toEqual([]);
  });

  it("never shows an unknown API cost as zero dollars, and labels subscription calls", async () => {
    const api = usageRow({ feature: "maya" }, { provider: "openrouter", model: "test-model", costUsd: null, calls: 15 });
    const sub = usageRow({ feature: "workbook" }, { provider: "subscription", model: "claude", costUsd: null, calls: 4 });
    const paid = usageRow({ feature: "report" }, { provider: "openrouter", model: "test-model", costUsd: 0.25, calls: 1 });
    const fixture = fixtureReader({ ai_usage_events: [{ id: 1, ...api, created_at: at }, { id: 2, ...sub, created_at: at }, { id: 3, ...paid, created_at: at }] });
    const d = buildTeamDigest(await fixture.read(), fixture.period);
    const email = teamDigestEmail(d, ORIGIN);
    expect(email.text).toContain("USD 0.25 for 1 call with a reported cost");
    expect(email.text).toContain("15 calls with no cost reported: the total leaves them out");
    expect(email.text).toContain("4 subscription calls, no per-call charge");
    expect(email.text).not.toMatch(/USD 0\.00 for/);
    expect(d.week!.current).toMatchObject({ aiCostUsd: 0.25, aiUnpricedCalls: 15 });
    expect(email.text).toContain("- AI calls with no cost reported: 15 (0)");
  });

  it("counts only the week's new families in the finished-test rules", () => {
    const thisWeek = iso(pt(10, 12));
    const signups = Array.from({ length: 4 }, (_, i) => ({ parentId: `new-${i}`, at: thisWeek }));
    const older = buildTeamDigest(rows({ signups, finishedTests: [{ parentId: REAL, id: "old-family-test", at: thisWeek }] }), digestPeriod(FRIDAY));
    expect(older.week!.current).toMatchObject({ finishedTests: 1, newFamiliesTested: 0 });
    expect(older.week!.lookAt[0].text).toBe("4 families signed up this week and none finished a test.");
    const one = buildTeamDigest(rows({ signups, finishedTests: [{ parentId: "new-0", id: "t1", at: thisWeek }, { parentId: "new-0", id: "t2", at: thisWeek }] }), digestPeriod(FRIDAY));
    expect(one.week!.lookAt[0].text).toBe("Only 1 of 4 new families finished a test this week.");
  });
});

// UNI-324 R7: a Clear child has no Workbook 1 and no purchase step, so the team is told, with any gap topics. The Clear
// section is a queue: a test stays listed until a sent digest marks it told (team_notified_at), whatever its day.
describe("Clear v2 results", () => {
  const ATTEMPT = "55555555-eeee-4eee-8eee-000000000005";
  const clear = (over: Partial<TeamDigestRows["clearTests"][number]> = {}): TeamDigestRows["clearTests"][number] => ({
    attemptId: ATTEMPT, childId: CHILD, parentId: REAL, at: iso(pt(11, 15)),
    gaps: [{ topicId: "4-7", explains: null }, { topicId: "3-2", explains: "Calc 1-1" }, { topicId: "not a code", explains: null }], ...over,
  });
  /** Queued test number n, finished n minutes after 2026-11-01 00:00 Pacific. */
  const queued = (n: number, over: Partial<TeamDigestRows["clearTests"][number]> = {}) => clear({
    attemptId: `c${String(n).padStart(7, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`, at: iso(pt(1, 0, n)), gaps: [], ...over,
  });
  /** The short test ids a sent email lists under Clear results, in order. */
  const listedIn = (m: { text?: string }) => [...(m.text ?? "").matchAll(/^- Clear, child \w{8}, test (\w{8}):/gm)].map((x) => x[1]);
  const short = (id: string) => id.slice(0, 8);
  function setup(data: TeamDigestRows, options?: { clearLimit?: number }) {
    const mail = memoryTransport();
    const db = memoryTeamDigestStore(data, options);
    const run = (now: number, enabled = "on") => runTeamDigest(db.store, now, { enabled, to: TO, origin: ORIGIN, transport: mail.transport });
    return { mail, db, run, last: () => listedIn(mail.delivered.at(-1)!) };
  }

  it("lists every real family's queued Clear test, whatever its day, oldest first, with its gap topics and the child's admin page", () => {
    const d = buildTeamDigest(rows({ clearTests: [
      clear(),
      clear({ attemptId: "66666666-ffff-4fff-8fff-000000000006", childId: "77777777-0000-4000-8000-000000000007", gaps: [], at: iso(pt(1, 9)) }),
      clear({ attemptId: "88888888-0000-4000-8000-000000000008", gaps: [], at: iso(pt(12, 7)) }),
      clear({ parentId: TEST }), clear({ parentId: ADMIN }),
    ] }), digestPeriod(THURSDAY));
    expect(d.quiet).toBe(false);
    expect(d.sections.find((x) => x.title === "Clear results (no Workbook 1)")?.lines).toEqual([
      { text: "Clear, child 77777777, test 66666666: no gap topics", path: "/admin/children/77777777-0000-4000-8000-000000000007" },
      { text: "Clear, child 44444444, test 55555555: gap topics Level 4, topic 7; Level 3, topic 2 (helps with Calc 1, topic 1); a topic", path: `/admin/children/${CHILD}` },
      { text: "Clear, child 44444444, test 88888888: no gap topics", path: `/admin/children/${CHILD}` },
    ]);
    const email = teamDigestEmail(d, ORIGIN);
    expect(email.text).toContain(`CLEAR RESULTS (NO WORKBOOK 1)
- Clear, child 77777777`);
    expect(email.text).not.toContain("not a code");
  });

  it("tells a test finished on a day with the switch off in the first sent digest after it is on, then never again", async () => {
    const { mail, db, run, last } = setup(rows({ clearTests: [clear({ at: iso(pt(11, 15)) })] }));
    expect(await run(pt(12, 8), "off")).toEqual({ status: "off" });
    expect(db.told.size).toBe(0);
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(last()).toEqual([short(ATTEMPT)]);
    expect(db.marks).toEqual([[ATTEMPT]]);
    expect(await run(pt(14, 8))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual([]);
    expect(mail.delivered.filter((m) => listedIn(m).length)).toHaveLength(1);
  });

  it("lists a test again on the next run after a refused send, and marks it only when sent", async () => {
    const { mail, db, run, last } = setup(rows({ clearTests: [clear()] }));
    mail.answerNext("refuse");
    expect(await run(pt(12, 8))).toEqual({ status: "refused", weekly: false });
    expect(db.marks).toEqual([]);
    expect(await run(pt(12, 8, 15))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual([short(ATTEMPT)]);
    expect(db.marks).toEqual([[ATTEMPT]]);
  });

  it("lists a test again the next day after an unknown send outcome", async () => {
    for (const answer of ["lose_answer", "no_answer"] as const) {
      const { mail, db, run, last } = setup(rows({ clearTests: [clear()] }));
      mail.answerNext(answer);
      expect(await run(pt(12, 8))).toEqual({ status: "unknown", weekly: false });
      expect(await run(pt(12, 8, 15))).toEqual({ status: "already_sent" });
      expect(db.marks).toEqual([]);
      expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
      expect(last()).toEqual([short(ATTEMPT)]);
      expect(db.told).toEqual(new Set([ATTEMPT]));
    }
  });

  it("drains a queue longer than one read over the next digests, oldest first, and names the read limit", async () => {
    const all = [4, 0, 3, 1, 2].map((n) => queued(n));
    const { mail, db, run, last } = setup(rows({ clearTests: all }), { clearLimit: 2 });
    const ids = [0, 1, 2, 3, 4].map((n) => queued(n).attemptId);
    expect(await run(pt(12, 8))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual(ids.slice(0, 2).map(short));
    expect(mail.delivered.at(-1)!.text).toContain("The Clear tests read stopped at its row limit");
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(last()).toEqual(ids.slice(2, 4).map(short));
    expect(await run(pt(14, 8))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual([short(ids[4])]);
    expect(mail.delivered.at(-1)!.text).not.toContain("Clear tests read stopped");
    expect(await run(pt(15, 8))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual([]);
    expect(db.marks).toEqual([ids.slice(0, 2), ids.slice(2, 4), [ids[4]]]);
  });

  it("drains a read filled by test families' Clear tests, so a real family's test is listed by the next digest", async () => {
    const tests = [0, 1, 2].map((n) => queued(n, { parentId: n === 2 ? ADMIN : TEST }));
    const real = queued(5);
    const { db, run, last } = setup(rows({ clearTests: [real, ...tests] }), { clearLimit: 2 });
    expect(await run(pt(12, 8))).toEqual({ status: "sent", weekly: false });
    expect(last()).toEqual([]);
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(last()).toEqual([short(real.attemptId)]);
    expect(db.marks).toEqual([[tests[0].attemptId, tests[1].attemptId], [tests[2].attemptId, real.attemptId]]);
  });

  it("never lists a test or admin family's Clear test but marks it with the listed ones, and marks only the ids read before the send", async () => {
    const real = queued(1), testFamily = queued(2, { parentId: TEST }), admin = queued(3, { parentId: ADMIN });
    const data = rows({ clearTests: [real, testFamily, admin] });
    const late = queued(9);
    const { mail, db, run, last } = setup(data);
    // A Clear test finished while the email is on its way: it was not listed, so it stays queued.
    const send = mail.transport.send;
    mail.transport.send = async (m, o) => { data.clearTests.push(late); return send(m, o); };
    expect(await run(pt(12, 8))).toEqual({ status: "sent", weekly: false });
    mail.transport.send = send;
    expect(last()).toEqual([short(real.attemptId)]);
    expect(db.marks).toEqual([[real.attemptId, testFamily.attemptId, admin.attemptId]]);
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(last()).toEqual([short(late.attemptId)]);
    expect(db.marks).toEqual([[real.attemptId, testFamily.attemptId, admin.attemptId], [late.attemptId]]);
  });

  it("still answers sent when marking fails, and lists the tests again the next day", async () => {
    const { mail, db, run, last } = setup(rows({ clearTests: [clear()] }));
    const mark = db.store.markClearTold;
    db.store.markClearTold = async () => { throw new Error("database down"); };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run(pt(12, 8))).toEqual({ status: "sent", weekly: false });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("not marked told"), "database down");
    error.mockRestore();
    db.store.markClearTold = mark;
    expect(await run(pt(13, 8))).toEqual({ status: "sent", weekly: true });
    expect(last()).toEqual([short(ATTEMPT)]);
    expect(mail.delivered).toHaveLength(2);
    expect(db.told).toEqual(new Set([ATTEMPT]));
  });
});
