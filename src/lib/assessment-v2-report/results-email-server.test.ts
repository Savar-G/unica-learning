import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import type { Database } from "@/lib/database";
import type { EmailMessage, MailTransport, SendResult } from "@/lib/email-delivery";
import { NOT_ADMITTED } from "@/lib/email-admit";
import { recoverV2ResultsEmails, sendV2ResultsEmail } from "./results-email-server";

vi.mock("server-only", () => ({}));

const owner = {
  parentId: "11111111-1111-4111-8111-111111111111",
  childId: "22222222-2222-4222-8222-222222222222",
  attemptId: "33333333-3333-4333-8333-333333333333",
};
const time = "2026-12-06T04:00:00Z";
const noRead = () => Response.json({ message: "failed read" }, { status: 503 });

function fixture({ clear = false, rushed = false }: { clear?: boolean; rushed?: boolean } = {}) {
  const state = { claimed: false, admitted: false, sent: false, deferred: false,
    bookReadFailed: false, eventKeyReadFailed: false, unknownResult: false, generator: "v2", verified: true, retake: true, plan: null as Record<string, unknown> | null };
  const calls: string[] = [];
  const attempt = {
    id: owner.attemptId, parent_id: owner.parentId, child_id: owner.childId, grade: 6, seed: 1, status: "completed",
    access_token_hash: "fixture", rules_version: "fixture", rules: DEFAULT_PLACEMENT_RULES,
    ladder_versions: [{ levelId: "six", levelName: clear ? "12" : "6", snapshotId: "snapshot", position: 0 }],
    started_at: time, resume_until: time, completed_at: time, facts_text: null,
    result: { status: clear ? "clear" : "placed", rulesVersion: "fixture", start: null, workingLevel: clear ? null : "six",
      cutStep: null, rootCauseStatus: "skipped", gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [] },
  };
  const answers = rushed ? Array.from({ length: 15 }, (_, position) => ({
    position, level_id: "six", topic_id: "6-4", question_id: String(position), boxes: ["0"], right: false,
    time_ms: 100, away_count: 0, away_ms: 0, answered_at: time,
  })) : [];
  const db = createClient<Database>("https://fixture.invalid", "fixture", {
    auth: { persistSession: false },
    db: { retry: false },
    global: { fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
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
          return Response.json({ latest: owner.attemptId, available: state.retake, seen: false, openId: null });
        case "/rest/v1/rpc/report_event_key_for":
          return state.eventKeyReadFailed ? noRead() : Response.json(null);
        case "/rest/v1/assessment_v2_attempts":
          return Response.json([state.unknownResult ? { ...attempt, result: { ...attempt.result, status: "unknown" } } : attempt]);
        case "/rest/v1/assessment_v2_answers":
          return Response.json(answers);
        case "/rest/v1/parents":
          return Response.json([{ name: "", email: "parent@example.test", deletion_requested_at: null, time_zone: "America/Vancouver" }]);
        case "/rest/v1/children":
          return Response.json([{ first_name: "Sam", province: "BC", country: "CA", subdivision: "BC" }]);
        case "/rest/v1/test_accounts":
          return Response.json([{ parent_id: owner.parentId }]);
        case "/rest/v1/workbooks":
          return state.bookReadFailed ? noRead() : Response.json([{ generator: state.generator }]);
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

  it("checks the recipient before admitting or rebuilding a queued email", async () => {
    const f = fixture({ rushed: true });
    f.wait(() => { f.state.verified = false; f.state.retake = false; });
    await f.send();
    expect(f.delivered).toEqual([]);
    expect(f.calls).not.toContain("admit_report_v2_results_email");
    expect(f.state.deferred).toBe(true);
  });
});
