import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { StartState } from "@/lib/assessment";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { parentTestTarget, publicStartTarget } = await import("./cutover");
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
  return { env, parentId: PARENT, childId: CHILD, grade: 5, v1State: START, gate: gateFor(env, over.parentId ?? PARENT), deps: () => deps, start: started(), ...over };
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
});

describe("a signup pause with ASSESSMENT_V2_ENABLED=on", () => {
  const env = { ASSESSMENT_V2_ENABLED: "on", SIGNUP_PAUSE_FROM: PAUSE };

  it("keeps a signed-out visitor on the v1 signup, which shows the pause", async () => {
    expect(await publicStartTarget(env, {}, gateFor(env, null))).toBeNull();
  });

  it("still starts v2 for a family saved before the cutoff", async () => {
    expect(await parentTestTarget(parentInput(env))).toBe(`/start/resume?attempt=${ATTEMPT}`);
  });

  it("starts no v2 test for a family created after the cutoff", async () => {
    const input = parentInput(env, { gate: gateFor(env, PARENT, familyDb({ [PARENT]: "2026-12-02T00:00:00Z" })) });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });

  it("starts no v2 test when the family's creation time cannot be read", async () => {
    const input = parentInput(env, { gate: gateFor(env, PARENT, familyDb({})) });
    expect(await parentTestTarget(input)).toBeNull();
    expect(input.start).not.toHaveBeenCalled();
  });
});
