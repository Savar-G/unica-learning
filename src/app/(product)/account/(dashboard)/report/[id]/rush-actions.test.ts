import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeRushedReport, startReportRetake } from "./rush-actions";

const { state, start, attempt, rpc } = vi.hoisted(() => ({
  state: { member: false },
  start: vi.fn(),
  attempt: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); },
  redirect: (path: string) => { throw new Error(path); },
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({ rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
    data: state.member ? { parent_id: "fixture-parent" } : null, error: null,
  }) }) }) }) }),
  parentId: async () => "fixture-parent",
  sessionClient: async () => ({}),
}));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: async () => ({ open: true }) }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({}));
vi.mock("@/lib/assessment-v2-attempt/service", () => ({}));
vi.mock("@/lib/assessment-v2-report/rush-server", () => ({ readReportRetake: start, ownedRushedAttempt: attempt }));

describe("rushed report actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.member = true;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("blocks a new retake during the pause and still follows an existing retake", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const open = "22222222-2222-4222-8222-222222222222";
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-09T18:00:00Z");
    attempt.mockResolvedValue({ grade: 4 });
    start.mockResolvedValueOnce({ latest: id, available: true, openId: null });
    await expect(startReportRetake(id)).rejects.toThrow(`/account/report/${id}`);
    start.mockResolvedValueOnce({ latest: id, available: true, openId: open });
    await expect(startReportRetake(id)).rejects.toThrow(`/start/resume?attempt=${open}`);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { grade: 9, grades: undefined, to: "/start/test?waitlist-grade=9" },
    { grade: 10, grades: "3-9", to: "/start/test?waitlist-grade=10" },
    { grade: 9, grades: "", to: "admission range is invalid" },
  ])("starts no retake for Grade $grade when the open grades are $grades", async ({ grade, grades, to }) => {
    const id = "11111111-1111-4111-8111-111111111111";
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-10");
    vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", grades);
    attempt.mockResolvedValue({ grade });
    start.mockResolvedValue({ latest: id, available: true, openId: null });
    await expect(startReportRetake(id)).rejects.toThrow(to);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([startReportRetake, acknowledgeRushedReport])("denies %s before touching attempts for either rollout gate", async (action) => {
    const id = "11111111-1111-4111-8111-111111111111";
    state.member = false;
    await expect(action(id)).rejects.toThrow("not found");
    state.member = true;
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    await expect(action(id)).rejects.toThrow("not found");
    expect(start).not.toHaveBeenCalled();
    expect(attempt).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
