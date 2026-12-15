import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import { computeAttemptV2Flags } from "./flags";
import { testPin } from "./stored-placement.fixtures";
import { MAX_CHILDREN } from "@/lib/account";
import { MATH_FEELINGS, MATH_HELPS, SIGNUP_GOALS } from "@/lib/learning-style";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb } = await import("./attempt.fixtures");
const { CLAIM_FIRST_NAME_MAX, claimAttemptV2, parseClaimBody } = await import("./claim");
const { REGION_SUBDIVISIONS } = await import("./regions");
const { claimBodyOf } = await import("./test-client");
const { claimAttemptRoute } = await import("./claim-route");
const { memoryClaimV2Store, supabaseClaimV2Store } = await import("./claim-store");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { generateAttemptToken, hashAttemptToken } = await import("./token");
type ClaimV2Store = import("./claim-store").ClaimV2Store;
type AttemptV2Row = import("./types").AttemptV2Row;

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-04T17:00:00.000Z");
const PARENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GOALS = { goal: "catch_up", feeling: "okay", help: "parent" };
const BC = { country: "CA", subdivision: "BC" };
const CREATED_AT = new Date(T0 - HOUR).toISOString();

type Rec = Record<string, unknown>;
interface Seed { status?: AttemptV2Row["status"]; grade?: number; startedAt?: string; resumeUntil?: string; parentId?: string | null; childId?: string | null; answers?: number }
interface Env {
  store: ClaimV2Store;
  seed(seed?: Seed): { id: string; token: string };
  addChild(parentId: string, name?: string): string;
  addV2Book(parentId: string, childId: string): void;
  children(): Rec[];
  answerCount(attemptId: string): number;
  deleteParent(parentId: string): void;
  deleteChild(parentId: string, childId: string): void;
  /** Moves an open attempt's window, as an answer does. */
  extendWindow(attemptId: string, resumeUntil: string): void;
}

const answerRow = (position: number) => ({
  position, levelId: "2", topicId: "2-1", questionId: `q${position}`, boxes: ["1"], right: true, timeMs: 4000, awayCount: 0, awayMs: 0, answeredAt: new Date(T0).toISOString(),
});
const RESULT = { placedLevelId: "2" } as unknown as NonNullable<AttemptV2Row["result"]>;

function attemptRow(id: string, token: string, seed: Seed): AttemptV2Row {
  const startedAt = seed.startedAt ?? new Date(T0 - HOUR).toISOString();
  const status = seed.status ?? "completed";
  return {
    id, accessTokenHash: hashAttemptToken(token), grade: seed.grade ?? 4, seed: 7, rulesVersion: "r1", rules: { ...DEFAULT_PLACEMENT_RULES, version: "r1" },
    ladderVersions: [testPin(2, "2")], startedAt, resumeUntil: seed.resumeUntil ?? new Date(T0 + 23 * HOUR).toISOString(), status, lastAnswerAt: null,
    completedAt: status === "completed" ? new Date(T0).toISOString() : null, result: status === "completed" ? RESULT : null,
    flags: status === "completed" ? computeAttemptV2Flags(Array.from({ length: seed.answers ?? 2 }, (_, i) => answerRow(i))) : null, facts: null,
    parentId: seed.parentId ?? null, childId: seed.childId ?? null, claimedAt: seed.parentId ? new Date(T0).toISOString() : null, reportOnly: false,
  };
}

