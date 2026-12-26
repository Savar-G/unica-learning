import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdaptiveSession, createSession, lockAdaptiveBlock, nextQuestion, storedTest, submitAnswer, REPORTED_STRAND, startState, type Route, type Session, type StoredTest } from "@/lib/assessment";
import { reminderMessage, reminderStore } from "@/lib/reminder-store";
import { dueReminders, runReminders } from "@/lib/reminders";

vi.mock("server-only", () => ({}));

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 9, 16, 18, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const ORIGIN = "https://unicalearning.com";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type ReadOptions = {
  cap?: number;
  onRead?: (table: string, columns: string[], data: Row[]) => void;
};

function fakeAdmin(tables: Tables, options: ReadOptions = {}): SupabaseClient {
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    let columns: string[] = [];
    let head = false, exact = false, offset = 0, limit = Infinity;
    const result = () => {
      const data = rows.slice(offset, offset + Math.min(limit, options.cap ?? Infinity)).map((r) => Object.fromEntries(columns.map((c) => {
        if (c === "answers(count)") return ["answers", [{ count: tables.answers.filter((a) => a.assessment_id === r.id).length }]];
        if (c === "complete:test->adaptive->complete") return ["complete", (r.test as StoredTest | null)?.adaptive?.complete ?? null];
        return [c, r[c]];
      })));
      options.onRead?.(table, columns, data);
      return { data, count: exact ? rows.length : null, error: null };
    };
    const query = {
      select(cols: string, opts?: { count?: string; head?: boolean }) {
        columns = cols.split(",").map((c) => c.trim());
        head = opts?.head === true;
        exact = opts?.count === "exact";
        return query;
      },
      in(column: string, values: unknown[]) { rows = rows.filter((r) => values.includes(r[column])); return query; },
      eq(column: string, value: unknown) { rows = rows.filter((r) => r[column] === value); return query; },
      gte(column: string, value: string) { rows = rows.filter((r) => String(r[column]) >= value); return query; },
      lte(column: string, value: string) { rows = rows.filter((r) => String(r[column]) <= value); return query; },
      order(column: string) { rows = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column]))); return query; },
      range(a: number, b: number) { offset = a; limit = b - a + 1; return query; },
      maybeSingle() {
        return Promise.resolve({ data: result().data[0] ?? null, error: null });
      },
      then(resolve: (v: unknown) => unknown) {
        const response = result();
        return resolve(head ? { ...response, data: null } : response);
      },
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const PROFILE = { grade: 4, province: "BC" } as const;
const lastAnswer = T0;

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

async function remindersFor(tables: Tables, options?: ReadOptions) {
  const now = lastAnswer + 2 * HOUR;
  const state = await reminderStore(fakeAdmin(tables, options)).load(now);
  return { state, due: dueReminders(state, now) };
}

