import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { StartState } from "@/lib/assessment";

const CHILD = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";

const { access, start, states, child, v2 } = vi.hoisted(() => ({
  access: vi.fn<typeof import("@/lib/assessment-v2-attempt/access-server").assessmentV2Access>(),
  start: vi.fn<typeof import("@/lib/assessment-v2-attempt/parent-start").startParentAttemptV2>(),
  states: { current: new Map<string, StartState>() as Map<string, StartState> | null },
  child: { grade: 5 },
  v2: { attempts: [] as import("@/lib/assessment-v2-attempt/account-state").V2ChildAttempt[], fail: false },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => ({ userAgent: () => ({ device: {} }) }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({}),
  parentId: async () => "p1",
  sessionClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: CHILD, first_name: "Leah", grade: child.grade, province: "BC" } }) }) }) }),
  }),
}));
vi.mock("@/lib/test-attempt-server", () => ({ parentStartStatesOrNull: async () => states.current }));
vi.mock("@/lib/assessment-v2-attempt/account-state-server", () => ({
  readV2ChildAttempts: async () => {
    if (v2.fail) throw new Error("assessment v2 child attempts: read failed");
    return v2.attempts;
  },
}));
vi.mock("@/lib/child-goals-server", () => ({ childNeedsGoals: async () => false }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({ parentStartServerDeps: () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/parent-start", () => ({ startParentAttemptV2: start }));
vi.mock("@/components/test", () => ({ TakeTest: () => null }));
import TestPage from "./page";

const open = async () => (await TestPage({ params: Promise.resolve({ childId: CHILD }) } as PageProps<"/account/test/[childId]">)) as ReactElement<{ mode: string }>;

beforeEach(() => {
  states.current = new Map();
  v2.attempts = [];
  v2.fail = false;
  child.grade = 5;
  access.mockReset().mockResolvedValue({ open: true, parentId: "p1" });
  start.mockReset().mockResolvedValue({
    ok: true, status: "in_progress", attemptId: ATTEMPT, grade: 5, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "2026-12-08T00:00:00.000Z",
    question: null as never, resumed: false, childId: CHILD, reportOnly: false,
  });
});
afterEach(() => { vi.unstubAllEnvs(); });

it.each([undefined, "test-only", "off"])("opens a new v1 test when ASSESSMENT_V2_ENABLED is %s", async (value) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
  expect((await open()).props.mode).toBe("new");
  expect(start).not.toHaveBeenCalled();
});

it("starts the child's v2 test and opens it once ASSESSMENT_V2_ENABLED is on", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  await expect(open()).rejects.toThrow(`REDIRECT /start/resume?attempt=${ATTEMPT}`);
  expect(access).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ parentId: "p1", childId: CHILD }));
});

it.each([
  ["resume", { kind: "resume", attemptId: ATTEMPT, resumeUntil: Date.parse("2026-12-08T00:00:00Z") }],
  ["finish", { kind: "finish", attemptId: ATTEMPT }],
] satisfies [string, StartState][])("lets an in-progress v1 test %s on v1 when ASSESSMENT_V2_ENABLED is on", async (mode, state) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  states.current = new Map([[CHILD, state]]);
  expect((await open()).props.mode).toBe(mode);
  expect(start).not.toHaveBeenCalled();
});

it("keeps the v1 test for a child below Grade 3 when ASSESSMENT_V2_ENABLED is on", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  child.grade = 2;
  expect((await open()).props.mode).toBe("new");
  expect(start).not.toHaveBeenCalled();
});

it("does not offer new tests during the pause and keeps the existing owner resume route", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-09T18:00:00Z");
  await expect(open()).rejects.toThrow("REDIRECT /account");
  v2.attempts = [{ id: ATTEMPT, childId: CHILD, status: "in_progress", resumeUntil: Date.now() + 60_000, completedAt: null }];
  await expect(open()).rejects.toThrow(`REDIRECT /start/resume?attempt=${ATTEMPT}`);
  expect(start).not.toHaveBeenCalled();
});

const DAY = 24 * 60 * 60_000;
const REPORT = "55555555-5555-4555-8555-555555555555";
const completed = (daysAgo: number) => ({ id: REPORT, childId: CHILD, status: "completed" as const, resumeUntil: Date.now() - (daysAgo - 1) * DAY, completedAt: Date.now() - daysAgo * DAY });

it.each(["on", "test-only", undefined])("sends the parent back to the child's v2 report from the last 30 days, with no new attempt (ASSESSMENT_V2_ENABLED=%s)", async (value) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
  v2.attempts = [completed(3)];
  await expect(open()).rejects.toThrow(`REDIRECT /account/report/${REPORT}`);
  expect(start).not.toHaveBeenCalled();
});

it("resumes the child's open v2 attempt rather than starting another", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  v2.attempts = [{ id: ATTEMPT, childId: CHILD, status: "in_progress", resumeUntil: Date.now() + DAY, completedAt: null }, completed(40)];
  await expect(open()).rejects.toThrow(`REDIRECT /start/resume?attempt=${ATTEMPT}`);
  expect(start).not.toHaveBeenCalled();
});

it("starts a new v2 test once the 30 days after the last v2 test have passed", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  v2.attempts = [completed(31)];
  await expect(open()).rejects.toThrow(`REDIRECT /start/resume?attempt=${ATTEMPT}`);
  expect(start).toHaveBeenCalledOnce();
});

it("starts no v2 test when the child's v1 tests cannot be read, and fails closed", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  states.current = null;
  await expect(open()).rejects.toThrow("the child's v1 tests cannot be read");
  expect(start).not.toHaveBeenCalled();
});

it("starts no v2 test when the child's v2 attempts cannot be read", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  v2.fail = true;
  await expect(open()).rejects.toThrow("read failed");
  expect(start).not.toHaveBeenCalled();
});

it.each(["test-only", "off"])("keeps the v1 page as before when nothing can be read under %s", async (value) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
  states.current = null;
  v2.fail = true;
  expect((await open()).props.mode).toBe("new");
  expect(start).not.toHaveBeenCalled();
});

it("keeps a Grade 2 child's v1 test when the v2 attempts cannot be read under on", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  child.grade = 2;
  v2.fail = true;
  expect((await open()).props.mode).toBe("new");
});
