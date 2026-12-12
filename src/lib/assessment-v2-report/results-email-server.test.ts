import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES, type PlacementLevelRange } from "@/lib/assessment-v2";
import { testPin } from "@/lib/assessment-v2-attempt/stored-placement.fixtures";
import type { Database } from "@/lib/database";
import type { EmailMessage, MailTransport, SendResult } from "@/lib/email-delivery";
import { NOT_ADMITTED } from "@/lib/email-admit";
import { loadV2ReportView } from "./server";
import { recoverV2ResultsEmails } from "./results-email-recovery";
import { sendV2ResultsEmail } from "./results-email-server";
import grade3Source from "../../../docs/workbook-v2-levels/level-3/topic-map.json";

vi.mock("server-only", () => ({}));

const owner = {
  parentId: "11111111-1111-4111-8111-111111111111",
  childId: "22222222-2222-4222-8222-222222222222",
  attemptId: "33333333-3333-4333-8333-333333333333",
};
const time = "2026-12-06T04:00:00Z";
const noRead = () => Response.json({ message: "failed read" }, { status: 503 });

function fixture({ clear = false, rushed = false, liveLevels, retained, firstFloor = false, school = { grade: 6, province: "BC", subdivision: "BC" } }: {
  school?: { grade: number; province: string; subdivision: string };
  clear?: boolean; rushed?: boolean; liveLevels?: PlacementLevelRange; retained?: { resolved: boolean; reportOnly: boolean; saved?: "matching" | "different-sheet" }; firstFloor?: boolean;
} = {}) {
  const state = { claimed: false, admitted: false, sent: false, deferred: false,
    bookReadFailed: false, catalogueReadFailed: false, eventKeyReadFailed: false, unknownResult: false, generator: "v2", verified: true, retake: true, latest: owner.attemptId, plan: null as Record<string, unknown> | null,
    parentCreatedAt: "2026-12-01T00:00:00Z" };
  const calls: string[] = [];
  const floor = firstFloor || retained !== undefined;
  const { code, title } = grade3Source.topics[0];
  const firstTopic = { code, title };
  const firstPlan = {
    snapshotHash: "fixture", start: { ...firstTopic, levelId: "three", levelName: "3", index: 1, total: 20 },
    topics: [firstTopic], region: null, scenario: null,
    books: [{ sheets: [{ sheetId: "first-sheet", attempt: 1 }], volume: null }],
  };
  const retainedTopic = { code: "2-3", title: "Earlier workbook topic" };
  const retainedPlan = {
    ...firstPlan,
    start: { ...retainedTopic, levelId: "two", levelName: "2", index: 3, total: 20 },
    topics: [retainedTopic],
    books: [{ sheets: [{ sheetId: retained?.saved === "matching" ? "retained-first-sheet" : "stale-first-sheet", attempt: 1 }], volume: null }],
  };
  const selected = testPin(floor ? 3 : clear ? liveLevels?.upper ?? 12 : 6, floor ? "three" : "six", "snapshot");
  const ladder = liveLevels ? Array.from({ length: liveLevels.upper - liveLevels.lower + 1 }, (_, i) => {
    const number = liveLevels.lower + i;
    return number === selected.position ? selected : testPin(number);
  }) : [selected];
  const attempt = {
    id: owner.attemptId, parent_id: owner.parentId, child_id: owner.childId, grade: school.grade, seed: 1, status: "completed",
    access_token_hash: "fixture", rules_version: "fixture", rules: { ...DEFAULT_PLACEMENT_RULES, version: "fixture", liveLevels },
    ladder_versions: ladder,
    report_only: retained?.reportOnly ?? false, committed_start: false, workbook_1_plan: firstFloor ? firstPlan : retained?.saved ? retainedPlan : null,
    started_at: time, resume_until: time, completed_at: time, facts_text: null,
    result: { status: clear ? "clear" : "placed", rulesVersion: "fixture", start: floor ? { levelId: "three", topicId: "3-1" } : null,
      workingLevel: clear ? null : floor ? "three" : "six",
      cutStep: null, rootCauseStatus: "skipped", gapTopics: [], levelEvidence: [],
      topicStates: firstFloor ? [{ levelId: "three", topicId: code, state: "answered", verdict: true, answers: [true] }] : [],
      levels: clear ? [{ levelId: "six", passed: true, by: "probe" }] : [], answers: [] },
  };
  const answers = rushed ? Array.from({ length: 15 }, (_, position) => ({
    position, level_id: "six", topic_id: "6-4", question_id: String(position), boxes: ["0"], right: false,
    time_ms: 100, away_count: 0, away_ms: 0, answered_at: time,
  })) : [];
  const db = createClient<Database>("https://fixture.invalid", "fixture", {
    auth: { persistSession: false },
    db: { retry: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname;
      const name = path.split("/").at(-1) ?? "";
      calls.push(name);
      const args = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      switch (path) {
        case `/auth/v1/admin/users/${owner.parentId}`:
          return Response.json({ user: { id: owner.parentId, email: "parent@example.test", email_confirmed_at: state.verified ? time : null } });
        case "/rest/v1/rpc/due_report_v2_results_emails":
          return Response.json(state.claimed || state.sent || state.deferred ? [] :
            [{ attempt_id: owner.attemptId, parent_id: owner.parentId, child_id: owner.childId }]);
        case "/rest/v1/rpc/claim_report_v2_results_email":
          if (state.claimed || state.sent || state.deferred) return Response.json(null);
          state.claimed = true;
          return Response.json(time);
        case "/rest/v1/rpc/admit_report_v2_results_email":
          if (typeof args.p_retake_available === "boolean" && args.p_retake_available !== state.retake) {
            return Response.json("retake_changed");
          }
          state.admitted = true;
          return Response.json("admitted");
        case "/rest/v1/rpc/settle_report_v2_results_email":
          state.sent = typeof args.p_email_id === "string";
          if (!state.sent) {
            state.claimed = false;
            state.admitted = false;
            state.deferred = true;
          }
          return Response.json(true);
        case "/rest/v1/rpc/report_retake_status":
          return Response.json({ latest: state.latest, available: state.retake, seen: false, openId: null });
        case "/rest/v1/rpc/report_event_key_for":
          return state.eventKeyReadFailed ? noRead() : Response.json(null);
        case "/rest/v1/assessment_v2_attempts":
          return Response.json([state.unknownResult ? { ...attempt, result: { ...attempt.result, status: "unknown" } } : attempt]);
        case "/rest/v1/assessment_v2_answers":
          return Response.json(answers);
        case "/rest/v1/parents":
          return Response.json([{ name: "", email: "parent@example.test", deletion_requested_at: null, time_zone: "America/Vancouver", created_at: state.parentCreatedAt }]);
        case "/rest/v1/children":
          return Response.json([{ first_name: "Sam", province: school.province, country: "CA", subdivision: school.subdivision }]);
        case "/rest/v1/child_bank_state":
          return Response.json(retained ? [{ level_id: "two", start_sheet_id: "retained-first-sheet" }] : []);
        case "/rest/v1/bank_levels":
          if (state.catalogueReadFailed) return noRead();
          return Response.json([firstFloor ? { id: "three", display_name: "3", status: "live" } : { id: "two", display_name: "2", status: "live" }]);
        case "/rest/v1/bank_snapshots":
          return Response.json([{ id: "live-snapshot", level_id: firstFloor ? "three" : "two", content_hash: "fixture", scope: "full" }]);
        case "/rest/v1/bank_snapshot_items":
          return Response.json(url.searchParams.get("select")?.includes("code:content")
            ? [{ snapshot_id: "snapshot", ...firstTopic }]
            : [{ snapshot_id: "live-snapshot", content: firstFloor
                ? { ...firstTopic, sheets: ["first-sheet"] }
                : { code: "2-3", title: "Earlier workbook topic", sheets: retained?.resolved ? ["retained-first-sheet"] : [] } }]);
        case "/rest/v1/test_accounts":
          return Response.json([{ parent_id: owner.parentId }]);
        case "/rest/v1/workbooks":
          return state.bookReadFailed ? noRead() : Response.json(floor ? [] : [{ generator: state.generator }]);
        case "/rest/v1/child_plan_states":
          return Response.json(state.plan ? [state.plan] : []);
        case "/rest/v1/card_setups":
          return Response.json([]);
        default:
          throw new Error(`Unexpected fixture path: ${path}`);
      }
    } },
  });
  const delivered: EmailMessage[] = [];
  let wait = () => {};
  let result: SendResult = { status: "sent", emailId: "fixture-id" };
  const transport: MailTransport = {
    async send(message, options) {
      wait();
      if (options?.admit && !(await options.admit())) return NOT_ADMITTED;
      delivered.push(message);
      return result;
    },
  };
  return { db, transport, calls, state, delivered, wait: (fn: () => void) => { wait = fn; },
    outcome: (next: SendResult) => { result = next; },
    recover: () => recoverV2ResultsEmails(db, { transport }),
    send: (now?: () => number) => sendV2ResultsEmail(db, owner, { transport, now }),
  };
}