const CASES: { name: string; make(): Env }[] = [
  {
    name: "memoryClaimV2Store",
    make() {
      const attempts = memoryAssessmentV2Store();
      const store = memoryClaimV2Store(attempts);
      return {
        store,
        seed(seed = {}) {
          const id = crypto.randomUUID(), token = generateAttemptToken();
          attempts.attempts.set(id, attemptRow(id, token, seed));
          attempts.answers.set(id, Array.from({ length: seed.answers ?? 2 }, (_, i) => answerRow(i)));
          return { id, token };
        },
        addChild(parentId, name = "Ava") {
          const id = crypto.randomUUID();
          store.children.set(id, { id, parent_id: parentId, first_name: name, grade: 4, created_at: CREATED_AT, province: "BC", country: null, subdivision: null, learning_goal: null, math_feeling: null, math_help: null });
          return id;
        },
        addV2Book: (_parentId, childId) => void store.v2Books.add(childId),
        children: () => [...store.children.values()].map((c) => ({ ...c })),
        answerCount: (id) => attempts.answers.get(id)?.length ?? 0,
        deleteParent: (parentId) => store.deleteParent(parentId),
        deleteChild: (parentId, childId) => store.deleteChild(parentId, childId),
        extendWindow: (attemptId, resumeUntil) => void attempts.attempts.set(attemptId, { ...attempts.attempts.get(attemptId)!, resumeUntil }),
      };
    },
  },
  {
    name: "supabaseClaimV2Store (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      const store = supabaseClaimV2Store(fake.db, supabaseAssessmentV2Store(fake.db), async () => { throw new Error("First family is covered by the Auth route test"); });
      return {
        store,
        seed(seed = {}) {
          const id = crypto.randomUUID(), token = generateAttemptToken();
          const row = attemptRow(id, token, seed);
          fake.attempts.push({
            id, access_token_hash: row.accessTokenHash, status: row.status, grade: row.grade, seed: row.seed, rules_version: row.rulesVersion, rules: row.rules,
            ladder_versions: row.ladderVersions, started_at: row.startedAt, last_answer_at: null, resume_until: row.resumeUntil, completed_at: row.completedAt,
            result: row.result, flags: row.flags, parent_id: row.parentId, child_id: row.childId, claimed_at: row.claimedAt, report_only: false,
          });
          for (let i = 0; i < (seed.answers ?? 2); i++) {
            const a = answerRow(i);
            fake.answers.push({ id: crypto.randomUUID(), attempt_id: id, position: a.position, level_id: a.levelId, topic_id: a.topicId, question_id: a.questionId, boxes: a.boxes, right: a.right, time_ms: a.timeMs, away_count: 0, away_ms: 0, answered_at: a.answeredAt });
          }
          return { id, token };
        },
        addChild(parentId, name = "Ava") {
          const id = crypto.randomUUID();
          fake.children.push({ id, parent_id: parentId, first_name: name, grade: 4, created_at: CREATED_AT, province: "BC", country: null, subdivision: null, learning_goal: null, math_feeling: null, math_help: null });
          return id;
        },
        addV2Book: (parentId, childId) => void fake.workbooks.push({ id: crypto.randomUUID(), parent_id: parentId, child_id: childId, generator: "v2" }),
        children: () => fake.children,
        answerCount: (id) => fake.answers.filter((a) => a.attempt_id === id).length,
        deleteParent: (parentId) => fake.deleteParent(parentId),
        deleteChild: (parentId, childId) => fake.deleteChild(parentId, childId),
        extendWindow: (attemptId, resumeUntil) => void Object.assign(fake.attempts.find((a) => a.id === attemptId)!, { resume_until: resumeUntil }),
      };
    },
  },
];

