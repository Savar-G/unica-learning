import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { PROFILE_SCHEMA_VERSION, createSession, finish, lockStage1, lockStage2, nextQuestion, reportModel, stage3Due, storedTest, submitAnswer, testAreaAnswers, testStep, type Placement, type Session } from "@/lib/assessment";
import { checked } from "@/lib/assessment/scripted-child";
import { listChildren, readMonthlySummary, readOverview, readWorkbooks } from "@/lib/parent-view";
import { scheduleFixture } from "@/lib/parent-schedule.test-fixture";
import { parentViewReader } from "@/lib/parent-view-server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/parent-pin-server", () => ({ pinIsSet: async () => true }));

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-11-04T18:00:00Z");
const WORKBOOK = "44444444-4444-4444-8444-444444444444";

function grantedColumns(file: string, table: string): Set<string> {
  const grant = readFileSync(`supabase/migrations/${file}`, "utf8").match(new RegExp(`grant select \\(([^)]+)\\)\\s+on table public\\.${table} to authenticated`, "i"));
  if (!grant) throw new Error(`Missing SELECT grant for ${table}`);
  return new Set(grant[1].split(",").map((c) => c.trim()));
}
const GRANTED: Record<string, Set<string>> = {
  reports: grantedColumns("20261011_add_reports.sql", "reports"),
  assessments: grantedColumns("20261010_add_assessments.sql", "assessments"),
  card_setups: grantedColumns("20261011_add_report_card_waitlist.sql", "card_setups"),
};

const SHIPPED_BOOK = { id: WORKBOOK, child_id: CHILD, number: 1, generator: "v1", levels: [5], shipped_at: "2026-11-03T04:30:00Z", pdf_path: `${PARENT}/${WORKBOOK}/workbook.pdf` };
const ROWS: Record<string, unknown> = {
  "rpc/plan_mailing_weeks": 0,
  "rpc/my_family_deletion_state": false,
  child_plan_states: [],
  children: [{ id: CHILD, first_name: "Leah", grade: 3 }],
  reports: [{ id: "report-1", child_id: CHILD, assessment_id: TEST, assessment: { province: "BC" } }],
  card_setups: [{ child_id: CHILD }],
  workbook_delivery_receipts: [],
  workbooks: [SHIPPED_BOOK],
  workbook_delivery_corrections: [],
  workbook_emails: [{ child_id: CHILD, workbook_number: 1, delivery: { method: "mail", carrier: "Canada Post", trackingNumber: "7023", trackingUrl: "https://track.example/7023" } }],
  parents: { time_zone: "America/Toronto", postal: null },
  assessments: [{ id: TEST, child_id: CHILD, seed: 1, status: "completed", started_at: "2026-11-01T00:00:00Z", last_answer_at: "2026-11-01T00:30:00Z", resume_until: "2026-11-02T00:30:00Z", completed_at: "2026-11-01T00:40:00Z", unreliable: null }],
  test_accounts: null,
  admin_users: null,
};

function client(requests: URL[], failing?: string) {
  return createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    const table = url.pathname.replace("/rest/v1/", "");
    if (table === failing) return Response.json({ message: "boom" }, { status: 500 });
    const data = ROWS[table] ?? [];
    return Response.json(data, { headers: { "Content-Range": `*/${Array.isArray(data) ? data.length : 0}` } });
  } } }) as never;
}
function reader(failing?: string, env: Record<string, string> = {}) {
  const session: URL[] = [];
  const admin: URL[] = [];
  return { session, admin, reader: parentViewReader(client(session, failing), PARENT, client(admin, failing), env) };
}
const tables = (requests: URL[]) => [...new Set(requests.map((u) => u.pathname.replace("/rest/v1/", "")))].sort();