beforeEach(() => { vi.stubEnv("REPORT_V2_ENABLED", "on"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("results email admission and recovery", () => {
  it("recovers without a request callback and retries a definitive refusal with the same key", async () => {
    const f = fixture();
    f.outcome({ status: "refused", error: "fixture" });
    expect(await f.recover()).toEqual({ due: 1 });
    expect(f.delivered).toHaveLength(1);
    expect(await f.recover()).toEqual({ due: 0 });
    f.state.deferred = false;
    f.outcome({ status: "sent", emailId: "fixture-id" });
    await f.recover();
    expect(f.delivered.map(({ idempotencyKey }) => idempotencyKey)).toEqual(Array(2).fill(`report-v2-results/${owner.attemptId}`));
    expect(await f.recover()).toEqual({ due: 0 });
  });

  it("keeps an ambiguous transport outcome held across recovery", async () => {
    const f = fixture();
    f.outcome({ status: "unknown", error: "fixture" });
    await f.send();
    expect(f.state).toMatchObject({ admitted: true, claimed: true, sent: false });
    expect(await f.recover()).toEqual({ due: 0 });
    expect(f.delivered).toHaveLength(1);
    expect(f.calls).not.toContain("settle_report_v2_results_email");
  });

  it.each([false, true])("waits for enrolment facts and recovers with the correct variant (Clear %s)", async (clear) => {
    const f = fixture({ clear });
    f.state.generator = clear ? "v2" : "v1";
    f.state.bookReadFailed = true;
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.state).toMatchObject({ admitted: false, deferred: true });
    f.state.bookReadFailed = false;
    f.state.deferred = false;
    await f.recover();
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0]?.text).toContain(clear ? "Continue in Sam's dashboard" : "See the report");
    expect(f.delivered[0]?.text).not.toContain("Workbook 1 starts with");
  });

  it.each([true, false])("emails a retained floor start without creating a plan (report only: %s)", async (reportOnly) => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { resolved: true, reportOnly } });
    await f.send();
    expect(f.delivered).toHaveLength(1);
    for (const body of [f.delivered[0]?.text, f.delivered[0]?.html]) {
      expect(body).toContain("The test recommends Level 3, Topic 1, the first available topic.");
      expect(body).toContain("Workbook 1 still starts with earlier workbook topic.");
      expect(body).not.toContain("Grade 3 work, where Sam starts");
    }
    expect(f.calls).not.toContain("claim_report_workbook_1_plan");
    expect(f.calls).not.toContain("finish_report_workbook_1_plan");
  });

  it("emails only the recommendation when the prior sheet cannot be resolved, without planning it", async () => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { resolved: false, reportOnly: true } });
    await f.send();
    expect(f.delivered).toHaveLength(1);
    for (const body of [f.delivered[0]?.text, f.delivered[0]?.html]) {
      expect(body).toContain("The test recommends Level 3, Topic 1, the first available topic.");
      expect(body).not.toMatch(/Workbook 1 still starts|Grade 3 work, where Sam starts/);
    }
    expect(f.calls).not.toContain("claim_report_workbook_1_plan");
    expect(f.calls).not.toContain("finish_report_workbook_1_plan");
  });

  it.each([true, false])("reads the saved start on the report and in email when the live catalogue fails (report only: %s)", async (reportOnly) => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { resolved: false, reportOnly, saved: "matching" } });
    f.state.catalogueReadFailed = true;
    const report = await loadV2ReportView(f.db, owner.parentId, owner.attemptId);
    expect(report).toMatchObject({
      status: "found", report: { planning: {
        workbook1: { code: "2-3", stillStarts: true },
        plan: { books: [{ sheets: [{ sheetId: "retained-first-sheet" }] }] },
        liveSnapshotMatches: false,
      }, view: {
        headline: "The test recommends Level 3, Topic 1, the first available topic.",
        whereText: "Workbook 1 still starts with earlier workbook topic.",
      } },
    });

    await f.send();
    expect(f.delivered).toHaveLength(1);
    for (const body of [f.delivered[0]?.text, f.delivered[0]?.html]) {
      expect(body).toContain("The test recommends Level 3, Topic 1, the first available topic.");
      expect(body).toContain("Workbook 1 still starts with earlier workbook topic.");
    }
    expect(f.calls).not.toContain("claim_report_workbook_1_plan");
    expect(f.calls).not.toContain("finish_report_workbook_1_plan");
  });

  it("rejects a saved plan for a different committed sheet in ordinary and paused report loads", async () => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { resolved: false, reportOnly: false, saved: "different-sheet" } });
    f.state.catalogueReadFailed = true;
    for (const plan of [undefined, "saved-start"] as const) {
      const report = await loadV2ReportView(f.db, owner.parentId, owner.attemptId, undefined, { plan });
      expect(report).toMatchObject({ status: "found", report: {
        planning: { workbook1: null, plan: null },
        view: { headline: "The test recommends Level 3, Topic 1, the first available topic.", whereText: null },
      } });
    }
    await f.send();
    expect(f.delivered[0]?.text).toContain("The test recommends Level 3, Topic 1, the first available topic.");
    expect(f.delivered[0]?.text).not.toContain("Workbook 1 still starts");
    expect(f.calls).not.toContain("claim_report_workbook_1_plan");
    expect(f.calls).not.toContain("finish_report_workbook_1_plan");
  });

  it("keeps the first-attempt floor email and its already prepared plan", async () => {
    const f = fixture({ firstFloor: true, liveLevels: { lower: 3, upper: 8 } });
    await f.send();
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0]?.text).toContain("Grade 3 work, where Sam starts");
    for (const body of [f.delivered[0]?.text, f.delivered[0]?.html]) {
      expect(body).toContain("Workbook 1 starts with add and subtract warm-up, topic 1 of 20 in Grade 3.");
      expect(body).toContain("Strong at add and subtract warm-up");
      expect(body?.toLowerCase()).not.toContain(grade3Source.topics[0].title.toLowerCase());
    }
    expect(f.calls).not.toContain("claim_report_workbook_1_plan");
    expect(f.calls).not.toContain("finish_report_workbook_1_plan");
  });

  it("uses the Quebec school grade in both the fallback report and results email", async () => {
    const f = fixture({
      firstFloor: true, liveLevels: { lower: 3, upper: 8 },
      school: { grade: 9, province: "other", subdivision: "QC" },
    });
    const report = await loadV2ReportView(f.db, owner.parentId, owner.attemptId);
    expect(report).toMatchObject({
      status: "found", report: { view: { headline: "Grade 3 work, where Sam starts", subline: "Sam is in Secondary 3 at school." } },
    });
    await f.send();
    expect(f.delivered[0]?.text).toContain("Sam is in Secondary 3 at school.");
    expect(f.delivered[0]?.html).toContain("Sam is in Secondary 3 at school.");
  });

  it("returns to the report waitlist without reporting the unused region header as missing", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    const f = fixture({ firstFloor: true, liveLevels: { lower: 3, upper: 8 } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await f.send();
      expect(warn).not.toHaveBeenCalledWith("[report] report_text_missing", expect.stringContaining('"key":"header.schoolGrade"'));
    } finally {
      warn.mockRestore();
    }
    const [message] = f.delivered;
    expect(message?.text).toContain(`Join the waitlist: https://unicalearning.com/account/report/${owner.attemptId}?src=email&step=waitlist#rpt-next`);
    expect(message?.html).toContain("step=waitlist#rpt-next");
  });

  it("leaves the waitlist out for a family whose sign-up is paused, as the report and join route do", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    const paused = fixture({ firstFloor: true, liveLevels: { lower: 3, upper: 8 } });
    paused.state.parentCreatedAt = "2026-12-07T20:00:00Z";
    await paused.send();
    const [message] = paused.delivered;
    expect(message?.text).toContain(`/account/report/${owner.attemptId}?src=email`);
    expect(message?.text).not.toContain("Join the waitlist");
    expect(message?.text).not.toContain("step=waitlist");
    expect(message?.html).not.toContain("#rpt-next");

    const open = fixture({ firstFloor: true, liveLevels: { lower: 3, upper: 8 } });
    open.state.parentCreatedAt = "2026-12-07T19:59:59.999Z";
    await open.send();
    expect(open.delivered[0]?.text).toContain(`Join the waitlist: https://unicalearning.com/account/report/${owner.attemptId}?src=email&step=waitlist#rpt-next`);
  });

  it("rebuilds a rushed email when the retake is used before admission", async () => {
    const f = fixture({ rushed: true });
    f.wait(() => { f.state.retake = false; });
    await f.send();
    expect(f.calls.filter((name) => name === "admit_report_v2_results_email")).toHaveLength(2);
    expect(f.calls.filter((name) => name === "claim_report_v2_results_email")).toHaveLength(1);
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0]?.text).toContain("may not show what they really know.");
    expect(f.delivered[0]?.text).not.toMatch(/Retake the test|A retake usually/);
  });

  it("holds the email back when the plan row cannot be placed, and reads a plan end by the injected clock", async () => {
    const unplaceable = fixture();
    unplaceable.state.plan = { kind: "free_month", next_charge_at: null, ends_at: null, monthly_cents: null, ending_free: null };
    await unplaceable.send();
    expect(unplaceable.delivered).toEqual([]);
    expect(unplaceable.state).toMatchObject({ admitted: false, deferred: true });

    // A plan that has ended by the injected clock is read, not failed: the email still goes.
    for (const now of ["2026-12-08T00:00:00Z", "2026-12-12T00:00:00Z"]) {
      const f = fixture();
      f.state.plan = { kind: "ending", next_charge_at: null, ends_at: "2026-12-10T00:00:00Z", monthly_cents: null, ending_free: false };
      await f.send(() => Date.parse(now));
      expect(f.delivered).toHaveLength(1);
    }
  });

  it("holds an unrecognized assessment outcome before transport", async () => {
    const f = fixture({ rushed: true });
    f.state.unknownResult = true;
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.state).toMatchObject({ admitted: false, deferred: true });
  });

  it("keeps the booking link when the optional conversion key lookup fails", async () => {
    const f = fixture({ clear: true });
    f.state.generator = "v1";
    f.state.eventKeyReadFailed = true;
    await f.send();
    expect(f.calls).toContain("report_event_key_for");
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0]?.text).toContain("https://cal.com/");
    expect(f.delivered[0]?.text).not.toContain("/r/call");
  });

  it.each([
    { range: "3-8", latest: true, current: true },
    { range: "3-8", latest: false, current: false },
    { range: "3-9", latest: true, current: false },
  ])("sends the pinned pass with live range $range and latest result $latest", async ({ range, latest, current }) => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", range);
    const f = fixture({ clear: true, liveLevels: { lower: 3, upper: 8 } });
    if (!latest) f.state.latest = "44444444-4444-4444-8444-444444444444";
    await f.send();
    expect(f.delivered).toHaveLength(1);
    const [message] = f.delivered;
    expect(message?.text).toContain("Passed Level 8.");
    expect(message?.html).toContain(">Passed Level\u00a08.</p>");
    for (const content of [message?.text, message?.html]) {
      expect(content).toContain("Sam passed the highest level checked in this test.");
      expect(content?.includes("Higher levels are coming soon.")).toBe(current);
    }
  });

  it("checks the recipient before admitting or rebuilding a queued email", async () => {
    const f = fixture({ rushed: true });
    f.wait(() => { f.state.verified = false; f.state.retake = false; });
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.calls).not.toContain("admit_report_v2_results_email");
    expect(f.state.deferred).toBe(true);
  });
});
