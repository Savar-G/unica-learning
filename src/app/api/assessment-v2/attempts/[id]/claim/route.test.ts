import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import type { ClaimV2Store } from "@/lib/assessment-v2-attempt/claim-store";

const { state, scheduled, email, preview, savedEmail } = vi.hoisted(() => ({
  state: { verified: true, store: null as ClaimV2Store | null },
  scheduled: [] as (() => Promise<void>)[],
  email: vi.fn<() => Promise<void>>(),
  preview: vi.fn<() => Promise<void>>(),
  savedEmail: vi.fn<() => Promise<void>>(),
}));
const parentId = "11111111-1111-4111-8111-111111111111";
const childId = "22222222-2222-4222-8222-222222222222";
const attemptId = "33333333-3333-4333-8333-333333333333";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { scheduled.push(task); } }));
vi.mock("@sentry/nextjs", () => ({}));
vi.mock("@/lib/assessment-v2-report/results-email-server", () => ({ sendV2ResultsEmail: email }));
vi.mock("@/lib/assessment-v2-report/preview-server", () => ({ queueWorkbookPreview: preview }));
vi.mock("@/lib/assessment-v2-attempt/report-send-server", () => ({ sendSavedReportEmail: savedEmail }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: () => ({ open: true }) }));
vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({ supabaseAssessmentV2Store: () => ({ readAttempt: async () => null }) }));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/claim-store", async (original) => ({
  ...await original<typeof import("@/lib/assessment-v2-attempt/claim-store")>(),
  supabaseClaimV2Store: () => state.store,
}));
vi.mock("@/lib/supabase-admin", () => ({
  // Not on the team (admin_users); the parent row exists.
  adminClient: () => ({ from: (table: string) => ({ select: () => ({ eq: () => ({
    maybeSingle: async () => ({ data: table === "admin_users" ? null : { id: parentId }, error: null }),
  }) }) }) }),
}));
vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({
    auth: { getUser: async () => ({ data: { user: {
      id: parentId, email: "fixture@example.test", email_confirmed_at: state.verified ? "2026-12-05" : null,
    } } }) },
  }),
}));

import { memoryClaimV2Store } from "@/lib/assessment-v2-attempt/claim-store";
import { memoryAssessmentV2Store } from "@/lib/assessment-v2-attempt/memory-store";
import { generateAttemptToken, hashAttemptToken } from "@/lib/assessment-v2-attempt/token";
import { POST } from "./route";

function fixture(reportOnly = false) {
  const token = generateAttemptToken();
  const now = "2026-12-05T20:00:00.000Z";
  const attempts = memoryAssessmentV2Store();
  attempts.attempts.set(attemptId, {
    id: attemptId, accessTokenHash: hashAttemptToken(token), grade: 4, seed: 7, rulesVersion: "fixture",
    rules: DEFAULT_PLACEMENT_RULES, ladderVersions: [],
    startedAt: now, resumeUntil: now, status: "completed", lastAnswerAt: null, completedAt: now,
    result: {
      status: "placed", rulesVersion: "fixture", start: { levelId: "level-4", topicId: "4-1" }, workingLevel: "level-4",
      cutStep: null, rootCauseStatus: "not-checked", gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [],
    },
    flags: null, facts: null, parentId: null, childId: null, claimedAt: null, reportOnly: false,
  });
  const store = memoryClaimV2Store(attempts);
  state.store = store;
  if (reportOnly) {
    store.children.set(childId, { id: childId, parent_id: parentId, first_name: "Sam", grade: 4, province: "BC",
      country: "CA", subdivision: "BC", learning_goal: null, math_feeling: null, math_help: null, created_at: now });
    store.v2Books.add(childId);
  }
  return () => POST(new Request(`https://fixture.invalid/api/assessment-v2/attempts/${attemptId}/claim`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...(reportOnly ? { existingChildId: childId } : { firstName: "Sam" }), region: { country: "CA", subdivision: "BC" },
      goals: { goal: "catch_up", feeling: "okay", help: "parent" },
    }),
  }), { params: Promise.resolve({ id: attemptId }) });
}

describe("verified report claim hooks", () => {
  beforeEach(() => {
    scheduled.length = 0;
    email.mockReset().mockResolvedValue(undefined);
    preview.mockReset().mockResolvedValue(undefined);
    savedEmail.mockReset().mockResolvedValue(undefined);
    state.verified = true;
    vi.stubEnv("REPORT_V2_ENABLED", "on");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("schedules both hooks with the same verified owner and lets retries recover through the durable admissions", async () => {
    const claim = fixture();
    const first = await claim();
    const saved = await first.json();
    expect(first.status).toBe(200);
    expect(saved).toMatchObject({ alreadyClaimed: false, reportOnly: false });
    expect(scheduled).toHaveLength(1);
    expect(email).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    await scheduled[0]();
    expect(email).toHaveBeenCalledExactlyOnceWith(expect.anything(), { parentId, childId: saved.childId, attemptId });
    expect(preview).toHaveBeenCalledExactlyOnceWith(parentId, attemptId);
    // The saved report email runs after the results email: both hold the attempt's one report email, so one sends.
    expect(savedEmail).toHaveBeenCalledExactlyOnceWith(expect.anything(), { parentId, childId: saved.childId, attemptId }, { email: "fixture@example.test" }, "https://fixture.invalid");
    expect(email.mock.invocationCallOrder[0]).toBeLessThan(savedEmail.mock.invocationCallOrder[0]);
    expect(savedEmail.mock.invocationCallOrder[0]).toBeLessThan(preview.mock.invocationCallOrder[0]);

    const retry = await claim();
    expect(await retry.json()).toMatchObject({ alreadyClaimed: true, childId: saved.childId });
    expect(scheduled).toHaveLength(2);
    await scheduled[1]();
    expect(email).toHaveBeenCalledTimes(2);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(savedEmail).toHaveBeenCalledTimes(1);
  });

  it("keeps the email for a report-only claim and skips its workbook preview", async () => {
    const response = await fixture(true)();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reportOnly: true, childId });
    await scheduled[0]();
    expect(email).toHaveBeenCalledExactlyOnceWith(expect.anything(), { parentId, childId, attemptId });
    expect(preview).not.toHaveBeenCalled();
  });

  it("runs the preview if the results handler throws", async () => {
    const claim = fixture();
    email.mockRejectedValueOnce(new Error("fixture results failure"));
    expect((await claim()).status).toBe(200);
    await expect(scheduled[0]()).rejects.toThrow("fixture results failure");
    expect(preview).toHaveBeenCalledExactlyOnceWith(parentId, attemptId);
  });

  it("queues nothing for an unverified claim", async () => {
    state.verified = false;
    expect((await fixture()()).status).toBe(403);
    expect(scheduled).toEqual([]);
  });

  it("sends only the saved report email while Report v2 is off, and nothing for a retry", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    const claim = fixture();
    expect((await claim()).status).toBe(200);
    expect(scheduled).toHaveLength(1);
    await scheduled[0]();
    expect(savedEmail).toHaveBeenCalledOnce();
    expect(email).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect((await claim()).status).toBe(200);
    expect(scheduled).toHaveLength(1);
  });
});