describe("the Supabase reader", () => {
  it("gives the stage from the stored rows, with no plan row as unknown", async () => {
    const r = reader();
    const [child] = await listChildren(r.reader, NOW);
    expect(child).toEqual({ id: CHILD, firstName: "Leah", schoolGrade: 3, stage: "first_book_coming", opensOn: "overview", tabs: ["overview", "workbooks", "assessment", "account"], readOnly: false, currentWorkbook: { number: 1 }, reportIds: ["report-1"], finishedTests: [{ reportId: "report-1", finishedAt: expect.any(Number) }] });
  });
  it("reads the plan from the stored row, so a delivered child whose plan ended is `ended`", async () => {
    const delivered = { workbook_delivery_receipts: [{ child_id: CHILD }] };
    const withRows = (rows: Record<string, unknown>) => createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const table = new URL(String(input)).pathname.replace("/rest/v1/", "");
      return Response.json(rows[table] ?? ROWS[table] ?? []);
    } } }) as never;
    const stage = async (rows: Record<string, unknown>) => (await listChildren(parentViewReader(withRows(rows), PARENT, withRows(rows), {}), NOW))[0].stage;
    expect(await stage({ ...delivered, child_plan_states: [{ child_id: CHILD, kind: "ended" }] })).toBe("ended");
    expect(await stage({ ...delivered, child_plan_states: [{ child_id: CHILD, kind: "paying" }] })).toBe("active");
    expect(await stage(delivered)).toBe("active");
  });
  it("keeps a family's dashboard when the plan read fails: every plan reads as unknown", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [child] = await listChildren(reader("child_plan_states").reader, NOW);
    expect(child.stage).toBe("first_book_coming");
    expect(log).toHaveBeenCalledWith("[parent-view] plan read failed", "plans read: boom");
    log.mockRestore();
  });
  it("reads only the tables it needs, and no raw profile, event or call table", async () => {
    const r = reader();
    await listChildren(r.reader, NOW);
    expect(tables(r.session)).toEqual(["card_setups", "children", "reports", "workbook_delivery_receipts", "workbooks"]);
    expect(tables(r.admin)).toEqual(["admin_users", "assessments", "child_plan_states", "test_accounts"]);
  });
  it("keeps the parent's session within the database's column grants", async () => {
    const r = reader();
    await listChildren(r.reader, NOW);
    const select = (table: string) => r.session.find((u) => u.pathname.endsWith(`/${table}`))!.searchParams.get("select")!;
    expect(select("reports")).toBe("id,child_id,assessment_id,assessment:assessments!inner(province)");
    for (const column of ["id", "child_id", "assessment_id"]) expect(GRANTED.reports.has(column)).toBe(true);
    expect(GRANTED.assessments.has("province")).toBe(true);
    expect(select("card_setups")).toBe("child_id");
    for (const column of ["child_id", "card_saved_at"]) expect(GRANTED.card_setups.has(column)).toBe(true);
  });
  it("filters every secret-key read on the signed-in parent", async () => {
    const r = reader();
    await listChildren(r.reader, NOW);
    expect(r.admin.find((u) => u.pathname.endsWith("/assessments"))!.searchParams.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(r.admin.find((u) => u.pathname.endsWith("/test_accounts"))!.searchParams.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(r.admin.find((u) => u.pathname.endsWith("/child_plan_states"))!.searchParams.get("parent_id")).toBe(`eq.${PARENT}`);
  });
  it("asks only for shipped workbooks and saved cards", async () => {
    const r = reader();
    await listChildren(r.reader, NOW);
    expect(r.session.find((u) => u.pathname.endsWith("/workbooks"))!.searchParams.get("status")).toBe("eq.shipped");
    expect(r.session.find((u) => u.pathname.endsWith("/card_setups"))!.searchParams.get("card_saved_at")).toBe("not.is.null");
  });
  it.each(["children", "reports", "card_setups", "workbook_delivery_receipts", "workbooks", "assessments"])("throws when %s fails", async (table) => {
    await expect(listChildren(reader(table).reader, NOW)).rejects.toThrow();
  });
  it("does not read plans without the secret key", async () => {
    await expect(parentViewReader(client([]), PARENT, null, {}).plans()).rejects.toThrow("no secret key");
  });
  it("throws without the secret key, so a family never reads as having no tests", async () => {
    await expect(listChildren(parentViewReader(client([]), PARENT, null, {}), NOW)).rejects.toThrow("no secret key");
  });
  it("turns Progress on only with its server switch", async () => {
    expect((await listChildren(reader(undefined, { PROGRESS_TAB_ENABLED: "on" }).reader, NOW))[0].tabs).toContain("progress");
    expect((await listChildren(reader(undefined, { PROGRESS_TAB_ENABLED: "off" }).reader, NOW))[0].tabs).not.toContain("progress");
  });
  it.each(["off", "test-only", "on", ""])("uses the Maya release and each child's plan with switch %s", async (setting) => {
    const sibling = "55555555-5555-4555-8555-555555555555";
    const rows: Record<string, unknown> = {
      ...ROWS,
      children: [{ id: CHILD, first_name: "Leah", grade: 3 }, { id: sibling, first_name: "Ana", grade: 3 }],
      workbook_delivery_receipts: [{ child_id: CHILD }, { child_id: sibling }],
      child_plan_states: [{ child_id: CHILD, kind: "paying", monthly_cents: 3000 }, { child_id: sibling, kind: "ended" }],
    };
    const makeClient = (test: boolean, failPlan = false) => createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const table = new URL(String(input)).pathname.replace("/rest/v1/", "");
      if (table === "child_plan_states" && failPlan) return Response.json({ message: "boom" }, { status: 500 });
      if (table === "test_accounts") return Response.json(test ? { parent_id: PARENT } : null);
      const data = rows[table] ?? [];
      return Response.json(data, { headers: { "Content-Range": `*/${Array.isArray(data) ? data.length : 0}` } });
    } } }) as never;
    const tabs = async (test: boolean, failPlan = false) => {
      const db = makeClient(test, failPlan);
      return (await listChildren(parentViewReader(db, PARENT, db, { MAYA_CHAT_ENABLED: setting }), NOW)).map((child) => child.tabs.includes("maya"));
    };
    expect(await tabs(false)).toEqual([setting !== "off", false]);
    expect(await tabs(true)).toEqual([setting !== "off", setting !== "off"]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await tabs(false, true)).toEqual([false, false]);
    log.mockRestore();
  });
});