describe.each(CASES)("claim by verified email over $name", ({ make }) => {
  let env: Env;
  beforeEach(() => {
    vi.clearAllMocks();
    env = make();
  });

  const claim = (attemptId: string, token: string | null, body: Rec, who: { parentId?: string | null; emailVerified?: boolean; restricted?: boolean; createNewChild?: boolean } = {}) =>
    claimAttemptV2({ attemptId, token, parentId: who.parentId === undefined ? PARENT : who.parentId, emailVerified: who.emailVerified ?? true, restricted: who.restricted, createNewChild: who.createNewChild, body, store: env.store, now: () => T0 });
  const attempt = async (id: string) => env.store.readAttempt(id);
  const goodBody = { firstName: "Maya", region: BC, goals: GOALS };

  it("makes a goal-only child and keeps omitted legacy answers on an existing child", async () => {
    const first = env.seed({ grade: 7 });
    const created = await claim(first.id, first.token, { ...goodBody, goals: { goal: "catch_up" } });
    if (!created.ok) throw new Error(created.message);
    expect(env.children().find((child) => child.id === created.childId)).toMatchObject({
      learning_goal: "catch_up", math_feeling: null, math_help: null,
    });
    const legacy = env.seed({ grade: 7 });
    expect(await claim(legacy.id, legacy.token, { existingChildId: created.childId, region: BC, goals: GOALS })).toMatchObject({ ok: true });
    const next = env.seed({ grade: 7 });
    const goalOnly = { existingChildId: created.childId, region: BC, goals: { goal: "next_grade" } };
    expect(await claim(next.id, next.token, goalOnly)).toMatchObject({ ok: true });
    expect(await claim(next.id, next.token, goalOnly)).toMatchObject({ ok: true, alreadyClaimed: true });
    expect(env.children()).toHaveLength(1);
    expect(env.children()[0]).toMatchObject({ learning_goal: "next_grade", math_feeling: "okay", math_help: "parent" });
  });

  it.each([
    { region: { country: "ca", subdivision: "bc" }, saved: { country: "CA", subdivision: "BC", province: "BC" } },
    { region: { country: "CA", subdivision: "NS" }, saved: { country: "CA", subdivision: "NS", province: "other" } },
    { region: { country: "US", subdivision: "TX" }, saved: { country: "US", subdivision: "TX", province: "other" } },
  ])("creates the child with the name, region $region.subdivision and goals, and links the attempt", async ({ region, saved }) => {
    const { id, token } = env.seed({ grade: 7 });
    const done = await claim(id, token, { firstName: "  Maya ", region, goals: GOALS });
    expect(done).toMatchObject({ ok: true, attemptId: id, alreadyClaimed: false, reportOnly: false, reportPath: `/account/report/${id}` });
    if (!done.ok) return;
    expect(Object.keys(done).sort()).toEqual(["alreadyClaimed", "attemptId", "childId", "ok", "reportOnly", "reportPath"]);
    expect(env.children()).toEqual([expect.objectContaining({
      id: done.childId, parent_id: PARENT, first_name: "Maya", grade: 7, ...saved, learning_goal: "catch_up", math_feeling: "okay", math_help: "parent",
    })]);
    expect(await attempt(id)).toMatchObject({ parentId: PARENT, childId: done.childId, claimedAt: new Date(T0).toISOString(), reportOnly: false });
  });

  it.each([false, true])("links to an existing child (v2 book: %s), saving its region and goals", async (book) => {
    const childId = env.addChild(PARENT);
    if (book) env.addV2Book(PARENT, childId);
    const { id, token } = env.seed();
    const done = await claim(id, token, { existingChildId: childId.toUpperCase(), region: { country: "US", subdivision: "WA" }, goals: GOALS });
    expect(done).toMatchObject({ ok: true, childId, alreadyClaimed: false, reportOnly: book });
    expect(env.children()).toHaveLength(1);
    expect(env.children()[0]).toMatchObject({ first_name: "Ava", country: "US", subdivision: "WA", province: "other", learning_goal: "catch_up" });
    expect(await attempt(id)).toMatchObject({ parentId: PARENT, childId, reportOnly: book });
  });

  it("asks for a choice even when the family has only one child", async () => {
    const childId = env.addChild(PARENT, "Maya");
    env.addChild(OTHER, "Maya");
    const { id, token } = env.seed();
    expect(await claim(id, token, goodBody)).toMatchObject({
      ok: false, code: "choose_child", children: [{ id: childId, firstName: "Maya", grade: 4, createdAt: CREATED_AT, unavailable: false }],
    });
    expect(env.children()).toHaveLength(2);
  });

  it.each([false, true])("lists all children and saves the explicit choice (create new: %s)", async (createNewChild) => {
    const first = env.addChild(PARENT, "Maya");
    const second = env.addChild(PARENT, "Leo");
    const { id, token } = env.seed();
    expect(await claim(id, token, goodBody)).toMatchObject({
      ok: false, code: "choose_child", children: [{ id: first, firstName: "Maya" }, { id: second, firstName: "Leo" }],
    });
    expect((await attempt(id))?.parentId).toBeNull();
    expect(env.children()).toHaveLength(2);
    const body = createNewChild ? goodBody : { existingChildId: second, region: BC, goals: GOALS };
    const done = await claim(id, token, body, { createNewChild });
    expect(done).toMatchObject({ ok: true, childId: createNewChild ? expect.not.stringMatching(new RegExp(`${first}|${second}`)) : second });
    expect(env.children()).toHaveLength(createNewChild ? 3 : 2);
  });

  it("asks for a choice when a concurrent first save adds a child", async () => {
    const one = env.seed();
    const two = env.seed();
    const [a, b] = await Promise.all([claim(one.id, one.token, goodBody), claim(two.id, two.token, goodBody)]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: false, code: "choose_child", children: [{ id: a.ok ? a.childId : "" }] });
    expect(env.children()).toHaveLength(1);
  });

  it("refuses a removed child without saving to its same-name sibling", async () => {
    const removed = env.addChild(PARENT, "Maya");
    const sibling = env.addChild(PARENT, "Maya");
    const { id, token } = env.seed();
    env.deleteChild(PARENT, removed);
    expect(await claim(id, token, { existingChildId: removed, region: BC, goals: GOALS })).toMatchObject({
      ok: false, code: "child_not_found", children: [{ id: sibling }],
    });
    expect((await attempt(id))?.parentId).toBeNull();
    expect(env.children()).toMatchObject([{ id: sibling, learning_goal: null }]);
  });

  it("answers a repeated claim by the same parent the same way, without a second child", async () => {
    const { id, token } = env.seed();
    const first = await claim(id, token, { firstName: "Maya", region: BC, goals: GOALS });
    const again = await claim(id, token, { firstName: "Maya", region: BC, goals: GOALS });
    expect(first.ok && again).toMatchObject({ ok: true, alreadyClaimed: true, childId: first.ok ? first.childId : "" });
    expect(env.children()).toHaveLength(1);
  });

  // Two tabs: Tab A saved to Kai; stale Tab B then submits Leo, or Add a new child, for the same attempt.
  it("tells a stale tab which existing child the report was saved for, changing nothing", async () => {
    const kai = env.addChild(PARENT, " Kai ");
    const leo = env.addChild(PARENT, "Leo");
    const { id, token } = env.seed();
    expect(await claim(id, token, { existingChildId: kai, region: BC, goals: GOALS })).toMatchObject({ ok: true, childId: kai });
    for (const [body, who] of [[{ existingChildId: leo, region: { country: "US", subdivision: "WA" }, goals: GOALS }, {}], [goodBody, { createNewChild: true }]] as const) {
      expect(await claim(id, token, body, who)).toEqual({ ok: false, code: "saved_for_other_child", status: 409, message: "This report was already saved for Kai.", savedChildName: "Kai" });
    }
    const route = await claimAttemptRoute(
      new Request(`https://unica.test/api/assessment-v2/attempts/${id}/claim`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ existingChildId: leo, region: BC, goals: GOALS }) }),
      id, async () => ({ open: true, parentId: PARENT }), async () => ({ parentId: PARENT, emailVerified: true }), () => ({ store: env.store, now: () => T0 }),
    );
    expect(route.status).toBe(409);
    expect(await route.json()).toEqual({ error: "saved_for_other_child", message: "This report was already saved for Kai.", savedChildName: "Kai" });
    expect(await claim(id, token, { existingChildId: kai, region: BC, goals: GOALS })).toMatchObject({ ok: true, alreadyClaimed: true, childId: kai });
    expect(await claim(id, token, goodBody)).toMatchObject({ ok: true, alreadyClaimed: true, childId: kai });
    expect(env.children()).toHaveLength(2);
    expect(env.children().find((c) => c.id === leo)).toMatchObject({ country: null, learning_goal: null });
  });

  // Finish the test, add Kai from the dashboard, Tab A saves to Kai, then stale Tab B submits Add a new child.
  it("tells a stale new-child tab the report went to a child added after the test, by what the save did", async () => {
    const { id, token } = env.seed();
    const kai = env.addChild(PARENT, "Kai");
    expect(await claim(id, token, { existingChildId: kai, region: BC, goals: GOALS })).toMatchObject({ ok: true, childId: kai });
    expect(await claim(id, token, goodBody, { createNewChild: true })).toEqual({
      ok: false, code: "saved_for_other_child", status: 409, message: "This report was already saved for Kai.", savedChildName: "Kai",
    });
    expect(env.children()).toHaveLength(1);
  });

  it("opens the child a retried new-child save created, not a stale-tab notice", async () => {
    env.addChild(PARENT, "Leo");
    const { id, token } = env.seed();
    const first = await claim(id, token, goodBody, { createNewChild: true });
    const again = await claim(id, token, goodBody, { createNewChild: true });
    expect(first.ok && again).toMatchObject({ ok: true, alreadyClaimed: true, childId: first.ok ? first.childId : "" });
    expect(env.children()).toHaveLength(2);
  });

  it("refuses a second parent with the token, saying nothing of the first", async () => {
    const { id, token } = env.seed();
    const first = await claim(id, token, { firstName: "Maya", region: BC, goals: GOALS });
    const second = await claim(id, token, { firstName: "Zed", region: BC, goals: GOALS }, { parentId: OTHER });
    expect(second).toEqual({ ok: false, code: "already_claimed", status: 409, message: expect.any(String) });
    expect(JSON.stringify(second)).not.toContain(PARENT);
    expect(JSON.stringify(second)).not.toContain(first.ok ? first.childId : "?");
    expect(env.children()).toHaveLength(1);
    expect((await attempt(id))?.parentId).toBe(PARENT);
  });

  it("leaves no child behind for a claim that loses a race to another parent", async () => {
    const { id, token } = env.seed();
    const [mine, theirs] = await Promise.all([
      claim(id, token, { firstName: "Maya", region: BC, goals: GOALS }),
      claim(id, token, { firstName: "Zed", region: BC, goals: GOALS }, { parentId: OTHER }),
    ]);
    const won = [mine, theirs].filter((r) => r.ok);
    expect(won).toHaveLength(1);
    expect([mine, theirs].filter((r) => !r.ok)).toEqual([{ ok: false, code: "already_claimed", status: 409, message: expect.any(String) }]);
    const winner = mine.ok ? PARENT : OTHER;
    expect(env.children().map((c) => c.parent_id)).toEqual([winner]);
    expect(await attempt(id)).toMatchObject({ parentId: winner, childId: won[0].ok ? won[0].childId : "?" });
  });

  it("changes no existing child for a claim that loses a race, by another parent or by the same parent again", async () => {
    const ava = env.addChild(PARENT);
    const leo = env.addChild(OTHER, "Leo");
    const { id, token } = env.seed();
    const [first, second, third] = await Promise.all([
      claim(id, token, { existingChildId: ava, region: { country: "US", subdivision: "WA" }, goals: GOALS }),
      claim(id, token, { existingChildId: ava, region: { country: "CA", subdivision: "NS" }, goals: { goal: "confident", feeling: "enjoys", help: "school_only" } }),
      claim(id, token, { existingChildId: leo, region: { country: "US", subdivision: "TX" }, goals: GOALS }, { parentId: OTHER }),
    ]);
    expect(first).toMatchObject({ ok: true, childId: ava, alreadyClaimed: false });
    expect(second).toMatchObject({ ok: true, childId: ava, alreadyClaimed: true });
    expect(third).toMatchObject({ ok: false, code: "already_claimed" });
    const byId = new Map(env.children().map((c) => [c.id, c]));
    expect(byId.get(ava)).toMatchObject({ country: "US", subdivision: "WA", province: "other", learning_goal: "catch_up", math_feeling: "okay", math_help: "parent" });
    expect(byId.get(leo)).toMatchObject({ country: null, subdivision: null, province: "BC", learning_goal: null, math_feeling: null, math_help: null });
  });

  it("never lets claims at once go past the family's child limit", async () => {
    for (let i = 0; i < MAX_CHILDREN - 1; i++) env.addChild(PARENT, `Kid ${i}`);
    const seeds = [env.seed(), env.seed(), env.seed()];
    const done = await Promise.all(seeds.map(({ id, token }, i) => claim(id, token, { firstName: `New ${i}`, region: BC, goals: GOALS }, { createNewChild: true })));
    expect(done.filter((r) => r.ok)).toHaveLength(1);
    expect(done.filter((r) => !r.ok).map((r) => !r.ok && r.code)).toEqual(["too_many_children", "too_many_children"]);
    expect(env.children().filter((c) => c.parent_id === PARENT)).toHaveLength(MAX_CHILDREN);
    for (const [i, { id }] of seeds.entries()) expect((await attempt(id))?.parentId).toBe(done[i].ok ? PARENT : null);
  });

  it("names the unknown nested keys of region and goals", async () => {
    const { id, token } = env.seed();
    const done = await claim(id, token, { ...goodBody, region: { ...BC, firstName: "Maya" }, goals: { ...GOALS, note: "x" } });
    expect(done).toMatchObject({ ok: false, code: "bad_request", message: "Unknown field: region.firstName, goals.note." });
  });

  it("offers the family's children when a new child would pass the limit", async () => {
    for (let i = 0; i < MAX_CHILDREN; i++) env.addChild(PARENT, `Kid ${i}`);
    const { id, token } = env.seed();
    const done = await claim(id, token, goodBody, { createNewChild: true });
    // Saved children start from Account (2026-12-12): the save screen shows this sentence, not the list.
    expect(done).toMatchObject({ ok: false, code: "too_many_children", status: 409, message: `Your account already has ${MAX_CHILDREN} children. Start this child's test from Account.` });
    expect(!done.ok && done.children?.map((c) => c.firstName).sort()).toEqual(Array.from({ length: MAX_CHILDREN }, (_, i) => `Kid ${i}`).sort());
  });

  it("re-reads an open attempt whose window moved instead of expiring it", async () => {
    const { id, token } = env.seed({ status: "in_progress", resumeUntil: new Date(T0 - 1).toISOString() });
    const moved: ClaimV2Store = {
      ...env.store,
      // An answer lands between the read and the expiry and moves the window forward.
      expireAttempt: async (attemptId, now) => {
        const row = await env.store.readAttempt(attemptId);
        if (row) env.extendWindow(attemptId, new Date(T0 + HOUR).toISOString());
        return env.store.expireAttempt(attemptId, now);
      },
    };
    const done = await claimAttemptV2({ attemptId: id, token, parentId: PARENT, emailVerified: true, body: goodBody, store: moved, now: () => T0 });
    expect(done).toMatchObject({ ok: false, code: "not_completed", status: 409 });
    expect(await attempt(id)).toMatchObject({ status: "in_progress", resumeUntil: new Date(T0 + HOUR).toISOString() });
  });

  it.each([
    { name: "a team account", who: { restricted: true }, code: "family_only", status: 403 },
    { name: "a team account without a family", who: { parentId: null, restricted: true }, code: "family_only", status: 403 },
    { name: "signed out", who: { parentId: null }, code: "signed_out", status: 401 },
    { name: "unconfirmed email", who: { emailVerified: false }, code: "unconfirmed", status: 403 },
    { name: "wrong token", token: "wrong-token", code: "not_found", status: 404 },
    { name: "no token", token: null, code: "not_found", status: 404 },
    { name: "unknown attempt", unknown: true, code: "not_found", status: 404 },
    { name: "expired attempt", seed: { status: "expired" as const }, code: "expired", status: 410 },
    { name: "open attempt past its window", seed: { status: "in_progress" as const, resumeUntil: new Date(T0 - 1).toISOString() }, code: "expired", status: 410, expires: true },
    { name: "open attempt", seed: { status: "in_progress" as const }, code: "not_completed", status: 409 },
    { name: "grade 2", seed: { grade: 2 }, code: "bad_request", status: 400 },
    { name: "grade 13", seed: { grade: 13 }, code: "bad_request", status: 400 },
    { name: "unknown region", body: { ...goodBody, region: { country: "CA", subdivision: "TX" } }, code: "bad_request", status: 400 },
    { name: "no region", body: { firstName: "Maya", goals: GOALS }, code: "bad_request", status: 400 },
    { name: "a missing goal", body: { ...goodBody, goals: { feeling: "okay" } }, code: "bad_request", status: 400 },
    { name: "an unknown goal", body: { ...goodBody, goals: { ...GOALS, goal: "keep_up" } }, code: "bad_request", status: 400 },
    { name: "an empty name", body: { ...goodBody, firstName: "   " }, code: "bad_request", status: 400 },
    { name: "a 41-character name", body: { ...goodBody, firstName: "a".repeat(41) }, code: "bad_request", status: 400 },
    { name: "a short name with a NUL character", body: { ...goodBody, firstName: "Ma\0ya" }, code: "bad_request", status: 400 },
    { name: "a name and a child", body: { ...goodBody, existingChildId: PARENT }, code: "bad_request", status: 400 },
    { name: "neither name nor child", body: { region: BC, goals: GOALS }, code: "bad_request", status: 400 },
    { name: "an email in the body", body: { ...goodBody, email: "x@example.com" }, code: "bad_request", status: 400 },
    { name: "an unknown region key", body: { ...goodBody, region: { ...BC, firstName: "Maya" } }, code: "bad_request", status: 400 },
    { name: "an unknown goals key", body: { ...goodBody, goals: { ...GOALS, email: "x@example.com" } }, code: "bad_request", status: 400 },
    { name: "another parent's child", otherChild: true, code: "child_not_found", status: 404 },
    { name: "a full family", full: true, code: "too_many_children", status: 409 },
  ])("refuses $name with $status before any write", async (row) => {
    const { id, token } = env.seed(row.seed);
    if (row.full) for (let i = 0; i < MAX_CHILDREN; i++) env.addChild(PARENT, `Kid ${i}`);
    const body = row.otherChild ? { existingChildId: env.addChild(OTHER), region: BC, goals: GOALS } : row.body ?? goodBody;
    const before = env.children().length;
    const done = await claim(row.unknown ? crypto.randomUUID() : id, row.token === undefined ? token : row.token, body, { ...row.who, createNewChild: row.full });
    expect(done).toMatchObject({ ok: false, code: row.code, status: row.status, message: expect.any(String) });
    expect(env.children()).toHaveLength(before);
    expect(await attempt(id)).toMatchObject({ parentId: null, childId: null, claimedAt: null, status: row.expires ? "expired" : row.seed?.status ?? "completed" });
  });

  it("removes claimed attempts and their answers with the family or the child, and nothing else", async () => {
    const mine = env.seed();
    const sibling = env.seed();
    const theirs = env.seed();
    const unclaimed = env.seed();
    const a = await claim(mine.id, mine.token, goodBody);
    const b = await claim(sibling.id, sibling.token, { ...goodBody, firstName: "Leo" }, { createNewChild: true });
    await claim(theirs.id, theirs.token, goodBody, { parentId: OTHER });
    if (!a.ok || !b.ok) throw new Error("claim failed");
    env.deleteChild(PARENT, a.childId);
    expect(await attempt(mine.id)).toBeNull();
    expect(env.answerCount(mine.id)).toBe(0);
    expect(await attempt(sibling.id)).not.toBeNull();
    env.deleteParent(PARENT);
    expect(await attempt(sibling.id)).toBeNull();
    expect(env.answerCount(sibling.id)).toBe(0);
    expect(env.children().map((c) => c.parent_id)).toEqual([OTHER]);
    expect(await attempt(theirs.id)).toMatchObject({ parentId: OTHER });
    expect(env.answerCount(theirs.id)).toBe(2);
    expect(await attempt(unclaimed.id)).toMatchObject({ parentId: null });
  });

  it("serves the claim route only through the gate, by token header, never with the flags", async () => {
    const { id, token } = env.seed();
    const request = (headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
      new Request(`https://unica.test/api/assessment-v2/attempts/${id}/claim`, { method: "POST", headers, body: JSON.stringify(goodBody) });
    const session = vi.fn(async () => ({ parentId: PARENT, emailVerified: true }));
    const onClaim = vi.fn();
    const deps = () => ({ store: env.store, now: () => T0, onClaim });
    const closed = await claimAttemptRoute(request(), id, async () => ({ open: false, parentId: null }), session, deps);
    expect(closed.status).toBe(404);
    expect(session).not.toHaveBeenCalled();
    expect((await claimAttemptRoute(request({}), id, async () => ({ open: true, parentId: PARENT }), session, deps)).status).toBe(404);
    expect((await claimAttemptRoute(request(), id, async () => ({ open: true, parentId: PARENT }), session, () => null)).status).toBe(503);
    const pause = { ASSESSMENT_V2_ENABLED: "on", SIGNUP_PAUSE_FROM: "2026-12-07T20:00:00Z" };
    const access = () => assessmentV2Access(pause, { signedIn: async () => PARENT, db: null });
    const ok = await claimAttemptRoute(request({ "x-attempt-token": token }), id, access, session, deps);
    expect(ok.status).toBe(200);
    const json = await ok.json() as Rec;
    expect(Object.keys(json).sort()).toEqual(["alreadyClaimed", "attemptId", "childId", "reportOnly", "reportPath"]);
    // A session without an email has nothing to send the saved report to.
    expect(onClaim.mock.calls).toEqual([[{ attemptId: id, childId: json.childId, parentId: PARENT }, false, undefined]]);
    expect(JSON.stringify(json)).not.toMatch(/flags|answerCount/);
    const unverified = await claimAttemptRoute(request(), id, async () => ({ open: true, parentId: PARENT }), async () => ({ parentId: OTHER, emailVerified: false }), deps);
    expect(await unverified.json()).toMatchObject({ error: "unconfirmed" });
    expect(onClaim).toHaveBeenCalledTimes(1);
  });

  it("saves the phone number after the claim, refuses one that is not Canadian or US, and still accepts a claim without one", async () => {
    const { id, token } = env.seed();
    const savePhone = vi.fn(async () => true);
    const submit = (extra: Rec, phoneSaver: typeof savePhone | null = savePhone) => claimAttemptRoute(
      new Request("https://unica.test/claim", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ ...goodBody, ...extra }) }),
      id, async () => ({ open: true, parentId: null }), async () => ({ parentId: PARENT, emailVerified: true }),
      () => ({ store: env.store, now: () => T0, savePhone: phoneSaver ?? undefined }),
    );
    for (const phone of ["", "604 555", "+44 20 7946 0958", 6045550123, "call me", "604-555-0123 ext 5"]) {
      const refused = await submit({ phone });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: "invalid_phone", message: "Enter a valid Canadian or US phone number." });
    }
    expect((await submit({ phone: "(604) 555-0123" }, null)).status).toBe(400);
    expect(savePhone).not.toHaveBeenCalled();
    expect(env.children()).toHaveLength(0);
    const saved = await submit({ phone: "(604) 555-0123" });
    expect(saved.status).toBe(200);
    expect(savePhone).toHaveBeenCalledExactlyOnceWith(PARENT, "+16045550123");
    // The retry after a failed write repeats the write on the idempotent claim and makes no second child.
    savePhone.mockResolvedValueOnce(false);
    const failed = await submit({ phone: "604 555 0123" });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "store_failed", message: "We could not save the report. Try again." });
    expect((await submit({ phone: "604 555 0123" })).status).toBe(200);
    expect(savePhone).toHaveBeenCalledTimes(3);
    expect(env.children()).toHaveLength(1);
    // An older tab that sends no number still saves its report.
    expect((await submit({})).status).toBe(200);
    expect(savePhone).toHaveBeenCalledTimes(3);
  });

  it("queues mail only after a fresh claim using the confirmed session email", async () => {
    const { id, token } = env.seed();
    const email = "parent@example.test";
    const onClaim = vi.fn();
    const submit = (who: Parameters<typeof claimAttemptRoute>[3], expected = { accountId: PARENT, accountEmail: email }) => claimAttemptRoute(
      new Request("https://unica.test/claim", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ ...goodBody, ...expected }) }),
      id, async () => ({ open: true, parentId: null }), who, () => ({ store: env.store, now: () => T0, onClaim }),
    );
    expect((await submit(async () => ({ parentId: PARENT, email, emailVerified: false }))).status).toBe(403);
    expect(await (await submit(async () => ({ parentId: PARENT, email, emailVerified: true, restricted: true }))).json()).toMatchObject({
      error: "family_only", message: "This report can only be saved to a family account.",
    });
    expect((await submit(async () => ({ parentId: OTHER, email, emailVerified: true }))).status).toBe(409);
    const verified = async () => ({ parentId: PARENT, email, emailVerified: true });
    expect((await submit(verified, { accountId: PARENT, accountEmail: "wrong@example.test" })).status).toBe(409);
    expect((await attempt(id))?.parentId).toBeNull();
    expect(onClaim).not.toHaveBeenCalled();
    expect((await submit(verified)).status).toBe(200);
    expect((await submit(verified)).status).toBe(200);
    // Both saves run the claim hook; only the fresh one carries the confirmed email for verified public results delivery.
    const owner = { attemptId: id, parentId: PARENT, childId: expect.any(String) };
    expect(onClaim.mock.calls).toEqual([[owner, false, { email }], [owner, false, undefined]]);
    expect((await attempt(id))?.parentId).toBe(PARENT);
  });

  // UNI-345: the parent's screens after the test send one claim; the route saves exactly what they collected.
  it("saves the parent screens' claim body through the route: a new child with the name, region and goals", async () => {
    const { id, token } = env.seed({ grade: 6 });
    const body = claimBodyOf({ firstName: " Kai ", region: { country: "US", subdivision: "WA" }, goals: { goal: "next_grade", feeling: "enjoys", help: "app" } });
    const res = await claimAttemptRoute(
      new Request(`https://unica.test/api/assessment-v2/attempts/${id}/claim`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }),
      id, async () => ({ open: true, parentId: PARENT }), async () => ({ parentId: PARENT, emailVerified: true }), () => ({ store: env.store, now: () => T0 }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ attemptId: id, alreadyClaimed: false, reportPath: `/account/report/${id}` });
    expect(env.children()).toEqual([expect.objectContaining({
      parent_id: PARENT, first_name: "Kai", grade: 6, country: "US", subdivision: "WA", province: "other", learning_goal: "next_grade", math_feeling: "enjoys", math_help: "app",
    })]);
  });
});

