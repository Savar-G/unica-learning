import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/family-time", async (original) => {
  const real = await original<typeof import("@/lib/family-time")>();
  return { ...real, localDay: vi.fn(real.localDay) };
});
import { buildDashboard, type DashboardRows, type RangeKey, type RawEmail, type RawTest } from "@/lib/admin-dashboard";
import { localDay } from "@/lib/family-time";

const rows = (over: Partial<DashboardRows> = {}): DashboardRows => ({
  parents: [], children: [], tests: [], reports: [], cards: [], waitlist: [], emails: [], deliveries: [], subscriptions: [], testIds: [], stripeNote: null, stripeMode: null, ...over,
});
const parent = (created: string, id = created) => ({ id, created_at: created, name: `Parent ${id}`, email: `${id}@example.com`, postal: null, source: null });
const test = (parentId: string, started: string, completed: string | null): RawTest => ({
  id: `${parentId}-${started}`, created_at: started, status: completed ? "completed" : "in_progress", parent_id: parentId, child_id: "k", grade: 3, province: "BC",
  started_at: started, completed_at: completed, last_answer_at: null, answered: 20,
});
const email = (parentId: string, kind: RawEmail["kind"], at: string, status: RawEmail["status"] = "sent"): RawEmail => ({
  id: `${parentId}-${kind}-${at}`, created_at: at, parent_id: parentId, child_id: null, assessment_id: null, kind, status, attempts: 1, sent_at: status === "sent" ? at : null, error: null, clicks: 0, first_clicked_at: null,
});
const kpi = (r: DashboardRows, range: RangeKey, now: string, key: string) => {
  const { value, prev, spark } = buildDashboard(r, range, new Date(now)).kpis.find((k) => k.key === key)!;
  return { value, prev, spark };
};

describe("events on each Pacific day", () => {
  it.each([
    {
      name: "the 25-hour day when clocks went back", now: "2025-11-03T20:00:00Z", range: "7d" as const,
      times: [
        "2025-10-21T06:59:59Z", "2025-10-27T20:00:00Z", "2025-10-28T06:59:59.999Z", "2025-10-28T07:00:00Z", "2025-11-02T06:59:59Z",
        "2025-11-02T07:00:00Z", "2025-11-03T07:59:59Z", "2025-11-03T08:00:00Z", "2025-11-03T20:00:00.001Z",
      ],
      expected: { value: 5, prev: 1, spark: [1, 0, 0, 0, 1, 2, 2] },
    },
    {
      name: "the 23-hour day when clocks went forward", now: "2026-03-09T19:00:00Z", range: "today" as const,
      times: ["2026-03-08T07:59:59Z", "2026-03-08T08:00:00Z", "2026-03-09T06:59:59Z", "2026-03-09T07:00:00Z"],
      expected: { value: 1, prev: 1, spark: [0, 0, 0, 0, 1, 2, 1] },
    },
    {
      name: "November 2026, when British Columbia keeps its clocks", now: "2026-11-02T08:00:00Z", range: "7d" as const,
      times: ["2026-11-02T06:59:59+00:00", "2026-11-02T00:00:00-07:00"],
      expected: { value: 2, prev: 0, spark: [0, 0, 0, 0, 0, 1, 1] },
    },
    {
      name: "the end of the year", now: "2027-01-01T07:30:00Z", range: "7d" as const,
      times: ["2027-01-01T06:59:59Z", "2027-01-01T07:00:00Z"],
      expected: { value: 2, prev: 0, spark: [0, 0, 0, 0, 0, 1, 1] },
    },
  ])("counts $name", ({ now, range, times, expected }) => {
    expect(kpi(rows({ parents: times.map((t) => parent(t)) }), range, now, "accounts")).toEqual(expected);
  });

  it("fills the all-time chart, the finish rate and the email count from the same days", () => {
    const r = rows({
      parents: [parent("2026-12-08T20:00:00Z", "a"), parent("2026-12-20T20:00:00Z", "quiet")],
      tests: [
        test("a", "2026-12-09T20:00:00Z", "2026-12-10T20:00:00Z"), test("a", "2026-12-09T21:00:00Z", null), test("a", "2026-12-09T22:00:00Z", null),
        test("a", "2026-12-24T07:00:00Z", "2026-12-24T08:00:00Z"),
      ],
      emails: [
        email("a", "start", "2026-12-10T06:59:59Z"), email("a", "maya_weekly", "2026-12-10T07:00:00Z"), email("a", "continue", "2026-12-11T20:00:00Z", "failed"),
        email("a", "maya_unsubscribe", "2026-12-12T20:00:00Z"),
      ],
    });
    const now = "2026-12-24T20:00:00Z";
    const d = buildDashboard(r, "all", new Date(now));
    expect(d.days).toHaveLength(17);
    expect(d.series.filter((s) => s.accounts + s.started + s.finished + s.cards + s.emails > 0)).toEqual([
      { day: "2026-12-08", accounts: 1, started: 0, finished: 0, cards: 0, emails: 0 },
      { day: "2026-12-09", accounts: 0, started: 3, finished: 0, cards: 0, emails: 1 },
      { day: "2026-12-10", accounts: 0, started: 0, finished: 1, cards: 0, emails: 1 },
      { day: "2026-12-20", accounts: 1, started: 0, finished: 0, cards: 0, emails: 0 },
      { day: "2026-12-24", accounts: 0, started: 1, finished: 1, cards: 0, emails: 0 },
    ]);
    expect(kpi(r, "all", now, "completion")).toEqual({ value: 50, prev: null, spark: [0, 33, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100] });
    expect(kpi(r, "today", now, "completion")).toEqual({ value: 100, prev: 0, spark: [0, 0, 0, 0, 0, 0, 100] });
    expect(kpi(r, "all", now, "emails").value).toBe(2);
  });

  it("shows zeros when there is nothing yet", () => {
    const d = buildDashboard(rows(), "all", new Date("2026-12-24T20:00:00Z"));
    expect(d.series).toHaveLength(14);
    expect(d.kpis.map((k) => k.value)).toEqual(d.kpis.map(() => 0));
    expect(d.kpis.flatMap((k) => k.spark).every((n) => n === 0)).toBe(true);
  });
});

describe("work per event", () => {
  beforeEach(() => { vi.mocked(localDay).mockClear(); });
  const start = Date.parse("2026-06-01T20:00:00Z");
  const day = (n: number) => new Date(start + n * 86_400_000).toISOString();
  const now = new Date(day(200));

  it("finds the day of each time once, however many days are shown", () => {
    const times = Array.from({ length: 40 }, (_, i) => day(i * 4));
    buildDashboard(rows({ parents: times.map((t) => parent(t)), tests: times.map((t) => test(t, t, t)) }), "all", now);
    const read = vi.mocked(localDay).mock.calls.map(([at]) => at).filter((at) => times.includes(at as string));
    expect(read.length).toBeLessThanOrEqual(times.length + 1);
  });

  it("does not read every family's rows again for each family", () => {
    let reads = 0;
    const parents = Array.from({ length: 50 }, (_, i) => parent(day(i), `p${i}`));
    const emails = parents.map((p) => Object.defineProperty(email(p.id, "start", p.created_at), "parent_id", { get: () => (reads++, p.id) }));
    const d = buildDashboard(rows({ parents, emails }), "7d", now);
    expect(d.families.every((f) => f.emails.length === 1)).toBe(true);
    expect(reads).toBe(emails.length);
  });
});
