import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { StartState } from "@/lib/assessment";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { newV1Refused, parentTestTarget, publicStartTarget } = await import("./cutover");
type ParentTestInput = import("./cutover").ParentTestInput;
type ParentStartV2Deps = import("./parent-start").ParentStartV2Deps;

const PARENT = "11111111-1111-4111-8111-111111111111";
const TESTER = "22222222-2222-4222-8222-222222222222";
const CHILD = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";
const PAUSE = "2026-12-01T00:00:00Z";

/** A synthetic database: TESTER is a test family, and each parent row has the creation time given. */
function familyDb(created: Record<string, string>): SupabaseClient<Database> {
  const fetch = async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const want = (url.searchParams.get("parent_id") ?? url.searchParams.get("user_id") ?? url.searchParams.get("id") ?? "").replace("eq.", "");
    const rows = table === "test_accounts" && want === TESTER ? [{ parent_id: want }]
      : table === "parents" && created[want] ? [{ created_at: created[want] }]
      : [];
    return Response.json(rows);
  };
  return createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
}

const BEFORE_PAUSE = { [PARENT]: "2026-11-01T00:00:00Z", [TESTER]: "2026-11-01T00:00:00Z" };
const gateFor = (env: Record<string, string | undefined>, parent: string | null, db = familyDb(BEFORE_PAUSE)) => vi.fn(() => assessmentV2Access(env, { signedIn: async () => parent, db }));

const START: StartState = { kind: "start", retake: false };
const deps = {} as ParentStartV2Deps;
const started = () => vi.fn<NonNullable<ParentTestInput["start"]>>(async (input) => ({
  ok: true, status: "in_progress", attemptId: ATTEMPT, grade: 5, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "2026-12-08T00:00:00.000Z",
  question: null as never, resumed: false, childId: input.childId, reportOnly: false,
}));

function parentInput(env: Record<string, string | undefined>, over: Partial<ParentTestInput> = {}): ParentTestInput {
  return { env, parentId: PARENT, childId: CHILD, grade: 5, v1State: START, v2Attempts: async () => [], gate: gateFor(env, over.parentId ?? PARENT), deps: () => deps, start: started(), ...over };
}

describe("the default switch keeps every family on v1", () => {
  it.each([{}, { ASSESSMENT_V2_ENABLED: "test-only" }, { ASSESSMENT_V2_ENABLED: "off" }, { ASSESSMENT_V2_ENABLED: "ON" }])("keeps public /start on the v1 signup with %o", async (env) => {
    const gate = gateFor(env, null);
    expect(await publicStartTarget(env, { utm_source: "flyer" }, gate)).toBeNull();
    expect(gate).not.toHaveBeenCalled();
  });

  it.each([{}, { ASSESSMENT_V2_ENABLED: "test-only" }, { ASSESSMENT_V2_ENABLED: "off" }])("keeps a parent's Start test on v1 with %o", async (env) => {
    const input = parentInput(env);
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.gate).not.toHaveBeenCalled();
    expect(input.start).not.toHaveBeenCalled();
  });

  it("keeps a test family on v1 at Start test under test-only, while v2 stays open to it at its own pages", async () => {
    const env = { ASSESSMENT_V2_ENABLED: "test-only" };
    const input = parentInput(env, { parentId: TESTER });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
    expect(await assessmentV2Access(env, { signedIn: async () => TESTER, db: familyDb(BEFORE_PAUSE) })).toEqual({ open: true, parentId: TESTER });
    expect(await assessmentV2Access(env, { signedIn: async () => PARENT, db: familyDb(BEFORE_PAUSE) })).toEqual({ open: false, parentId: PARENT });
  });
});

