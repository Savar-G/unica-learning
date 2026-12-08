import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdaptiveSession, createSession, lockAdaptiveBlock, nextQuestion, storedTest, submitAnswer, REPORTED_STRAND, startState, type Route, type Session, type StoredTest } from "@/lib/assessment";
import { reminderMessage, reminderStore } from "@/lib/reminder-store";
import { dueReminders, runReminders } from "@/lib/reminders";

vi.mock("server-only", () => ({}));

// The reminder rules and the reminder email use the stored test's own length (stage 1 plus the stored route), not the
// grade band's length (#214, a regression of #188: the up route has more questions than the band). These tests read a
// stored test through the reminder store, with an in-memory stand-in for the database.
const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 9, 16, 18, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const ORIGIN = "https://unicalearning.com";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** The part of the Supabase query builder the reminder store uses, over rows in memory. Selecting returns only the named columns. */
function fakeAdmin(tables: Tables): SupabaseClient {
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    let columns: string[] = [];
    let count = false;
    const query = {
      select(cols: string, opts?: { count?: string; head?: boolean }) {
        columns = cols.split(",").map((c) => c.trim());
        count = opts?.head === true;
        return query;
      },
      in(column: string, values: unknown[]) { rows = rows.filter((r) => values.includes(r[column])); return query; },
      eq(column: string, value: unknown) { rows = rows.filter((r) => r[column] === value); return query; },
      gte(column: string, value: string) { rows = rows.filter((r) => String(r[column]) >= value); return query; },
      lte(column: string, value: string) { rows = rows.filter((r) => String(r[column]) <= value); return query; },
      order() { return query; },
      limit(n: number) { rows = rows.slice(0, n); return query; },
      gt(column: string, value: string) { rows = rows.filter((r) => String(r[column]) > value); return query; },
      range(a: number, b: number) { rows = rows.slice(a, b + 1); return query; },
      returns() { return query; },
      maybeSingle() {
        const pick = (r: Row) => Object.fromEntries(columns.map((c) => [c, r[c]]));
        return Promise.resolve({ data: rows[0] ? pick(rows[0]) : null, error: null });
      },
      then(resolve: (v: unknown) => unknown) {
        if (count) return resolve({ count: rows.length, data: null, error: null });
        const pick = (r: Row) => Object.fromEntries(columns.map((c) => [c, r[c]]));
        return resolve({ data: rows.map(pick), error: null });
      },
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const PROFILE = { grade: 4, province: "BC" } as const;
const lastAnswer = T0;

/** Maya's test, in progress, with `answered` answers stored and the route chosen (or not). */
function mayaTables(route: Route | null, answered: number): Tables {
  return {
    children: [{ id: "c1", parent_id: "p1", first_name: "Maya", grade: 4, created_at: iso(T0 - 3 * 24 * HOUR) }],
    parents: [{ id: "p1", name: "Priya Shah", email: "priya@family.ca", postal: "V3S 1A1" }],
    assessments: [{
      id: "a1", child_id: "c1", grade: 4, status: "in_progress", route,
      started_at: iso(lastAnswer - 30 * MIN), last_answer_at: iso(lastAnswer), resume_until: iso(lastAnswer + 24 * HOUR), completed_at: null,
      test: storedTest(createSession(PROFILE, 7)),
    }],
    answers: Array.from({ length: answered }, (_, i) => ({ id: `n${i}`, assessment_id: "a1" })),
    email_log: [],
  };
}

async function remindersFor(tables: Tables) {
  const now = lastAnswer + 2 * HOUR;
  const state = await reminderStore(fakeAdmin(tables)).load(now);
  return { state, due: dueReminders(state, now) };
}

describe("a stopped test, as the reminder job reads it", () => {
  it("on the up route with 36 of 42 answers is not complete: it gets the continue reminder", async () => {
    const { stage1, stage2 } = storedTest(createSession(PROFILE, 7));
    expect(stage1.length + stage2.up.length).toBe(42); // the band says 36; this test's own length is 42
    const { state, due } = await remindersFor(mayaTables("up", 36));
    expect(due).toMatchObject([{ kind: "continue", childId: "c1", assessmentId: "a1" }]);
    const email = reminderMessage(due[0], "tok", state, ORIGIN);
    expect(email?.text).toContain("answered 36 questions");
  });

  it("on the up route with every one of its 42 answers in waits to be scored: no continue reminder", async () => {
    const { due } = await remindersFor(mayaTables("up", 42));
    expect(due).toEqual([]);
  });

  it("falls back to the band length (36 for grade 4) while the route is not chosen", async () => {
    const { state, due } = await remindersFor(mayaTables(null, 10));
    expect(due).toMatchObject([{ kind: "continue" }]);
    expect(reminderMessage(due[0], "tok", state, ORIGIN)?.text).toContain("answered 10 questions");
  });

  it("uses the existing older-grade band for an upper-grade reminder", async () => {
    for (const answered of [41, 42]) {
      const tables = mayaTables(null, answered);
      tables.children[0].grade = 12;
      tables.assessments[0].grade = 12;
      const { due } = await remindersFor(tables);
      if (answered === 41) expect(due).toMatchObject([{ kind: "continue" }]);
      else expect(due).toEqual([]);
    }
  });
});

it("R425M-3: a younger child's reminder uses the older inactive sibling's province", async () => {
  const tables = mayaTables("up", 10);
  tables.parents[0].postal = null;
  tables.children[0].province = "BC";
  tables.children.push({ id: "z-old", parent_id: "p1", first_name: "Older", grade: 5, province: "ON", created_at: "2020-01-01T00:00:00Z" });
  const { state, due } = await remindersFor(tables);
  expect(reminderMessage(due[0], "tok", state, ORIGIN)?.text).toContain("2:00 p.m. on Saturday, October 17");
});

/** Maya's block (adaptive) test, as stored after `blocks` blocks locked, with every drawn question answered; complete when no block follows. */
function adaptiveTest(blocks: number | "all", rushed = false): { test: StoredTest; answered: number } {
  const created = createAdaptiveSession(PROFILE, rushed ? 1 : 7);
  // The terminal-without-a-report case exercises the v1 rules. A rushed v2 test produces a retake report.
  let s: Session = rushed ? { ...created, adaptive: { ...created.adaptive!, version: 1 } } : created;
  for (let locked = 0; blocks === "all" ? !s.adaptive!.complete : locked <= blocks; ) {
    const q = nextQuestion(s);
    if (q) s = submitAnswer(s, { questionId: q.id, response: rushed && REPORTED_STRAND[q.strand] === "shapes" ? q.wrong[0].value : q.answer, timeMs: rushed ? 100 : 20_000 });
    else if (blocks === "all" || locked < blocks) { s = lockAdaptiveBlock(s); locked++; }
    else break;
  }
  return { test: storedTest(s), answered: s.answers.length };
}

function adaptiveTables(blocks: number | "all"): Tables {
  const { test, answered } = adaptiveTest(blocks);
  const tables = mayaTables("stay", answered);
  tables.assessments[0].test = test;
  return tables;
}

describe("a block (adaptive) test stopped on a block boundary", () => {
  it("with every question of its drawn blocks answered, gets the continue reminder: the next block is not drawn yet", async () => {
    for (const blocks of [0, 1]) {
      const tables = adaptiveTables(blocks);
      expect(tables.answers).toHaveLength(6 * (blocks + 1));
      const { state, due } = await remindersFor(tables);
      expect(due).toMatchObject([{ kind: "continue", childId: "c1", assessmentId: "a1" }]);
      expect(reminderMessage(due[0], "tok", state, ORIGIN)?.text).toContain(`Maya answered ${6 * (blocks + 1)} questions on the free math placement test, and those answers are saved.`);
    }
  });

  it("gets the come back reminder once its 24 hours ended", async () => {
    const now = lastAnswer + 25 * HOUR;
    const state = await reminderStore(fakeAdmin(adaptiveTables(1))).load(now);
    expect(dueReminders(state, now)).toMatchObject([{ kind: "come_back", childId: "c1", assessmentId: "a1" }]);
  });

  it("gets no reminder when its stored state says it is complete: it waits to be scored", async () => {
    const tables = adaptiveTables("all");
    expect((tables.assessments[0].test as StoredTest).adaptive!.complete).toBe(true);
    expect((await remindersFor(tables)).due).toEqual([]);
    const now = lastAnswer + 25 * HOUR;
    expect(dueReminders(await reminderStore(fakeAdmin(tables)).load(now), now)).toEqual([]);
  });
});


it("offers restart for an unscorable terminal test and waits until the usual reminder time (#769)", async () => {
  const { test, answered } = adaptiveTest("all", true);
  expect(test.adaptive).toMatchObject({ complete: true, sufficientEvidence: false });
  const tables = mayaTables("stay", answered);
  tables.assessments[0].test = test;
  const { state, due } = await remindersFor(tables);
  expect(startState(state.tests, lastAnswer + 2 * HOUR)).toEqual({ kind: "expired", attemptId: "a1" });
  expect(due).toEqual([]);
  // A read may already have stored the early closure: it still must not email before the scheduled time.
  tables.assessments[0].status = "expired";
  expect((await remindersFor(tables)).due).toEqual([]);
  const now = lastAnswer + 25 * HOUR;
  expect(dueReminders(await reminderStore(fakeAdmin(tables)).load(now), now)).toMatchObject([{ kind: "come_back", assessmentId: "a1" }]);
});

afterEach(() => vi.unstubAllEnvs());

it.each([[24, "start"], [72, "start_followup"]])("skips the paused cohort before the %ih reminder claim", async (hours, kind) => {
  const now = T0 + hours * HOUR;
  const tables = {
    parents: [
      { id: "new", name: "Test Parent", email: "parent@fixture.unica-learning.com", created_at: iso(T0) },
      { id: "before", name: "Fixture Parent", email: "previous@fixture.unica-learning.com", created_at: iso(T0 - HOUR) },
    ],
    children: ["new", "before"].map((parent_id) => ({
      id: `child-${parent_id}`, parent_id, first_name: "Sam", grade: 4, province: "BC", created_at: iso(T0),
    })),
  };
  // The delivery fake is the only transport. Use addresses that pass canGetEmail so the schedule is exercised.
  const store = reminderStore(fakeAdmin(tables));
  vi.stubEnv("SIGNUP_PAUSE_FROM", "");
  expect(dueReminders(await store.load(now), now)).toMatchObject([
    { kind, parentId: "new" }, { kind, parentId: "before" },
  ]);

  vi.stubEnv("SIGNUP_PAUSE_FROM", iso(T0));
  const claim = vi.fn(async () => "synthetic-claim");
  const sent = vi.fn(async () => {});
  const transport = vi.fn(async () => ({ status: "sent" as const, emailId: "synthetic-email" }));
  const result = await runReminders({ ...store, ledger: { claim, sent, refused: vi.fn(), unknown: vi.fn() } }, now, {
    newToken: () => ({ token: "synthetic", hash: "synthetic" }),
    message: (due, token, state) => reminderMessage(due, token, state, ORIGIN),
    transport: { send: transport },
  });
  expect(result).toMatchObject({ due: 1, sent: 1 });
  expect(claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind, parentId: "before" }), { unsubscribe_hash: "synthetic" });
  expect(transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: "previous@fixture.unica-learning.com" }));
  expect(sent).toHaveBeenCalledExactlyOnceWith("synthetic-claim", "synthetic-email");
});
