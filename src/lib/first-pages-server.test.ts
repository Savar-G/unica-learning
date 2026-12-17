import { beforeEach, expect, it, vi } from "vitest";
import { lowerTablesClient, testOf, FROZEN_LEVELS, type LowerTables } from "./lower-placement.fixture";

// UNI-383: the first pages of Workbook 1 are Level 3 pages, so a child placed in Level 2 gets none, from the report job or from staff.
vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, queue: vi.fn() }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => h.db }));
vi.mock("@/lib/first-pages-store", () => ({ queueFirstPages: h.queue, firstPagesCandidates: vi.fn(), firstPagesOfChild: vi.fn() }));
vi.mock("@/lib/workbook-ai", () => ({ workbookRunner: () => "mac" }));
const { queueFirstPagesNow } = await import("./first-pages-server");

const world = (start: string, over: Partial<LowerTables> = {}) => lowerTablesClient({ ...over, tables: {
  assessments: [{ id: "test-1", child_id: "child-1" }], assessment_v2_attempts: [testOf("child-1", start, "2026-12-01")], bank_levels: FROZEN_LEVELS,
} });
beforeEach(() => {
  h.queue.mockReset().mockResolvedValue({ status: "queued", id: "set-1" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("queues nothing for a child placed in Level 2, and says why", async () => {
  h.db = world("2-7");
  expect(await queueFirstPagesNow("test-1", "https://unica.test", "admin")).toEqual({ status: "refused", reason: "This child was placed in Level 2. Level 2 workbooks aren't ready yet" });
  expect(h.queue).not.toHaveBeenCalled();
});

it.each(["assessments", "assessment_v2_attempts"])("queues nothing when %s cannot be read", async (table) => {
  h.db = world("3-4", { fail: [table] });
  await queueFirstPagesNow("test-1", "https://unica.test", "admin");
  expect(h.queue).not.toHaveBeenCalled();
});

it("queues them as before for a child placed in Level 3", async () => {
  h.db = world("3-4");
  expect(await queueFirstPagesNow("test-1", "https://unica.test", "admin")).toEqual({ status: "queued", id: "set-1" });
  expect(h.queue).toHaveBeenCalledOnce();
});