describe("ASSESSMENT_V2_ENABLED=on cuts new tests over to v2", () => {
  const env = { ASSESSMENT_V2_ENABLED: "on" };

  it("sends a signed-out visitor's /start to the v2 test with the visit's query", async () => {
    expect(await publicStartTarget(env, {}, gateFor(env, null))).toBe("/start/test");
    expect(await publicStartTarget(env, { utm_source: "flyer", referral: "U-SOURCE1", tag: ["a", "b"], none: undefined }, gateFor(env, null)))
      .toBe("/start/test?utm_source=flyer&referral=U-SOURCE1&tag=a&tag=b");
  });

  it.each([
    ["a first test", START],
    ["a retake after the wait", { kind: "start", retake: true }],
    ["Start again after a v1 test ran out of time", { kind: "expired", attemptId: ATTEMPT }],
  ] satisfies [string, StartState][])("starts the child's v2 test for %s", async (_name, v1State) => {
    const input = parentInput(env, { v1State });
    expect(await parentTestTarget(input)).toBe(`/start/resume?attempt=${ATTEMPT}`);
    expect(input.start).toHaveBeenCalledOnce();
    expect(input.start).toHaveBeenCalledWith(expect.objectContaining({ parentId: PARENT, childId: CHILD }));
  });

  it.each([
    ["an in-progress v1 test", { kind: "resume", attemptId: ATTEMPT, resumeUntil: Date.parse("2026-12-08T00:00:00Z") }],
    ["a v1 test with every answer in, still to finish", { kind: "finish", attemptId: ATTEMPT }],
    ["the 30-day wait after a completed v1 test", { kind: "wait", completedAt: 0, opensAt: 1 }],
  ] satisfies [string, StartState][])("leaves %s on the v1 engine", async (_name, v1State) => {
    const input = parentInput(env, { v1State });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });

  it.each([0, 1, 2])("keeps a Grade %i child on v1, since v2 is for Grades 3 to 12", async (grade) => {
    const input = parentInput(env, { grade });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });

  it("never falls back to a new v1 test when v2 cannot start", async () => {
    await expect(parentTestTarget(parentInput(env, { deps: () => null }))).rejects.toThrow("the secret key is not set");
    const refused = vi.fn<NonNullable<ParentTestInput["start"]>>(async () => ({ ok: false, code: "bank_unavailable", status: 503, message: "No." }));
    await expect(parentTestTarget(parentInput(env, { start: refused }))).rejects.toThrow("assessment v2 cut-over: bank_unavailable");
  });

  describe.each([
    { range: "3-6", live: [6], closed: [7, 8, 9, 12] },
    { range: "3-8", live: [6, 7, 8], closed: [9, 12] },
    { range: "3-10", grades: "3-9", live: [8, 9], closed: [10, 11, 12] },
  ])("signed-in Start test with levels $range", ({ range, grades, live, closed }) => {
    it.each(live)("starts an owned attempt for Grade %i", async (grade) => {
      const input = parentInput({ ...env, ASSESSMENT_V2_LIVE_LEVELS: range, ASSESSMENT_V2_LIVE_GRADES: grades }, { grade });
      expect(await parentTestTarget(input)).toBe(`/start/resume?attempt=${ATTEMPT}`);
      expect(input.start).toHaveBeenCalledOnce();
    });

    it.each(closed)("opens the waitlist for Grade %i", async (grade) => {
      const input = parentInput({ ...env, ASSESSMENT_V2_LIVE_LEVELS: range, ASSESSMENT_V2_LIVE_GRADES: grades }, { grade });
      expect(await parentTestTarget(input)).toBe(`/start/test?waitlist-grade=${grade}`);
      expect(input.start).not.toHaveBeenCalled();
    });
  });
});

describe("the signup pause blocks new starts on both engines", () => {
  const env = { ASSESSMENT_V2_ENABLED: "on", SIGNUP_PAUSE_FROM: PAUSE };

  it("keeps a signed-out visitor on the account-first signup", async () => {
    const gate = gateFor(env, null);
    expect(await publicStartTarget(env, {}, gate)).toBeNull();
    expect(gate).not.toHaveBeenCalled();
  });

  it.each([
    ["on", 5, START],
    ["on", 2, START],
    ["off", 6, { kind: "expired", attemptId: ATTEMPT }],
  ] satisfies [string, number, StartState][])("returns the owner to their account for a new test (%s, grade %s)", async (mode, grade, v1State) => {
    const input = parentInput({ ...env, ASSESSMENT_V2_ENABLED: mode }, { grade, v1State });
    expect(await parentTestTarget(input)).toBe("/account");
    expect(input.start).not.toHaveBeenCalled();
  });

  it("still routes an owner to their open attempt or the saved report", async () => {
    const now = Date.parse("2026-12-08T00:00:00Z");
    const v2 = { id: ATTEMPT, childId: CHILD, resumeUntil: now + 60_000 };
    const open = parentInput(env, { now, v2Attempts: async () => [{ ...v2, status: "in_progress", completedAt: null }] });
    expect(await parentTestTarget(open)).toBe(`/start/resume?attempt=${ATTEMPT}`);
    expect(open.start).not.toHaveBeenCalled();
    const saved = parentInput(env, { now, v2Attempts: async () => [{ ...v2, status: "completed", completedAt: now - 60_000 }] });
    expect(await parentTestTarget(saved)).toBe(`/account/report/${ATTEMPT}`);
    expect(saved.start).not.toHaveBeenCalled();
  });

  it("leaves an in-progress v1 test on its engine", async () => {
    const input = parentInput(env, { v1State: { kind: "resume", attemptId: ATTEMPT, resumeUntil: Date.now() + 60_000 } });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });
});

