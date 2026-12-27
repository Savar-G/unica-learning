import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES, type PlacementLevelRange, type PlacementStatus } from "@/lib/assessment-v2";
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

function fixture({ status = "placed", rushed = false, liveLevels, retained }: {
  status?: PlacementStatus; rushed?: boolean; liveLevels?: PlacementLevelRange;
  retained?: { reportOnly: boolean; saved: "matching" | "different-sheet" };
} = {}) {
  const state = {
    claimed: false, admitted: false, sent: false, deferred: false, testAccount: true, catalogueReadFailed: false,
    unknownResult: false, claimFailed: false, lostClaimResponse: false, verified: true, publicAddress: "parent@example.test", childDeleting: false, name: "", latest: owner.attemptId,
  };
  const calls: string[] = [];
  const floor = retained !== undefined;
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
  const selected = testPin(floor ? 3 : status === "clear" ? liveLevels?.upper ?? 12 : 6, floor ? "three" : "six", "snapshot");
  const ladder = liveLevels ? Array.from({ length: liveLevels.upper - liveLevels.lower + 1 }, (_, i) => {
    const number = liveLevels.lower + i;
    return number === selected.position ? selected : testPin(number);
  }) : [selected];
  const attempt = {
    id: owner.attemptId, parent_id: owner.parentId, child_id: owner.childId, grade: 6, seed: 1, status: "completed",
    access_token_hash: "fixture", rules_version: "fixture", rules: { ...DEFAULT_PLACEMENT_RULES, version: "fixture", liveLevels },
    ladder_versions: ladder,
    report_only: retained?.reportOnly ?? false, committed_start: false, workbook_1_plan: retained ? retainedPlan : null,
    started_at: time, resume_until: time, completed_at: time, facts_text: null,
    result: { status, rulesVersion: "fixture", start: floor ? { levelId: "three", topicId: "3-1" } : null,
      workingLevel: status === "clear" ? null : floor ? "three" : "six",
      cutStep: null, rootCauseStatus: "skipped", gapTopics: [], levelEvidence: [],
      topicStates: [],
      levels: status === "clear" ? [{ levelId: "six", passed: true, by: "probe" }] : [], answers: [] },
  };
  const assessment_v2_answers = rushed ? Array.from({ length: 15 }, (_, position) => ({
    position, level_id: "six", topic_id: "6-4", question_id: String(position), boxes: ["0"], right: false,
    time_ms: 100, away_count: 0, away_ms: 0, answered_at: time,
  })).reverse() : [];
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
          return Response.json(!state.testAccount || state.claimed || state.sent || state.deferred ? [] :
            [{ attempt_id: owner.attemptId, parent_id: owner.parentId, child_id: owner.childId }]);
        case "/rest/v1/rpc/claim_report_v2_results_email":
          if (state.lostClaimResponse) {
            state.claimed = true;
            return noRead();
          }
          if (state.claimFailed) return noRead();
          if (!state.testAccount || state.claimed || state.sent || state.deferred) return Response.json(null);
          state.claimed = true;
          return Response.json(time);
        case "/rest/v1/rpc/admit_report_v2_results_email":
          if (!state.testAccount) return Response.json("denied");
          state.admitted = true;
          return Response.json("admitted");
        case "/rest/v1/rpc/assessment_v2_hold_report_email":
          if (state.claimed || state.sent) return Response.json(null);
          state.claimed = true;
          state.admitted = true;
          return Response.json(time);
        case "/rest/v1/rpc/assessment_v2_report_email":
          return Response.json(state.verified && !state.childDeleting ? state.publicAddress : null);
        case "/rest/v1/rpc/settle_report_v2_results_email":
          state.sent = typeof args.p_email_id === "string";
          if (!state.sent) {
            state.claimed = false;
            state.admitted = false;
            state.deferred = true;
          }
          return Response.json(true);
        case "/rest/v1/rpc/report_retake_status":
          return Response.json({ latest: state.latest, available: true, seen: false, openId: null });
        case "/rest/v1/assessment_v2_attempts":
          return Response.json([{ ...attempt, assessment_v2_answers, ...(state.unknownResult && { result: { ...attempt.result, status: "unknown" } }) }]);
        case "/rest/v1/parents":
          return Response.json([{ name: state.name, email: "parent@example.test", deletion_requested_at: null, time_zone: "America/Vancouver", created_at: time }]);
        case "/rest/v1/children":
          return Response.json([{ first_name: "Sam", province: "BC", country: "CA", subdivision: "BC" }]);
        case "/rest/v1/child_bank_state":
          return Response.json(retained ? [{ level_id: "two", start_sheet_id: "retained-first-sheet" }] : []);
        case "/rest/v1/bank_levels":
          if (state.catalogueReadFailed) return noRead();
          return Response.json([{ id: "two", display_name: "2", status: "live" }]);
        case "/rest/v1/bank_snapshots":
          return Response.json([{ id: "live-snapshot", level_id: "two", content_hash: "fixture", scope: "full" }]);
        case "/rest/v1/bank_snapshot_items":
          return Response.json(url.searchParams.get("snapshot_id") === "in.(live-snapshot)"
            ? [{ snapshot_id: "live-snapshot", ...retainedTopic, sheets: ["retained-first-sheet"] }]
            : [{ snapshot_id: "snapshot", ...firstTopic }]);
        case "/rest/v1/test_accounts":
          return Response.json(state.testAccount ? [{ parent_id: owner.parentId }] : []);
        case "/rest/v1/workbooks":
        case "/rest/v1/child_plan_states":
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
    send: () => sendV2ResultsEmail(db, owner, { transport }),
    claim: () => sendV2ResultsEmail(db, owner, {
      transport, verifiedClaim: { email: "parent@example.test", origin: "https://fixture.invalid" },
    }),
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

  it.each([
    { status: "placed", rushed: false }, { status: "early-sign", rushed: false },
    { status: "clear", rushed: false }, { status: "placed", rushed: true },
  ] as const)("sends the same owned-report message for $status (rushed: $rushed)", async (outcome) => {
    const f = fixture(outcome);
    await f.send();
    expect(f.delivered).toHaveLength(1);
    const [message] = f.delivered;
    expect(message).toMatchObject({
      subject: "Sam's math results are ready", sender: { to: "parent", from: "results-founders" },
      idempotencyKey: `report-v2-results/${owner.attemptId}`,
    });
    expect(message.text).toMatch(/^Hi,/);
    expect(message.text).toContain(`See Sam's report: https://unicalearning.com/account/report/${owner.attemptId}?src=email`);
    expect(message.html?.match(/<a href="/g)).toHaveLength(1);
    expect(new Set(message.html?.match(/href="[^"]+"/g)).size).toBe(1);
    expect(f.calls).not.toContain("workbooks");
    expect(f.calls).not.toContain("report_retake_status");
  });

  it.each([true, false])("greets a known parent and sends once across claim, completion and recovery (test account: %s)", async (testAccount) => {
    const f = fixture();
    f.state.testAccount = testAccount;
    f.state.name = "Pat Example";
    await f.claim();
    await Promise.all([f.claim(), f.send(), f.recover()]);
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0].text).toContain("Hi Pat,");
    expect(f.delivered[0].text).toContain(`https://fixture.invalid/account/report/${owner.attemptId}?src=email`);
    expect(f.calls.includes("assessment_v2_report_email")).toBe(!testAccount);
    expect(f.state).toMatchObject({ admitted: true, sent: true });
  });

  it.each([
    { verified: false },
    { publicAddress: "different@example.test" },
    { childDeleting: true },
  ])("rechecks the public address under the hold before sending (%j)", async change => {
    const f = fixture();
    f.state.testAccount = false;
    f.wait(() => {
      expect(f.state.claimed).toBe(true);
      Object.assign(f.state, change);
    });
    await f.claim();
    expect(f.calls).toContain("assessment_v2_report_email");
    expect(f.calls).toContain("settle_report_v2_results_email");
    expect(f.delivered).toEqual([]);
    expect(f.state).toMatchObject({ claimed: false, admitted: false, sent: false });
  });

  it("uses the verified public lease if the rollout claim fails", async () => {
    const f = fixture();
    f.state.testAccount = false;
    f.state.claimFailed = true;
    await f.claim();
    expect(f.delivered).toHaveLength(1);
    expect(f.calls).toContain("assessment_v2_hold_report_email");
  });

  it("does not send via the public lease if the rollout claim may have committed", async () => {
    const f = fixture();
    f.state.lostClaimResponse = true;
    await f.claim();
    expect(f.calls).toContain("assessment_v2_hold_report_email");
    expect(f.delivered).toEqual([]);
  });

  it("uses the verified public lease if the rollout account is removed before admission", async () => {
    const f = fixture();
    f.wait(() => { f.state.testAccount = false; });
    await f.claim();
    expect(f.delivered).toHaveLength(1);
    expect(f.calls).toContain("admit_report_v2_results_email");
    expect(f.calls).toContain("assessment_v2_hold_report_email");
  });

  it("keeps the verified public send available while the report switch is off", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    const f = fixture();
    await f.claim();
    expect(f.delivered).toHaveLength(1);
    expect(f.calls).not.toContain("claim_report_v2_results_email");
    expect(f.calls).toContain("assessment_v2_report_email");
  });

  it("finds the retained workbook start by its live sheet when the saved plan names a different sheet", async () => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { reportOnly: false, saved: "different-sheet" } });
    const report = await loadV2ReportView(f.db, owner.parentId, owner.attemptId);
    expect(report).toMatchObject({ status: "found", report: {
      planning: { workbook1: { code: "2-3", stillStarts: true }, plan: null },
      view: { whereText: "Workbook 1 still starts with earlier workbook topic." },
    } });
  });

  it.each([true, false])("reads the saved start on the report when the live catalogue fails (report only: %s)", async (reportOnly) => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { reportOnly, saved: "matching" } });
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


  });

  it("rejects a saved plan for a different committed sheet in ordinary and paused report loads", async () => {
    const f = fixture({ liveLevels: { lower: 3, upper: 8 }, retained: { reportOnly: false, saved: "different-sheet" } });
    f.state.catalogueReadFailed = true;
    for (const plan of [undefined, "saved-start"] as const) {
      const report = await loadV2ReportView(f.db, owner.parentId, owner.attemptId, undefined, { plan });
      expect(report).toMatchObject({ status: "found", report: {
        planning: { workbook1: null, plan: null, retainedStartUnavailable: true },
        view: { headline: "The test recommends Level 3, Topic 1, the first available topic.", whereText: null },
      } });
    }
  });

  it("holds an unrecognized assessment outcome before transport", async () => {
    const f = fixture({ rushed: true });
    f.state.unknownResult = true;
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.state).toMatchObject({ admitted: false, deferred: true });
  });

  it("checks the recipient again before admitting a queued email", async () => {
    const f = fixture({ rushed: true });
    f.wait(() => { f.state.verified = false; });
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.calls).not.toContain("admit_report_v2_results_email");
    expect(f.state.deferred).toBe(true);
  });
});
