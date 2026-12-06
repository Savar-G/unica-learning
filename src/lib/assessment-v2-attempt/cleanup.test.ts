import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { fakeAttemptsDb } = await import("./attempt.fixtures");
const { deleteExpiredUnclaimedV2Attempts, memoryUnclaimedCleanupStore, supabaseUnclaimedCleanupStore, unclaimedCleanupRoute, unclaimedCutoff } = await import("./cleanup");
const { memoryAssessmentV2Store } = await import("./memory-store");
type UnclaimedCleanupStore = import("./cleanup").UnclaimedCleanupStore;

const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-11T17:00:00.000Z");
const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "33333333-3333-4333-8333-333333333333";

interface Env {
  store: UnclaimedCleanupStore;
  /** Adds an attempt started `ageMs` before T0 with two answers; claimed when `parentId` is given. */
  add(ageMs: number, parentId?: string): string;
  has(id: string): boolean;
  answerCount(id: string): number;
}

const CASES: { name: string; make(): Env }[] = [
  {
    name: "memoryUnclaimedCleanupStore",
    make() {
      const attempts = memoryAssessmentV2Store();
      return {
        store: memoryUnclaimedCleanupStore(attempts),
        add(ageMs, parentId) {
          const id = crypto.randomUUID();
          attempts.attempts.set(id, {
            id, accessTokenHash: "0".repeat(64), grade: 4, seed: 1, rulesVersion: "r1", rules: {} as never, ladderVersions: [], startedAt: new Date(T0 - ageMs).toISOString(),
            resumeUntil: new Date(T0).toISOString(), status: "completed", lastAnswerAt: null, completedAt: null, result: null, flags: null, facts: null,
            parentId: parentId ?? null, childId: parentId ? CHILD : null, claimedAt: null, reportOnly: false,
          });
          attempts.answers.set(id, [0, 1].map((position) => ({ position, levelId: "2", topicId: "2-1", questionId: `q${position}`, boxes: ["1"], right: true, timeMs: 1, awayCount: 0, awayMs: 0, answeredAt: "" })));
          return id;
        },
        has: (id) => attempts.attempts.has(id),
        answerCount: (id) => attempts.answers.get(id)?.length ?? 0,
      };
    },
  },
  {
    name: "supabaseUnclaimedCleanupStore (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      return {
        store: supabaseUnclaimedCleanupStore(fake.db),
        add(ageMs, parentId) {
          const id = crypto.randomUUID();
          fake.attempts.push({ id, started_at: new Date(T0 - ageMs).toISOString(), parent_id: parentId ?? null, child_id: parentId ? CHILD : null });
          for (const position of [0, 1]) fake.answers.push({ id: crypto.randomUUID(), attempt_id: id, position });
          return id;
        },
        has: (id) => fake.attempts.some((a) => a.id === id),
        answerCount: (id) => fake.answers.filter((a) => a.attempt_id === id).length,
      };
    },
  },
];

