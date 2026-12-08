import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { StartState } from "@/lib/assessment";

const CHILD = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";

const { access, start, states, child } = vi.hoisted(() => ({
  access: vi.fn<typeof import("@/lib/assessment-v2-attempt/access-server").assessmentV2Access>(),
  start: vi.fn<typeof import("@/lib/assessment-v2-attempt/parent-start").startParentAttemptV2>(),
  states: { current: new Map<string, StartState>() },
  child: { grade: 5 },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => ({ userAgent: () => ({ device: {} }) }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
vi.mock("@/lib/supabase-auth", () => ({
  parentId: async () => "p1",
  sessionClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: CHILD, first_name: "Leah", grade: child.grade, province: "BC" } }) }) }) }),
  }),
}));
vi.mock("@/lib/test-attempt-server", () => ({ parentStartStates: async () => states.current }));
vi.mock("@/lib/child-goals-server", () => ({ childNeedsGoals: async () => false }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({ parentStartServerDeps: () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/parent-start", () => ({ startParentAttemptV2: start }));
vi.mock("@/components/test", () => ({ TakeTest: () => null }));
import TestPage from "./page";

const open = async () => (await TestPage({ params: Promise.resolve({ childId: CHILD }) } as PageProps<"/account/test/[childId]">)) as ReactElement<{ mode: string }>;

beforeEach(() => {
  states.current = new Map();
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

it("keeps the v1 test for a family the signup pause closes v2 to", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  access.mockResolvedValue({ open: false, parentId: null });
  expect((await open()).props.mode).toBe("new");
  expect(start).not.toHaveBeenCalled();
});