describe("a stopped test, as the reminder job reads it", () => {
  it("on the up route with 36 of 42 answers is not complete: it gets the continue reminder", async () => {
    const { stage1, stage2 } = storedTest(createSession(PROFILE, 7));
    expect(stage1.length + stage2.up.length).toBe(42);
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

function adaptiveTest(blocks: number | "all", rushed = false): { test: StoredTest; answered: number } {
  const created = createAdaptiveSession(PROFILE, rushed ? 1 : 7);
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

function families(n: number): Tables {
  const source = adaptiveTables(0);
  const tables: Tables = { parents: [], children: [], assessments: [], answers: [], email_log: [] };
  for (let i = 0; i < n; i++) {
    tables.parents.push({ ...source.parents[0], id: `p${i}` });
    tables.children.push({ ...source.children[0], id: `c${i}`, parent_id: `p${i}` });
    tables.assessments.push({ ...source.assessments[0], id: `a${i}`, child_id: `c${i}` });
    tables.answers.push(...source.answers.slice(0, i % 7).map((a) => ({ ...a, assessment_id: `a${i}` })));
  }
  return tables;
}

describe("the reminder job's batched assessment reads", () => {
  it("matches counts by assessment across chunks without opening unfinished tests or counting historical attempts", async () => {
    const tables = families(103);
    tables.assessments.push({ ...tables.assessments[0], id: "old", status: "expired" });
    const batches: unknown[][] = [];
    const { state, due } = await remindersFor(tables, { onRead(table, columns, data) {
      expect(table).not.toBe("answers");
      expect(columns).not.toContain("test");
      if (columns.includes("answers(count)")) batches.push(data.reverse().map((row) => row.id));
    } });
    expect(batches.map((ids) => ids.length)).toEqual([100, 3]);
    expect(batches.flat()).not.toContain("old");
    expect(due).toHaveLength(103);
    for (const d of due) {
      const i = Number(d.childId.slice(1));
      expect(d).toMatchObject({ parentId: `p${i}`, assessmentId: `a${i}` });
      expect(state.tests.find((t) => t.id === d.assessmentId)?.answered).toBe(i % 7);
    }
  });

  it("keeps recipients, retries and copy when the server caps every read, including the log", async () => {
    const tables = families(6);
    tables.email_log = ["sent", "sent", "failed", "sent"].map((status, i) => ({
      id: `log${i}`, kind: i === 3 ? "unsubscribe" : "continue", parent_id: `p${i}`, child_id: `c${i}`,
      assessment_id: `a${i}`, status, attempts: 1, created_at: iso(T0),
    }));
    const expected = await remindersFor(tables);
    const { state, due } = await remindersFor(tables, { cap: 2 });
    expect(due).toEqual(expected.due);
    expect(due.map((d) => d.childId)).toEqual(["c2", "c4", "c5"]);
    expect(due[0].retry).toEqual({ logId: "log2", attempts: 1 });
    for (const d of due) expect(reminderMessage(d, "tok", state, ORIGIN)).toEqual(reminderMessage(d, "tok", expected.state, ORIGIN));
  });

  it("uses the later status and answer time when a child finishes or resumes during the load", async () => {
    const tables = families(2);
    const { state, due } = await remindersFor(tables, { onRead(table, columns) {
      if (table === "assessments" && columns.includes("started_at")) {
        Object.assign(tables.assessments[0], { status: "completed", completed_at: iso(T0 + HOUR) });
        tables.assessments[1].last_answer_at = iso(T0 + 90 * MIN);
      }
    } });
    expect(state.tests[0]).toMatchObject({ status: "completed", answered: 0 });
    expect(due).toEqual([]);
  });

  it("uses the original count and completion reads for invalid counts and only trusts boolean false", async () => {
    const tables = mayaTables("up", 42);
    const reads: string[] = [];
    for (const answers of [[], [{ count: -1 }], [{ count: "42" }], [{ count: 42 }]]) {
      const { due } = await remindersFor(tables, { onRead(table, columns, data) {
        if (columns.includes("answers(count)")) Object.assign(data[0], { answers, complete: "false" });
        if (table === "answers" || columns.includes("test")) reads.push(table);
      } });
      expect(due).toEqual([]);
    }
    expect(reads.filter((t) => t === "answers")).toHaveLength(3);
    expect(reads.filter((t) => t === "assessments")).toHaveLength(4);
  });

  it("checks the drawn length even when a terminal test has fewer saved answers", async () => {
    const tables = adaptiveTables("all");
    tables.answers.pop();
    const { state, due } = await remindersFor(tables);
    expect(state.tests[0].answeredAll).toBe(false);
    expect(due).toMatchObject([{ kind: "continue", assessmentId: "a1" }]);
  });

  it("fails the load on an aggregate error without starting another count or test read", async () => {
    const reads: string[] = [];
    await expect(remindersFor(families(2), { onRead(table, columns) {
      if (table === "answers" || columns.includes("test")) reads.push(table);
      if (columns.includes("answers(count)")) throw new Error("unavailable");
    } })).rejects.toThrow("answers count: unavailable");
    expect(reads).toEqual([]);
  });

  it("refuses duplicate progress rows or a changed child", async () => {
    const tables = families(2);
    for (const column of ["id", "child_id"]) {
      await expect(remindersFor(tables, { onRead(_, columns, data) {
        if (columns.includes("answers(count)")) data[1][column] = data[0][column];
      } })).rejects.toThrow(column === "id" ? "duplicate row read" : "assessment changed child");
    }
  });

  it("uses the grade band for a missing test or an unchosen route, even with an unfinished adaptive flag", async () => {
    const tables = mayaTables("up", 36);
    tables.assessments[0].test = null;
    expect((await remindersFor(tables)).due).toEqual([]);
    tables.assessments[0].route = null;
    tables.assessments[0].test = adaptiveTest(0).test;
    expect((await remindersFor(tables)).due).toEqual([]);
  });

  it("rejects a partial load before claiming anything if a progress page is empty", async () => {
    const store = reminderStore(fakeAdmin(families(3), { cap: 2, onRead(_, columns, data) {
      if (columns.includes("answers(count)") && data.length === 1) data.length = 0;
    } }));
    const claim = vi.fn();
    await expect(runReminders({ ...store, ledger: { ...store.ledger, claim } }, T0 + 2 * HOUR, {
      newToken: vi.fn(), message: vi.fn(), transport: { send: vi.fn() },
    })).rejects.toThrow("answers count: incomplete row read");
    expect(claim).not.toHaveBeenCalled();
  });
});

describe("a block (adaptive) test stopped on a block boundary", () => {
  it("with every question of its drawn blocks answered, gets the continue reminder: the next block is not drawn yet", async () => {
    for (const blocks of [0, 1]) {
      const tables = adaptiveTables(blocks);
      expect(tables.answers).toHaveLength(6 * (blocks + 1));
      const { state, due } = await remindersFor(tables);
      expect(due).toMatchObject([{ kind: "continue", childId: "c1", assessmentId: "a1" }]);
      expect(reminderMessage(due[0], "tok", state, ORIGIN)?.text).toContain(`Maya answered ${6 * (blocks + 1)} questions on the free math test, and those answers are saved.`);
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