// The database answers the same way (supabase/tests/assessment_v2_report_claim_hosted.sql); the memory store models it.
describe("a save while a child's deletion is pending", () => {
  const goodBody = { firstName: "Maya", region: BC, goals: GOALS };
  const setup = () => {
    const attempts = memoryAssessmentV2Store();
    const store = memoryClaimV2Store(attempts);
    const token = generateAttemptToken();
    const id = crypto.randomUUID();
    attempts.attempts.set(id, attemptRow(id, token, {}));
    const add = (name: string) => {
      const childId = crypto.randomUUID();
      store.children.set(childId, { id: childId, parent_id: PARENT, first_name: name, grade: 4, created_at: CREATED_AT, province: "BC", country: null, subdivision: null, learning_goal: null, math_feeling: null, math_help: null });
      return childId;
    };
    const claim = (body: Rec, createNewChild = false) => claimAttemptV2({ attemptId: id, token, parentId: PARENT, emailVerified: true, createNewChild, body, store, now: () => T0 });
    return { store, add, claim };
  };

  it("never names a saved child who is being removed, for a retry or a stale tab", async () => {
    const { store, add, claim } = setup();
    const kai = add("Kai");
    const leo = add("Leo");
    expect(await claim({ existingChildId: kai, region: BC, goals: GOALS })).toMatchObject({ ok: true, childId: kai });
    store.deleting.add(kai);
    for (const [body, createNew] of [[{ existingChildId: kai, region: BC, goals: GOALS }, false], [{ existingChildId: leo, region: BC, goals: GOALS }, false], [goodBody, true], [goodBody, false]] as const) {
      const done = await claim(body, createNew);
      expect(done).toEqual({ ok: false, code: "saved_child_unavailable", status: 409, message: expect.any(String) });
      expect(JSON.stringify(done)).not.toContain("Kai");
    }
  });

  it("refuses to save to a child being removed and marks it in the choices", async () => {
    const { store, add, claim } = setup();
    const kai = add("Kai");
    add("Leo");
    store.deleting.add(kai);
    expect(await claim({ existingChildId: kai, region: BC, goals: GOALS })).toMatchObject({ ok: false, code: "child_unavailable", status: 409 });
    const chosen = await claim(goodBody);
    expect(!chosen.ok && chosen.children?.map((c) => [c.firstName, c.unavailable])).toEqual(expect.arrayContaining([["Kai", true], ["Leo", false]]));
  });
});