describe("the Supabase reader of the Workbooks tab (#558)", () => {
  it("gives the current book, its tracking and the range, in family time", async () => {
    const view = await readWorkbooks(reader().reader, CHILD, NOW);
    expect(view?.current).toEqual({ id: WORKBOOK, number: 1, shippedOn: "2026-11-02", deliveredOn: null, delivery: { method: "mail", carrier: "Canada Post", trackingNumber: "7023", trackingUrl: "https://track.example/7023" } });
    expect(view?.next).toEqual({ kind: "range", earliest: "2026-11-16", latest: "2026-12-07" });
    expect(view?.books).toEqual([{ id: WORKBOOK, number: 1, shippedOn: "2026-11-02", deliveredOn: null, historyLevelLabel: "U5" }]);
  });
  it("reads books, deliveries and the family with the parent's session, and only the dispatch details with the secret key, filtered on the parent", async () => {
    const r = reader();
    await readWorkbooks(r.reader, CHILD, NOW);
    expect(tables(r.session)).toEqual(["card_setups", "children", "parents", "reports", "workbook_delivery_corrections", "workbook_delivery_receipts", "workbooks"]);
    expect(tables(r.admin)).toEqual(["admin_users", "assessments", "child_plan_states", "rpc/plan_mailing_weeks", "test_accounts", "workbook_emails"]);
    const emails = r.admin.find((u) => u.pathname.endsWith("/workbook_emails"))!.searchParams;
    expect(emails.get("select")).toBe("child_id,workbook_number,delivery");
    expect(emails.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(emails.get("kind")).toBe("eq.dispatch");
    expect(r.session.find((u) => u.pathname.endsWith("/workbooks"))!.searchParams.get("status")).toBe("eq.shipped");
  });
  it.each(["workbook_delivery_corrections", "workbook_emails", "parents", "rpc/plan_mailing_weeks"])("throws when %s fails", async (table) => {
    await expect(readWorkbooks(reader(table).reader, CHILD, NOW)).rejects.toThrow();
  });
});

describe("the Supabase reader of the Overview (#560)", () => {
  const take = (rushed = 0): Session => {
    let session = createSession({ grade: 3, province: "BC" }, 7);
    let n = 0;
    for (let step = testStep(session); step.status === "question"; step = testStep(session)) {
      const q = nextQuestion(session)!;
      const fast = n < rushed;
      session = checked(submitAnswer(session, { questionId: step.question.id, response: fast ? "wrong" : n % 3 === 0 ? "0" : q.answer, timeMs: fast ? 100 : 9_000 }));
      n++;
    }
    return session;
  };
  const modelOf = (placement: Placement) => reportModel(placement, { workReviews: [] });
  const scored = (session: Session, over: Record<string, unknown> = {}, model = modelOf(finish(session))) => ({
    reports: [{ id: "report-1", child_id: CHILD, assessment_id: TEST, assessment: { province: "BC" }, model }],
    assessments: [{ ...(ROWS.assessments as object[])[0], test: storedTest(session), route: session.route, break_started_at: null, break_ended_at: null, help: null, placement: finish(session) }],
    answers: session.answers.map((a) => ({ question_id: a.questionId, response: a.response, time_ms: a.timeMs })),
    ...over,
  });
  function overviewReader(rows: Record<string, unknown>, slow?: string) {
    const children = [{ ...(ROWS.children as object[])[0], parent_id: PARENT, learning_styles: null, interests: ["space"], learning_note: null, math_feeling: null, learning_goal: null, weekly_time: null }];
    const all: Record<string, unknown> = { ...ROWS, children, ...rows };
    const session: URL[] = [];
    const admin: URL[] = [];
    const signals: AbortSignal[] = [];
    const fake = (requests: URL[]) => createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      requests.push(url);
      if (init?.signal) signals.push(init.signal);
      if (slow && url.pathname.endsWith(`/${slow}`)) {
        const signal = init?.signal;
        if (!signal) throw new Error("Slow plan read needs an abort signal");
        return new Promise<Response>((_, reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      if (url.pathname.endsWith("/rpc/scan_marking_command")) {
        const body = JSON.parse(String(init?.body));
        return Response.json(body.p_action === "revision" ? 0 : []);
      }
      const data = all[url.pathname.replace("/rest/v1/", "")] ?? [];
      const count = url.pathname.endsWith("/workbook_questions") && Array.isArray(data) ? data.length : 0;
      return Response.json(data, { headers: { "content-range": `*/${count}` } });
    } } }) as never;
    return { session, admin, signals, reader: parentViewReader(fake(session), PARENT, fake(admin), {}) };
  }
  const select = (requests: URL[], table: string) => requests.find((u) => u.pathname.endsWith(`/${table}`))!.searchParams;

  describe("the working level for Progress", () => {
    const test = { id: TEST, childId: CHILD };
    it("checks the completed assessment with the admin client and reads only the level through the parent's session", async () => {
      const r = overviewReader({ reports: [{ level: { working: 0 } }] });
      expect(await r.reader.workingLevel(test)).toBe(0);
      expect(r.admin).toHaveLength(1);
      expect(Object.fromEntries(select(r.admin, "assessments"))).toEqual({
        select: "id", id: `eq.${TEST}`, parent_id: `eq.${PARENT}`, child_id: `eq.${CHILD}`, status: "eq.completed",
      });
      expect(r.session).toHaveLength(1);
      expect(Object.fromEntries(select(r.session, "reports"))).toEqual({
        select: "level:model->level", assessment_id: `eq.${TEST}`, child_id: `eq.${CHILD}`,
      });
    });
    it("returns no level for an unowned assessment or a report the session cannot see", async () => {
      expect(await overviewReader({ assessments: [], reports: [{ level: { working: 3 } }] }).reader.workingLevel(test)).toBeNull();
      expect(await overviewReader({ reports: [] }).reader.workingLevel(test)).toBeNull();
    });
    it.each([null, undefined, "3", 2.5, -1, 13])("does not use %s as a working level", async (working) => {
      expect(await overviewReader({ reports: [{ level: { working } }] }).reader.workingLevel(test)).toBeNull();
    });
    it("still fails when a visible report is missing its level object", async () => {
      await expect(overviewReader({ reports: [{ level: null }] }).reader.workingLevel(test)).rejects.toThrow("missing level");
    });
    it("propagates read errors instead of treating the level as absent", async () => {
      await expect(parentViewReader(client([]), PARENT, null, {}).workingLevel(test)).rejects.toThrow("no secret key");
      await expect(reader("assessments").reader.workingLevel(test)).rejects.toThrow("assessment read: boom");
      await expect(reader("reports").reader.workingLevel(test)).rejects.toThrow("report read: boom");
    });
  });

  it("replays the stored test with the assessment core and keeps the stored report's level", async () => {
    const session = take();
    const r = overviewReader(scored(session));
    expect(await r.reader.testResult(TEST)).toEqual({ level: modelOf(finish(session)).level, answers: testAreaAnswers(session), unreliable: false });
    expect(select(r.admin, "assessments").get("parent_id")).toBe(`eq.${PARENT}`);
    expect(select(r.admin, "assessments").get("id")).toBe(`eq.${TEST}`);
    expect(select(r.session, "reports").get("select")).toBe("model");
    expect(GRANTED.reports.has("model")).toBe(true);
  });
  it("a replay that agrees with the stored score gives the bars, with rushed answers left out by both", async () => {
    const session = take(4);
    expect(testAreaAnswers(session).length).toBe(session.answers.length - 4);
    const rows = { ...scored(session), workbook_delivery_receipts: [{ child_id: CHILD, workbook_id: WORKBOOK, delivered_at: "2026-09-20T18:00:00Z" }] };
    const view = await readMonthlySummary(overviewReader(rows).reader, CHILD, "2026-10", NOW);
    expect(view?.level?.working).toBe(finish(session).workingLevel);
    expect(view?.areas.length).toBeGreaterThan(0);
  });
  it("a test the report calls unreliable (pace.unreliable) gives no bars in the monthly summary (D-258)", async () => {
    const session = take(16);
    const placement = finish(session);
    expect(placement.pace?.unreliable).toBe(true);
    const rows = { ...scored(session), workbook_delivery_receipts: [{ child_id: CHILD, workbook_id: WORKBOOK, delivered_at: "2026-09-20T18:00:00Z" }] };
    expect(await overviewReader(rows).reader.testResult(TEST)).toEqual({ level: modelOf(placement).level, answers: testAreaAnswers(session), unreliable: true });
    const summary = await readMonthlySummary(overviewReader(rows).reader, CHILD, "2026-10", NOW);
    expect(summary?.level).toMatchObject({ working: placement.workingLevel, unreliable: true });
    expect(summary?.areas).toEqual([]);
  });
  it("a score stored before the rushing rule differs from the replay: the level stays and no bar shows", async () => {
    const session = take(4);
    const counted = finish({ ...session, answers: session.answers.map((a) => ({ ...a, timeMs: 9_000 })) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const old = { ...counted, pace: undefined };
    const r = overviewReader(scored(session, { assessments: [{ ...scored(session).assessments[0], placement: old }] }, modelOf(old)));
    expect(await r.reader.testResult(TEST)).toEqual({ level: modelOf(old).level, answers: null, unreliable: false });
    const rows = { ...scored(session, { assessments: [{ ...scored(session).assessments[0], placement: old }] }, modelOf(old)), workbook_delivery_receipts: [{ child_id: CHILD, workbook_id: WORKBOOK, delivered_at: "2026-09-20T18:00:00Z" }] };
    const view = await readMonthlySummary(overviewReader(rows).reader, CHILD, "2026-10", NOW);
    expect(view?.level?.working).toBe(old.workingLevel);
    expect(view?.areas).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
  it.each([["up", true], ["down", false]] as const)("replays a test with a third stage %s, and keeps the bars (D-282)", async (direction, isRight) => {
    let session = createSession({ grade: 3, province: "BC" }, 7);
    for (;;) {
      const q = nextQuestion(session);
      if (q) session = submitAnswer(session, { questionId: q.id, response: isRight ? q.answer : "wrong", timeMs: 9_000 });
      else if (!session.route) session = lockStage1(session);
      else if (stage3Due(session)) session = lockStage2(session);
      else break;
    }
    expect(session.stage3Route).toBe(direction);
    const rows = scored(session);
    const r = overviewReader({ ...rows, assessments: [{ ...rows.assessments[0], stage3_route: direction }] });
    expect((await r.reader.testResult(TEST))?.answers).toEqual(testAreaAnswers(session));
  });
  it("a test with no stored score has no bars", async () => {
    const session = take();
    const r = overviewReader(scored(session, { assessments: [{ ...scored(session).assessments[0], placement: null }] }));
    expect(await r.reader.testResult(TEST)).toEqual({ level: modelOf(finish(session)).level, answers: null, unreliable: false });
  });
  it("a score stored again after the report was made (a rescore) gives no bars beside the report's older level, in the monthly summary", async () => {
    const session = take();
    const now = finish(session);
    const before: Placement = { ...now, workingLevel: 0, confidence: "low", strands: now.strands.map((s) => ({ ...s, correct: 0 })) };
    expect(before.workingLevel).not.toBe(now.workingLevel);
    const rows = { ...scored(session, {}, modelOf(before)), workbook_delivery_receipts: [{ child_id: CHILD, workbook_id: WORKBOOK, delivered_at: "2026-09-20T18:00:00Z" }] };
    const r = overviewReader(rows);
    expect(await r.reader.testResult(TEST)).toEqual({ level: modelOf(before).level, answers: null, unreliable: false });
    const summary = await readMonthlySummary(overviewReader(rows).reader, CHILD, "2026-10", NOW);
    expect(summary?.level?.working).toBe(0);
    expect(summary?.areas).toEqual([]);
    const fresh = { ...rows, reports: scored(session).reports };
    expect((await readMonthlySummary(overviewReader(fresh).reader, CHILD, "2026-10", NOW))?.areas.length).toBeGreaterThan(0);
  });
  it("a report whose level matches but whose area counts differ from the stored score gives no bars", async () => {
    const session = take();
    const now = finish(session);
    const other: Placement = { ...now, strands: now.strands.map((s, i) => (i === 0 ? { ...s, total: s.total + 1 } : s)) };
    expect(await overviewReader(scored(session, {}, modelOf(other))).reader.testResult(TEST)).toMatchObject({ answers: null });
  });
  it("reads the stored score with the secret key, filtered on the parent", async () => {
    const r = overviewReader(scored(take()));
    await r.reader.testResult(TEST);
    const score = r.admin.find((u) => u.pathname.endsWith("/assessments") && u.searchParams.get("select") === "placement")!.searchParams;
    expect(score.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(score.get("id")).toBe(`eq.${TEST}`);
    expect(r.session.filter((u) => u.pathname.endsWith("/assessments"))).toEqual([]);
  });
  it("a failed read of the stored score throws", async () => {
    const failing = (requests: URL[]) => createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.searchParams.get("select") === "placement") return Response.json({ message: "boom" }, { status: 500 });
      return Response.json(({ ...ROWS, ...scored(take()) } as Record<string, unknown>)[url.pathname.replace("/rest/v1/", "")] ?? []);
    } } }) as never;
    await expect(parentViewReader(failing([]), PARENT, failing([]), {}).testResult(TEST)).rejects.toThrow("stored score read");
  });
  it("a test the family does not have, or one with no report, is null", async () => {
    expect(await overviewReader(scored(take(), { assessments: [] })).reader.testResult(TEST)).toBeNull();
    expect(await overviewReader(scored(take(), { reports: [] })).reader.testResult(TEST)).toBeNull();
  });
  it("a stored test that cannot be replayed keeps the level with no answers, and is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = overviewReader(scored(take(), { answers: [] }));
    expect(await r.reader.testResult(TEST)).toEqual({ level: modelOf(finish(take())).level, answers: null, unreliable: false });
    expect(log).toHaveBeenCalledWith("[parent-view] test replay failed", expect.any(String));
    log.mockRestore();
  });
  it("reads parent-visible data with the session and only progress facts with the secret key", async () => {
    const r = overviewReader({
      ...scored(take()),
      scan_photos: [{ workbook_id: WORKBOOK, page_id: "p1", expires_at: "2027-01-01T00:00:00Z", created_at: "2026-10-20T18:00:00Z" }],
      workbook_pages: [{ id: "p1", day_label: "Day 1" }],
      children: [{ id: CHILD, first_name: "Leah", grade: 3, learning_styles: null, interests: ["space"], learning_note: null, math_feeling: null, learning_goal: null, weekly_time: null }],
    });
    expect(await r.reader.savedScans()).toEqual([{ workbookId: WORKBOOK, pageId: "p1", expiresAt: "2027-01-01T00:00:00Z", takenAt: "2026-10-20T18:00:00Z" }]);
    expect(select(r.session, "scan_photos").get("state")).toBe("eq.saved");
    expect(await r.reader.workbookPages(WORKBOOK)).toEqual([{ id: "p1", dayLabel: "Day 1" }]);
    expect(select(r.session, "workbook_pages").get("workbook_id")).toBe(`eq.${WORKBOOK}`);
    expect((await r.reader.learningCards())[0]).toMatchObject({ childId: CHILD, interests: ["space"] });
    await readOverview(r.reader, CHILD, NOW);
    expect(tables(r.session)).toEqual(["card_setups", "children", "parents", "reports", "scan_photos", "workbook_delivery_corrections", "workbook_delivery_receipts", "workbook_pages", "workbook_questions", "workbooks"]);
    expect(tables(r.admin)).toEqual(["admin_users", "assessments", "child_plan_states", "learner_profiles", "learning_events", "reports", "rpc/plan_mailing_weeks", "rpc/scan_marking_command", "skill_state_history", "test_accounts"]);
  });
  it("reads the skill state history with the secret key, filtered on the parent and the child; only three fields leave (#1003)", async () => {
    const r = overviewReader({ skill_state_history: [
      { id: 1, standard: "3.1", state: "mastered", changed_at: "2026-11-03T20:00:00Z", reason: "secure_on_test", evidence_source: "test", evidence_at: "2026-11-03T19:00:00Z" },
      { id: 2, standard: "3.2", state: "not-a-state", changed_at: "2026-11-03T20:00:00Z" },
    ] });
    expect(await r.reader.skillHistory(CHILD)).toEqual([{ standard: "3.1", state: "mastered", changedAt: "2026-11-03T20:00:00Z" }]);
    const asked = select(r.admin, "skill_state_history");
    expect(asked.get("select")).toBe("standard,state,changed_at");
    expect(asked.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(asked.get("child_id")).toBe(`eq.${CHILD}`);
    expect(r.session.filter((u) => u.pathname.endsWith("/skill_state_history"))).toEqual([]);
  });
  it("reads a child's wrong answers with a known cause from tests only, with the secret key, filtered on the parent and the child; only three fields leave (#989)", async () => {
    const r = overviewReader({
      learning_events: [
        { id: "e1", skill_standard: "3.1", mistake: "O3", occurred_at: "2026-11-03T20:00:00Z", assessment_id: TEST, assessment_question_id: "q1", result: "wrong", stuck_step: "tens", question_source: "assessment", hints: 2 },
        { id: "e2", skill_standard: "3.2", mistake: null, occurred_at: "2026-11-03T20:00:00Z", assessment_id: TEST, assessment_question_id: "q2" },
      ],
      reports: [{ assessment_id: TEST, reliability: null }],
      assessments: [{ id: TEST, left_out: null }],
    });
    expect(await r.reader.recentMistakes(CHILD, Date.parse("2026-10-20T00:00:00Z"))).toEqual([{ standard: "3.1", cause: "O3", at: "2026-11-03T20:00:00Z" }]);
    const asked = select(r.admin, "learning_events");
    expect(asked.get("select")).toBe("skill_standard,mistake,occurred_at,assessment_id,assessment_question_id");
    expect(asked.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(asked.get("child_id")).toBe(`eq.${CHILD}`);
    expect(asked.get("source")).toBe("eq.assessment");
    expect(asked.get("result")).toBe("eq.wrong");
    expect(asked.get("mistake")).toBe("not.is.null");
    expect(asked.get("occurred_at")).toBe("gte.2026-10-20T00:00:00.000Z");
    for (const table of ["reports", "assessments"]) {
      const own = select(r.admin, table);
      expect(own.get("parent_id")).toBe(`eq.${PARENT}`);
      expect(own.get("child_id")).toBe(`eq.${CHILD}`);
    }
    expect(r.session.filter((u) => u.pathname.endsWith("/learning_events"))).toEqual([]);
  });
  it("leaves out the answers of a test the report calls unreliable, a test with no report yet, and a rushed answer the score left out (#989)", async () => {
    const OTHER = "55555555-5555-4555-8555-555555555555";
    const UNREPORTED = "66666666-6666-4666-8666-666666666666";
    const event = (id: string, assessment: string, question: string) => ({ id, skill_standard: "3.1", mistake: "O3", occurred_at: "2026-11-03T20:00:00Z", assessment_id: assessment, assessment_question_id: question });
    const r = overviewReader({
      learning_events: [event("a", TEST, "q1"), event("b", TEST, "q2"), event("c", OTHER, "q1"), event("d", UNREPORTED, "q1")],
      reports: [{ assessment_id: TEST, reliability: null }, { assessment_id: OTHER, reliability: { reason: "fast" } }],
      assessments: [{ id: TEST, left_out: ["q2"] }, { id: OTHER, left_out: null }, { id: UNREPORTED, left_out: null }],
    });
    expect(await r.reader.recentMistakes(CHILD, Date.parse("2026-10-20T00:00:00Z"))).toEqual([{ standard: "3.1", cause: "O3", at: "2026-11-03T20:00:00Z" }]);
  });
  it("makes no report or test read when no cause is recorded, and throws when a read fails (#989)", async () => {
    const none = overviewReader({ learning_events: [] });
    expect(await none.reader.recentMistakes(CHILD, 0)).toEqual([]);
    expect(none.admin.map((u) => u.pathname.replace("/rest/v1/", ""))).toEqual(["learning_events"]);
    await expect(reader("learning_events").reader.recentMistakes(CHILD, 0)).rejects.toThrow("recent mistakes read");
  });
  it("reads each workbook's own generator and levels with the parent's session", async () => {
    const legacy = SHIPPED_BOOK;
    const r = overviewReader({ workbooks: [legacy, { ...legacy, id: "v2-book", number: 2, generator: "v2" }, { ...legacy, id: "calc-book", number: 3, generator: "v2", levels: [], level_name: "Calc 1" }] });
    expect(await r.reader.shippedWorkbooks()).toMatchObject([
      { id: WORKBOOK, levelData: { generator: "v1", levels: [5] } },
      { id: "v2-book", levelData: { generator: "v2", levels: [5] } },
      { id: "calc-book", levelData: { generator: "v2", levels: [], levelName: "Calc 1" } },
    ]);
    expect(select(r.session, "workbooks").get("status")).toBe("eq.shipped");
    expect(select(r.session, "workbooks").get("select")).toContain("level_name");
  });

  it("reads a shipped workbook's question standards with the parent's session (#1003)", async () => {
    const r = overviewReader({ workbook_questions: [{ page_id: "p1", standard: "3.1" }, { page_id: "p2", standard: null }] });
    expect(await r.reader.workbookStandards(WORKBOOK)).toEqual(["3.1"]);
    expect(select(r.session, "workbook_questions").get("workbook_id")).toBe(`eq.${WORKBOOK}`);
    expect(r.admin.filter((u) => u.pathname.endsWith("/workbook_questions"))).toEqual([]);
  });
  function printedPlanRows(revision = 1): Record<string, unknown> {
    const data = scheduleFixture(CHILD, PARENT, WORKBOOK);
    const book = data.books[0], source = data.revisions[0].source;
    return {
      workbooks: [{ ...(ROWS.workbooks as object[])[0], parent_id: PARENT, status: "shipped", printed_revision: book.printedRevision,
        pdf_path: book.pdfPath, pdf_sha256: book.pdfSha256, print_manifest: book.manifest }],
      workbook_audit: [{ parent_id: PARENT, child_id: CHILD, draft_id: WORKBOOK, workbook_id: WORKBOOK,
        detail: { revision, number: 1, printedRevision: book.printedRevision } }],
      workbook_drafts: [{ parent_id: PARENT, child_id: CHILD, number: 1, schema_version: 2, draft: revision === 1 ? source.draft : undefined }],
      workbook_draft_revisions: { content: revision === 1 ? null : source.draft, rendering: source.rendering },
      workbook_pages: data.pages.map(({ page }) => ({ id: page.id, page_number: page.number, qr_token: page.qrToken, print_contract: page.contract,
        day_label: source.draft.pages.find(p => p.number === page.number)!.dayLabel,
        workbook_questions: page.questions.map(q => {
          const box = q.box as { x: number; y: number; width: number; height: number };
          return { question_number: q.number, package_id: q.package.id, box_x: box.x, box_y: box.y,
            box_width: box.width, box_height: box.height, regions: q.regions, teaching: q.teaching };
        }) })),
      workbook_questions: [{ page_id: data.pages[2].page.id, standard: "3.1" }],
      workbook_delivery_receipts: [{ child_id: CHILD, workbook_id: WORKBOOK, delivered_at: "2026-11-03T18:00:00Z" }],
    };
  }
  it("gives no plan topics when the shipped book has no frozen plan, after checking the non-deleted family", async () => {
    const r = overviewReader({ workbooks: [{ ...(ROWS.workbooks as object[])[0], parent_id: PARENT, status: "shipped" }] });
    expect(await r.reader.planTopics(CHILD, WORKBOOK)).toBeNull();
    expect(tables(r.session)).toContain("rpc/my_family_deletion_state");
    expect(select(r.admin, "workbooks").get("child_id")).toBe(`eq.${CHILD}`);
  });
  it.each([1, 2])("returns revision %i topics with ownership filters and no scan receipts or marking reads", async revision => {
    const r = overviewReader(printedPlanRows(revision));
    expect(await r.reader.planTopics(CHILD, WORKBOOK)).toEqual([
      { day: 2, topic: "Second printed row first" }, { day: 1, topic: "Addition" },
    ]);
    expect(tables(r.session)).toEqual(["children", "rpc/my_family_deletion_state"]);
    expect(tables(r.admin)).toEqual(["child_deletions", "workbook_audit", "workbook_draft_revisions", "workbook_drafts", "workbook_pages", "workbooks"]);
    for (const table of ["child_deletions", "workbooks", "workbook_audit", "workbook_drafts", "workbook_pages"]) {
      expect(select(r.admin, table).get("parent_id")).toBe(`eq.${PARENT}`);
    }
    for (const table of ["workbooks", "workbook_audit", "workbook_drafts"]) expect(select(r.admin, table).get("child_id")).toBe(`eq.${CHILD}`);
    expect(select(r.admin, "workbook_draft_revisions").get("draft_id")).toBe(`eq.${WORKBOOK}`);
    expect(select(r.admin, "workbook_draft_revisions").get("revision")).toBe(`eq.${revision}`);
    expect(select(r.admin, "workbook_drafts").get("select")).toBe(revision === 1
      ? "parent_id,child_id,number,draft,schema_version" : "parent_id,child_id,number,schema_version");
    expect(select(r.admin, "workbook_pages").get("workbook_questions.parent_id")).toBe(`eq.${PARENT}`);
    expect(select(r.admin, "workbook_pages").get("select")).toBe("id,page_number,qr_token,print_contract,workbook_questions(question_number,package_id:package->id,box_x,box_y,box_width,box_height,regions,teaching)");
    expect(r.signals).toHaveLength(8);
    expect(new Set(r.signals).size).toBe(1);
    expect((await readOverview(overviewReader(printedPlanRows(revision)).reader, CHILD, NOW))?.workbook?.today?.title).toBe("Second printed row first");
  });
  it.each(["rpc/my_family_deletion_state", "workbook_draft_revisions"])("omits the printed title after the 1.5 second deadline on %s", async slow => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const r = overviewReader(printedPlanRows(), slow);
      const view = await readOverview(r.reader, CHILD, NOW);
      expect(view?.workbook?.today).toMatchObject({ title: null });
      expect(timeout).toHaveBeenCalledWith(1500);
      expect(r.signals.length).toBeGreaterThan(0);
      expect(r.signals.every(signal => signal.aborted)).toBe(true);
    } finally { timeout.mockRestore(); }
  });
});