describe.each(CASES)("unclaimed attempt cleanup over $name", ({ make }) => {
  let env: Env;
  beforeEach(() => {
    env = make();
  });
  const run = (extra: { dry?: boolean; batchSize?: number; now?: () => number; deadlineMs?: number } = {}) =>
    deleteExpiredUnclaimedV2Attempts({ store: env.store, now: () => T0, deadlineMs: T0 + 1000, ...extra });

  it("deletes unclaimed attempts 7 days old or more with their answers, and keeps younger and claimed ones", async () => {
    const old = env.add(7 * DAY);
    const older = env.add(30 * DAY);
    const young = env.add(7 * DAY - MINUTE);
    const claimed = env.add(60 * DAY, PARENT);
    expect(await run()).toEqual({ ok: true, dry: false, cutoff: new Date(T0 - 7 * DAY).toISOString(), deleted: 2, batches: 1, done: true });
    for (const id of [old, older]) {
      expect(env.has(id)).toBe(false);
      expect(env.answerCount(id)).toBe(0);
    }
    for (const id of [young, claimed]) {
      expect(env.has(id)).toBe(true);
      expect(env.answerCount(id)).toBe(2);
    }
  });

  it("counts without deleting in dry mode", async () => {
    const ids = [env.add(8 * DAY), env.add(9 * DAY), env.add(DAY), env.add(20 * DAY, PARENT)];
    expect(await run({ dry: true })).toMatchObject({ ok: true, dry: true, due: 2, deleted: 0 });
    for (const id of ids) expect(env.has(id)).toBe(true);
  });

  it("deletes in batches until a short batch, and stops at the deadline", async () => {
    for (let i = 0; i < 7; i++) env.add(8 * DAY + i * MINUTE);
    const keep = env.add(8 * DAY, PARENT);
    expect(await run({ batchSize: 3 })).toMatchObject({ deleted: 7, batches: 3, done: true });
    expect(env.has(keep)).toBe(true);
  });

  it("starts no batch once the deadline has passed, the first one too", async () => {
    const ids = Array.from({ length: 7 }, (_, i) => env.add(8 * DAY + i * MINUTE));
    expect(await run({ batchSize: 3, deadlineMs: T0 })).toMatchObject({ deleted: 0, batches: 0, done: false });
    for (const id of ids) expect(env.has(id)).toBe(true);
  });

  it("stops before batch 2 when the deadline passes during batch 1", async () => {
    for (let i = 0; i < 7; i++) env.add(8 * DAY + i * MINUTE);
    let clock = T0;
    const store = env.store;
    env.store = { ...store, deleteExpiredUnclaimed: async (cutoff, limit) => { clock = T0 + 1000; return store.deleteExpiredUnclaimed(cutoff, limit); } };
    expect(await run({ batchSize: 3, now: () => clock, deadlineMs: T0 + 1000 })).toMatchObject({ deleted: 3, batches: 1, done: false });
  });
});

describe("unclaimed cleanup route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const call = (headers: Record<string, string>, { env = { CRON_SECRET: "s3cret" } as Record<string, string | undefined>, store = memoryUnclaimedCleanupStore(memoryAssessmentV2Store()) as UnclaimedCleanupStore | null, query = "" } = {}) =>
    unclaimedCleanupRoute(new Request(`https://unica.test/api/assessment-v2/cleanup${query}`, { headers }), { env, store: () => store, now: () => T0 });

  it("needs CRON_SECRET and the store, and refuses a wrong secret before touching anything", async () => {
    const remove = vi.fn(async () => 0);
    const store = { countExpiredUnclaimed: vi.fn(async () => 0), deleteExpiredUnclaimed: remove };
    expect((await call({ authorization: "Bearer s3cret" }, { env: {}, store })).status).toBe(503);
    expect((await call({}, { store })).status).toBe(401);
    expect((await call({ authorization: "Bearer wrong!" }, { store })).status).toBe(401);
    expect(remove).not.toHaveBeenCalled();
    expect((await call({ authorization: "Bearer s3cret" }, { store: null })).status).toBe(503);
  });

  it("deletes with the secret, counts with ?dry=1, and answers 503 when the store fails", async () => {
    const attempts = memoryAssessmentV2Store();
    const store = memoryUnclaimedCleanupStore(attempts);
    const dry = await call({ authorization: "Bearer s3cret" }, { store, query: "?dry=1" });
    expect(await dry.json()).toMatchObject({ ok: true, dry: true, due: 0, cutoff: unclaimedCutoff(T0) });
    const real = await call({ authorization: "Bearer s3cret" }, { store });
    expect(await real.json()).toMatchObject({ ok: true, dry: false, deleted: 0, done: true });
    const broken = { countExpiredUnclaimed: async () => 0, deleteExpiredUnclaimed: async () => { throw new Error("down"); } };
    expect((await call({ authorization: "Bearer s3cret" }, { store: broken })).status).toBe(503);
  });
});

describe("unclaimed cleanup migration", () => {
  it("deletes only unclaimed rows in bounded batches and runs for the service role only", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261204172500_assessment_v2_unclaimed_cleanup.sql"), "utf8").replace(/\s+/g, " ");
    expect(sql).toContain("where u.parent_id is null and u.started_at <= p_cutoff");
    expect(sql).toContain("limit least(greatest(coalesce(p_limit, 500), 1), 1000)");
    expect(sql).toContain("and a.parent_id is null;");
    for (const fn of ["delete_expired_unclaimed_v2_attempts(timestamptz, integer)", "count_expired_unclaimed_v2_attempts(timestamptz)"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
    expect(sql.match(/security definer set search_path = ''/g)).toHaveLength(2);
  });
});
