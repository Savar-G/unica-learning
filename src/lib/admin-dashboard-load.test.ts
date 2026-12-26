import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import ParentsPage from "@/app/(product)/admin/parents/page";
import { loadDashboard } from "@/lib/admin-dashboard-load";
import { demoRows } from "@/lib/admin-demo";
import { BOARD_COLUMN_MAX } from "@/lib/admin-families-board";
import * as store from "@/lib/admin-store";

vi.mock("server-only", () => ({}));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: unknown }) => children }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin", useRouter: () => ({}), notFound: () => { throw new Error("404"); } }));

const rows = demoRows(new Date());
const open = rows.tests.find((t) => t.status === "in_progress")!;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(store, "requireAdmin").mockResolvedValue({ email: "admin@example.invalid" } as store.AdminSession);
  vi.spyOn(store, "dashboardRows").mockResolvedValue(rows);
});

const parentsPage = async (query: Record<string, string>) => renderToStaticMarkup(
  await ParentsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) }),
);

it("reads progress on request, for an open family drawer and for visible cards", async () => {
  const read = vi.spyOn(store, "progressRows").mockResolvedValue(new Map([[open.id, {
    status: "in_progress", route: null, lengths: { stage1: 20, up: 10, stay: 10, down: 10 }, answered: 3, nextPrompt: null, lastShown: null,
    startedAt: open.started_at, lastAnswerAt: null, completedAt: null, resumeUntil: new Date(Date.now() + 3_600_000).toISOString(),
    breakStartedAt: null, breakEndedAt: null, factsStartedAt: null, factsAnswered: 0, factsTried: 0, factsDrawn: 0,
  }]]));

  expect((await loadDashboard({})).progress.tests).toEqual({});
  expect(read).not.toHaveBeenCalled();

  for (const load of [loadDashboard({}, { progress: true }), loadDashboard({ family: open.parent_id })]) {
    expect((await load).progress.tests[open.id]).toMatchObject({ answered: 3, open: true });
  }
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[0][1]).toContain(open.id);

  expect(await parentsPage({})).toContain("Next question: 4 of 30");
  expect(read).toHaveBeenCalledTimes(3);
});

it("skips progress for list filters and empty searches but still checks access and loads the drawer", async () => {
  const read = vi.spyOn(store, "progressRows").mockRejectedValue(new Error("progress unavailable"));
  const list = await parentsPage({ view: "list", stage: "testing" });
  expect(list).toContain(`href="/admin/parents/${open.parent_id}"`);
  expect(list).toContain("Every stage");
  expect(await parentsPage({ q: "missing@example.invalid" })).toContain("No family matches");
  expect(read).not.toHaveBeenCalled();
  expect(store.requireAdmin).toHaveBeenCalledTimes(2);
  await expect(parentsPage({ view: "list", family: open.parent_id })).rejects.toThrow("progress unavailable");
  await expect(parentsPage({})).rejects.toThrow("progress unavailable");
});

it("limits each column before reading progress and keeps the global cap when searching", async () => {
  const now = Date.now();
  const parents = Array.from({ length: store.PROGRESS_MAX + 1 }, (_, i) => ({
    ...rows.parents[0], id: `p${i}`, email: `family${i}@example.invalid`, created_at: new Date(now - i * 60_000).toISOString(),
  }));
  const tests = parents.map((p) => ({ ...open, id: `t-${p.id}`, parent_id: p.id, started_at: p.created_at, last_answer_at: p.created_at }));
  const sibling = { ...tests[0], id: "sibling", child_id: "other-child" };
  vi.mocked(store.dashboardRows).mockResolvedValue({ ...rows, parents, tests: [...tests, sibling] });
  const read = vi.spyOn(store, "progressRows").mockResolvedValue(new Map());
  const board = await parentsPage({});
  expect(board).toContain(`Show all ${parents.length}`);
  expect(board).not.toContain(`href="/admin/parents/p${BOARD_COLUMN_MAX}"`);
  expect(read.mock.calls[0][1]).toEqual([tests[0].id, sibling.id, ...tests.slice(1, BOARD_COLUMN_MAX).map((t) => t.id)]);

  const hidden = parents[BOARD_COLUMN_MAX];
  expect(await parentsPage({ q: hidden.email })).toContain(`href="/admin/parents/${hidden.id}"`);
  expect(read.mock.calls[1][1]).toEqual([tests[BOARD_COLUMN_MAX].id]);
  expect(await parentsPage({ q: parents[store.PROGRESS_MAX].email })).toContain("answers so far.");
  expect(read).toHaveBeenCalledTimes(2);
});