describe("the Supabase reader of the monthly summary (#562)", () => {
  const FROM = Date.parse("2026-10-01T04:00:00Z");
  const TO = Date.parse("2026-11-01T04:00:00Z");
  it("counts the child's ended chats of the month in the database, with the secret key on the parent, and reads no row", async () => {
    const asked: { url: URL; method: string; prefer: string | null }[] = [];
    const counting = createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
      asked.push({ url: new URL(String(input)), method: init?.method ?? "GET", prefer: new Headers(init?.headers).get("prefer") });
      return new Response(null, { status: 200, headers: { "content-range": "*/1" } });
    } } }) as never;
    const session: URL[] = [];
    const own = parentViewReader(client(session), PARENT, counting);
    expect(await own.mayaCalls(CHILD, FROM, TO)).toBe(1);
    expect(session).toEqual([]);
    expect(asked).toHaveLength(1);
    const { url, method, prefer } = asked[0];
    expect(url.pathname).toBe("/rest/v1/maya_calls");
    expect(method).toBe("HEAD");
    expect(prefer).toContain("count=exact");
    expect(url.searchParams.get("parent_id")).toBe(`eq.${PARENT}`);
    expect(url.searchParams.get("child_id")).toBe(`eq.${CHILD}`);
    expect(url.searchParams.get("kind")).toBe("eq.chat");
    expect(url.searchParams.get("status")).toBe("eq.ended");
    expect(url.searchParams.get("child_turns")).toBe("gt.0");
    expect(url.searchParams.getAll("ended_at")).toEqual(["gte.2026-10-01T04:00:00.000Z", "lt.2026-11-01T04:00:00.000Z"]);
  });
  it("throws when the chats cannot be counted, and with no secret key", async () => {
    await expect(reader("maya_calls").reader.mayaCalls(CHILD, FROM, TO)).rejects.toThrow("maya calls read");
    await expect(parentViewReader(client([]), PARENT, null).mayaCalls(CHILD, FROM, TO)).rejects.toThrow("maya calls read: no secret key");
  });
});

