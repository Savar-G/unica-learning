import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, expectTypeOf, it, vi } from "vitest";
import { createAdaptiveSession, createSession, finish, nextQuestion, restoreSession, startAttempt, storedTest, type Session, type StoredTest } from "@/lib/assessment";
import type { Database } from "@/lib/database";
import { answerQuestion, doneChecking, finishTest, nextStep, startStates } from "@/lib/test-attempt";
import { memoryAttemptStore } from "@/lib/test-attempt-memory";
import { attemptStore } from "@/lib/test-attempt-server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({}));
afterEach(() => vi.restoreAllMocks());

const now = Date.UTC(2026, 10, 5);
const profile = { grade: 5, province: "BC" } as const;

function fixture(test: StoredTest = storedTest(createAdaptiveSession(profile, 200))) {
  const memory = memoryAttemptStore({ tests: [{
    ...startAttempt("a", now), parentId: "parent", childId: "child", seed: test.seed, test, answers: [], route: test.adaptive ? "stay" : null,
  }] });
  const row = memory.tests[0];
  const reads: URLSearchParams[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic", { auth: { persistSession: false }, global: { fetch: async (input) => {
    const { pathname, searchParams: query } = new URL(String(input));
    reads.push(query);
    if (pathname.endsWith("/answers")) return Response.json(row.answers.map(a => ({ question_id: a.questionId, response: a.response, time_ms: a.timeMs })));
    if (!pathname.endsWith("/assessments")) throw new Error("Unexpected read");
    if (query.get("parent_id") !== "eq.parent" || (query.has("id") && query.get("id") !== "eq.a")) return Response.json([]);
    if (query.get("or") === "(test->adaptive.is.null,test->adaptive->>version.not.is.null)" && row.test.adaptive && row.test.adaptive.version == null) return Response.json([]);
    const data = {
      id: row.id, child_id: row.childId, status: row.status, started_at: new Date(row.startedAt), resume_until: new Date(row.resumeUntil),
      last_answer_at: null, completed_at: null, route: row.route, stage3_route: null, break_started_at: null, break_ended_at: null, help: null,
      seed: row.seed, test: row.test,
    };
    const fields = query.get("select")!.split(",").map(field => {
      const [name, path = name] = field.split(":");
      const value = path.split("->").reduce<unknown>((item, key) => item && typeof item === "object" ? Reflect.get(item, key) : null, data);
      return [name, value ?? null];
    });
    return Response.json([Object.fromEntries(fields)]);
  } } });
  const { loadQuestions, load, attempts } = attemptStore(db);
  return { row, reads, store: { ...memory.store, loadQuestions, load, attempts } };
}

it("cannot pass a question read to scoring or persist it as a full test", async () => {
  const { store } = fixture();
  const loaded = await store.loadQuestions("parent", "a");
  if (!loaded) throw new Error("Missing attempt");
  expect(loaded.test.adaptive).not.toHaveProperty("pool");
  expectTypeOf(loaded.test).not.toExtend<StoredTest>();
  expectTypeOf(restoreSession(loaded.test, loaded.answers)).not.toExtend<Session>();
});

it("loads only assigned questions for progress and answers, keeping the pool for every lock and final placement", async () => {
  const { row, reads, store } = fixture();
  const pool = row.test.adaptive!.pool;
  expect((await startStates(store, "parent", now))?.get("child")).toMatchObject({ kind: "resume", afterBreak: true });
  expect(reads[1].get("select")).toContain("blocks:test->adaptive->blocks");
  for (let i = 0; i < 80 && !row.test.adaptive!.complete; i++) {
    reads.length = 0;
    const q = nextQuestion(restoreSession(row.test, row.answers));
    if (q) {
      const result = await answerQuestion(store, "parent", "a", {
        questionId: q.id, response: q.answer, timeMs: 9000, work: { text: "working", png: null },
      }, now + i);
      expect(result).toMatchObject({ ok: true, step: { answered: expect.arrayContaining([expect.objectContaining({ work: { text: "working" } })]) } });
      expect(row.answers.at(-1)).toMatchObject({ correct: true, questionId: q.id, position: row.answers.length - 1 });
      expect(reads).toHaveLength(2);
      expect(reads[0].get("select")).not.toMatch(/(?:^|,)test(?:,|$)|pool|->adaptive(?:,|$)/);
    } else {
      expect(await doneChecking(store, "parent", "a", `block-${row.test.adaptive!.locked + 1}`, now + i)).toMatchObject({ ok: true });
      expect(reads[0].get("select")?.split(",")).toContain("test");
      expect(row.test.adaptive!.pool).toEqual(pool);
    }
    expect(Object.fromEntries(reads[0])).toMatchObject({ id: "eq.a", parent_id: "eq.parent" });
    expect(Object.fromEntries(reads[1])).toMatchObject({ assessment_id: "eq.a", order: "position.asc" });
  }
  reads.length = 0;
  expect(await finishTest(store, "parent", "a", "no", now + 100)).toMatchObject({ ok: true, finished: "now" });
  expect(reads[0].get("select")?.split(",")).toContain("test");
  expect(row.placement).toEqual(finish(restoreSession(row.test, row.answers), null, "no"));
});

it("checks ownership before reading answers and refuses submissions out of stored order", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { row, reads, store } = fixture();
  expect(await nextStep(store, "other", "a", now)).toEqual({ ok: false, error: "not_found" });
  expect(reads.map(r => r.get("parent_id"))).toEqual(["eq.other", "eq.other"]);
  row.answers.push({ questionId: row.test.adaptive!.blocks[0].questions[1].id, response: "1", timeMs: 500 });
  expect(await nextStep(store, "parent", "a", now)).toEqual({ ok: false, error: "store_failed", unreadable: true });
});

it("reads legacy stages once and never mistakes a damaged adaptive test for a legacy one", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const legacy = storedTest(createSession(profile, 1));
  const { store, row, reads } = fixture(legacy);
  expect(await nextStep(store, "parent", "a", now)).toMatchObject({ ok: true, step: { question: { id: legacy.stage1[0].id } } });
  expect(reads).toHaveLength(2);
  reads.length = 0;
  row.test = storedTest(createAdaptiveSession(profile, 1));
  Reflect.deleteProperty(row.test.adaptive!, "blocks");
  expect(await nextStep(store, "parent", "a", now)).toEqual({ ok: false, error: "store_failed", unreadable: true });
  expect(reads[1].get("select")?.split(",")).toContain("test");
  expect(Object.fromEntries(reads[1])).toMatchObject({ id: "eq.a", parent_id: "eq.parent" });
  Reflect.deleteProperty(row.test.adaptive!, "version");
  expect(await nextStep(store, "parent", "a", now)).toEqual({ ok: false, error: "store_failed", unreadable: true });
});
