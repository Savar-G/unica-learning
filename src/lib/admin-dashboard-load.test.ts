import { beforeEach, expect, it, vi } from "vitest";
import ParentsPage from "@/app/(product)/admin/parents/page";
import { loadDashboard } from "@/lib/admin-dashboard-load";
import { demoRows } from "@/lib/admin-demo";
import * as store from "@/lib/admin-store";

vi.mock("server-only", () => ({}));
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

it("reads test progress only for the families page or an open family drawer", async () => {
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

  await ParentsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
  expect(read).toHaveBeenCalledTimes(3);
});