describe("the parent screens' claim body (UNI-345)", () => {
  const regions = Object.entries(REGION_SUBDIVISIONS).flatMap(([country, subs]) => Object.keys(subs).map((subdivision) => ({ country, subdivision })));
  const ids = (list: readonly { id: string }[]) => fc.constantFrom(...list.map((o) => o.id));
  const name = fc.string({ minLength: 1, maxLength: CLAIM_FIRST_NAME_MAX }).filter((n) => n.trim().length > 0 && !n.includes("\0"));

  it("is accepted for every region, every answer and any first name, and carries no email or existing child", () => {
    fc.assert(fc.property(fc.constantFrom(...regions), ids(SIGNUP_GOALS), ids(MATH_FEELINGS), ids(MATH_HELPS), name, (region, goal, feeling, help, firstName) => {
      const body = claimBodyOf({ firstName: ` ${firstName} `, region: region as never, goals: { goal, feeling, help } as never });
      expect(Object.keys(body).sort()).toEqual(["firstName", "goals", "region"]);
      expect(parseClaimBody(body)).toEqual({ child: { firstName: firstName.trim() }, region, goals: { goal, feeling, help } });
    }));
  });
});

describe("assessment v2 attempts in family and child deletion", () => {
  it("cascade from the parent and the child and carry both write fences in the migration", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261204171000_assessment_v2_attempts.sql"), "utf8").replace(/\s+/g, " ");
    expect(sql).toContain("parent_id uuid references public.parents (id) on delete cascade");
    expect(sql).toContain("foreign key (child_id, parent_id) references public.children (id, parent_id) on delete cascade");
    expect(sql).toContain("attempt_id uuid not null references public.assessment_v2_attempts (id) on delete cascade");
    expect(sql).toContain("create trigger fence_family_write before insert or update on public.assessment_v2_attempts");
    expect(sql).toContain("create trigger fence_child_delete_write before insert or update on public.assessment_v2_attempts");
  });
});

// Option A (2026-12-12): removing the save screen's chooser leaves the email-link save alone. Its newest definition still
// reuses exactly one saved child of the same first name (Savar's decision 3); none or several add a new child.
describe("the email-link save's same-name rule", () => {
  it("is unchanged: no later migration redefines assessment_v2_claim_by_link, and the reuse rule is still there", () => {
    const dir = join(process.cwd(), "supabase/migrations");
    const defining = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort()
      .filter((file) => /create or replace function public\.assessment_v2_claim_by_link\b/i.test(readFileSync(join(dir, file), "utf8")));
    expect(defining.at(-1)).toBe("20261206211500_assessment_v2_report_claim_locks.sql");
    const sql = readFileSync(join(dir, defining.at(-1)!), "utf8").replace(/\s+/g, " ");
    expect(sql).toContain("where parent_id = p_user_id and lower(btrim(first_name)) = lower(btrim(v_pending.first_name));");
    expect(sql).toContain("if coalesce(array_length(v_matches, 1), 0) = 1 then v_child := v_matches[1]; end if;");
  });
});