describe("the Supabase reader of the Progress tab (#561)", () => {
  const FINISHED = "2026-10-30T18:00:00Z";
  const profile = { schemaVersion: PROFILE_SCHEMA_VERSION, standards: [{ code: "3.1", text: "number concepts", correct: 2, total: 2, grade: 3, strand: "number", aboveGrade: false, status: "secure", certainty: "clear" }], struggles: [], level: { working: 3 }, unknowns: { earlySigns: { strands: [] } }, test: { grade: 3 }, ai: { likelyCauses: { model: "m", value: { "3.1": "AI-GUESS" } } } };
  function progressClient(requests: URL[], rows: Record<string, unknown>, failing?: string) {
    return createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      const table = url.pathname.replace("/rest/v1/", "");
      if (table === failing) return Response.json({ message: "boom" }, { status: 500 });
      const data = rows[table] ?? [];
      return Response.json(data, { headers: { "Content-Range": `*/${Array.isArray(data) ? data.length : 0}` } });
    } } }) as never;
  }
  const ADMIN_ROWS = {
    assessments: [{ id: TEST, completed_at: FINISHED }, { id: "open", completed_at: null }, { id: "pending", completed_at: FINISHED }],
    learner_profiles: [{ assessment_id: TEST, profile }, { assessment_id: "open", profile }, { assessment_id: "gone", profile }, { assessment_id: "pending", profile }],
    reports: [{ assessment_id: TEST, reliability: null }],
  };

  it("reads the tallies with the secret key, filtered on the parent and the child, and gives only the tally, of a test with a report", async () => {
    const admin: URL[] = [];
    const session: URL[] = [];
    const r = parentViewReader(progressClient(session, {}), PARENT, progressClient(admin, ADMIN_ROWS), {});
    expect(await r.skillTests(CHILD)).toEqual([{ standard: "3.1", correct: 2, total: 2, at: new Date(FINISHED).toISOString(), unreliable: false }]);
    expect(session).toEqual([]);
    for (const url of admin) {
      expect(url.searchParams.get("parent_id"), url.pathname).toBe(`eq.${PARENT}`);
      expect(url.searchParams.get("child_id"), url.pathname).toBe(`eq.${CHILD}`);
    }
    expect(admin.find((u) => u.pathname.endsWith("/assessments"))?.searchParams.get("status")).toBe("eq.completed");
  });
  it("marks a tally of a test whose stored report has the reliability note, and reads only that part of the report", async () => {
    const admin: URL[] = [];
    const rows = { ...ADMIN_ROWS, reports: [{ assessment_id: TEST, reliability: { veryFast: 28, answers: 42 } }] };
    const r = parentViewReader(progressClient([], {}), PARENT, progressClient(admin, rows), {});
    expect(await r.skillTests(CHILD)).toEqual([{ standard: "3.1", correct: 2, total: 2, at: new Date(FINISHED).toISOString(), unreliable: true }]);
    expect(admin.find((u) => u.pathname.endsWith("/reports"))?.searchParams.get("select")).toBe("assessment_id,reliability:model->reliability");
  });
  it("reads no child profile, event, history or call table", async () => {
    const admin: URL[] = [];
    const r = parentViewReader(progressClient([], {}), PARENT, progressClient(admin, ADMIN_ROWS), {});
    await r.skillTests(CHILD);
    expect(tables(admin)).toEqual(["assessments", "learner_profiles", "reports"]);
  });
  it("throws with no secret key, and on a failed read", async () => {
    await expect(parentViewReader(progressClient([], {}), PARENT, null, {}).skillTests(CHILD)).rejects.toThrow("no secret key");
    await expect(parentViewReader(progressClient([], {}), PARENT, progressClient([], ADMIN_ROWS, "learner_profiles"), {}).skillTests(CHILD)).rejects.toThrow("learner profiles read");
    await expect(parentViewReader(progressClient([], {}), PARENT, progressClient([], ADMIN_ROWS, "assessments"), {}).skillTests(CHILD)).rejects.toThrow("skill tests read");
    await expect(parentViewReader(progressClient([], {}), PARENT, progressClient([], ADMIN_ROWS, "reports"), {}).skillTests(CHILD)).rejects.toThrow("skill reports read");
  });
  it("reads standards from every authorized page of a 2,000-item book or reports a failed page", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ standard: i === 1999 ? "3.5" : "3.1" }));
    const read = (failure: "none" | "missing" | "error") => {
      const calls: number[] = [];
      const session = createClient<never>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input) => {
        const url = new URL(String(input));
        expect(url.searchParams.get("workbook_id")).toBe(`eq.${WORKBOOK}`);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        calls.push(offset);
        if (offset > 0 && failure === "error") return Response.json({ message: "boom" }, { status: 500 });
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
        const page = offset > 0 && failure === "missing" ? [] : rows.slice(offset, offset + limit);
        return Response.json(page, { headers: { "Content-Range": page.length ? `${offset}-${offset + page.length - 1}/2000` : "*/2000" } });
      } } }) as never;
      return { result: parentViewReader(session, PARENT, null, {}).workbookStandards(WORKBOOK), calls };
    };
    const ok = read("none");
    expect(await ok.result).toEqual(["3.1", "3.5"]);
    expect(ok.calls).toEqual([0, 1000]);
    for (const failure of ["missing", "error"] as const) await expect(read(failure).result).rejects.toThrow("workbook standards read");
  });

  it("reads a workbook's standards through the parent's session, each once, and only the code", async () => {
    const session: URL[] = [];
    const admin: URL[] = [];
    const rows = { workbook_questions: [{ standard: "3.1" }, { standard: "3.1" }, { standard: null }, { standard: "2.1" }] };
    const r = parentViewReader(progressClient(session, rows), PARENT, progressClient(admin, {}), {});
    expect(await r.workbookStandards(WORKBOOK)).toEqual(["3.1", "2.1"]);
    expect(admin).toEqual([]);
    expect(session[0].searchParams.get("select")).toBe("standard:package->skill->>standard");
    expect(session[0].searchParams.get("workbook_id")).toBe(`eq.${WORKBOOK}`);
    await expect(parentViewReader(progressClient([], rows, "workbook_questions"), PARENT, null, {}).workbookStandards(WORKBOOK)).rejects.toThrow("workbook standards read");
  });
});