describe("a v1 state that cannot be read", () => {
  it("starts no v2 test with ASSESSMENT_V2_ENABLED=on: it throws instead of starting over an open v1 test or the wait", async () => {
    const input = parentInput({ ASSESSMENT_V2_ENABLED: "on" }, { v1State: null });
    await expect(parentTestTarget(input)).rejects.toThrow("the child's v1 tests cannot be read");
    expect(input.start).not.toHaveBeenCalled();
  });

  it.each([{}, { ASSESSMENT_V2_ENABLED: "test-only" }, { ASSESSMENT_V2_ENABLED: "off" }])("keeps the v1 page as before with %o", async (env) => {
    const input = parentInput(env, { v1State: null });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });

  it("keeps a Grade 2 child on v1 with ASSESSMENT_V2_ENABLED=on", async () => {
    expect(await parentTestTarget(parentInput({ ASSESSMENT_V2_ENABLED: "on" }, { v1State: null, grade: 2 }))).toBeNull();
  });

  it("still opens the child's open v2 attempt, which writes nothing", async () => {
    const env = { ASSESSMENT_V2_ENABLED: "on" };
    const input = parentInput(env, { v1State: null, v2Attempts: async () => [{ id: ATTEMPT, childId: CHILD, status: "in_progress", resumeUntil: Date.now() + 60_000, completedAt: null }] });
    expect(await parentTestTarget(input)).toBe(`/start/resume?attempt=${ATTEMPT}`);
    expect(input.start).not.toHaveBeenCalled();
  });
});

describe("the v1 start request refuses a brand-new v1 test while v2 is the child's test", () => {
  const closed = vi.fn(async () => ({ open: false, parentId: null }));
  const openGate = vi.fn(async () => ({ open: true, parentId: PARENT }));

  it("refuses with ASSESSMENT_V2_ENABLED=on for a child in Grades 3 to 12, without reading the v2 attempts", async () => {
    const openV2 = vi.fn(async () => false);
    expect(await newV1Refused({ env: { ASSESSMENT_V2_ENABLED: "on" }, grade: 5, gate: openGate, openV2 })).toBe(true);
    expect(openV2).not.toHaveBeenCalled();
  });

  it.each([0, 1, 2])("never refuses a Grade %i child", async (grade) => {
    expect(await newV1Refused({ env: { ASSESSMENT_V2_ENABLED: "on" }, grade, gate: openGate, openV2: async () => true })).toBe(false);
  });

  it("does not apply the v2 cut-over to a family with the v2 gate closed", async () => {
    expect(await newV1Refused({ env: { ASSESSMENT_V2_ENABLED: "on" }, grade: 5, gate: closed, openV2: async () => true })).toBe(false);
  });

  it("under test-only refuses only beside an open v2 attempt", async () => {
    const env = { ASSESSMENT_V2_ENABLED: "test-only" };
    expect(await newV1Refused({ env, grade: 5, gate: openGate, openV2: async () => true })).toBe(true);
    expect(await newV1Refused({ env, grade: 5, gate: openGate, openV2: async () => false })).toBe(false);
    expect(await newV1Refused({ env, grade: 5, gate: closed, openV2: async () => true })).toBe(false);
  });

  it("never refuses with ASSESSMENT_V2_ENABLED=off", async () => {
    expect(await newV1Refused({ env: { ASSESSMENT_V2_ENABLED: "off" }, grade: 5, gate: openGate, openV2: async () => true })).toBe(false);
  });

  it("throws when the open v2 attempts cannot be read, so the start fails closed", async () => {
    await expect(newV1Refused({ env: { ASSESSMENT_V2_ENABLED: "test-only" }, grade: 5, gate: openGate, openV2: async () => { throw new Error("read failed"); } })).rejects.toThrow("read failed");
  });
});
