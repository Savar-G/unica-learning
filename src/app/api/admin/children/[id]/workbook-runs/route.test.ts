import { afterEach, beforeEach, expect, it, vi } from "vitest";

// "Prepare next workbook": the v1 run, and the next v2 book of a test family while WORKBOOK_V2_NEXT_BOOK is on (UNI-260).
const h = vi.hoisted(() => ({ start: vi.fn(), route: vi.fn(), v2: vi.fn(), handles: vi.fn(), make: vi.fn(), lower: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: h.lower }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (load) => ({ ...await load<typeof import("next/server")>(), after: () => {} }));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => ({ db: "admin-db", userId: "admin", email: "admin@example.invalid" }) }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => "service-db" }));
vi.mock("@/lib/workbook-ai", () => ({ workbookRunner: () => "mac" }));
vi.mock("@/lib/workbook-job", () => ({ startWorkbookRun: h.start }));
vi.mock("@/lib/workbook-job-store", () => ({ workbookRunStore: () => "run-store", routeWorkbookRun: h.route }));
vi.mock("@/lib/workbook-job-server", () => ({ runWorkbookJobNow: vi.fn() }));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ v2NextBookServer: () => h.v2() }));
import { POST } from "./route";

const CHILD = "22222222-2222-4222-8222-222222222222";
const BOOK = "88888888-8888-4888-8888-888888888888";
const post = () => POST(new Request(`https://test.invalid/api/admin/children/${CHILD}/workbook-runs`, { method: "POST", headers: { origin: "https://test.invalid" } }),
  { params: Promise.resolve({ id: CHILD }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.lower.mockReset().mockResolvedValue(null);
  h.start.mockResolvedValue({ status: "started", runId: "run-1" });
  h.v2.mockReturnValue({ handles: h.handles, make: h.make });
  h.make.mockResolvedValue({ status: "published", requestKey: "k", workbookIds: [BOOK], notice: "none" });
});
afterEach(() => { vi.unstubAllEnvs(); });

it("starts the v1 run, and loads no v2 code, while the switch is off", async () => {
  const res = await post();
  expect(await res.json()).toEqual({ ok: true, runId: "run-1", runner: "mac" });
  expect(h.v2).not.toHaveBeenCalled();
  expect(h.start).toHaveBeenCalledTimes(1);
});

it("makes the next v2 book for a test family while the switch is on, and opens the book, not a run", async () => {
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
  h.handles.mockResolvedValue(true);
  const res = await post();
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ ok: true, generator: "v2", status: "published", workbookId: BOOK, workbookIds: [BOOK] });
  expect(h.make).toHaveBeenCalledWith(CHILD);
  expect(h.start).not.toHaveBeenCalled();
});

it("keeps the v1 run for a family that is not a test family while the switch is on", async () => {
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
  h.handles.mockResolvedValue(false);
  expect(await (await post()).json()).toMatchObject({ ok: true, runId: "run-1" });
  expect(h.make).not.toHaveBeenCalled();
});

it("answers a refused v2 book in plain words, and starts no v1 run for it", async () => {
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
  h.handles.mockResolvedValue(true);
  h.make.mockResolvedValue({ status: "refused", reason: "newer-book", problems: ["Workbook 3"] });
  const res = await post();
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ ok: false, generator: "v2", reason: "newer-book" });
  expect(h.start).not.toHaveBeenCalled();
});

// UNI-260 review: a test child with no level in the bank (and no reserved book) is not in the v2 program: the button
// starts the v1 run, as with the switch off. A seeded child with a v2 fault is still refused, never sent to v1.
it.each([
  ["an unseeded test child", { status: "refused", reason: "not-enrolled", problems: [] }, 200, { ok: true, runId: "run-1", runner: "mac" }, 1],
  ["a seeded test child with several open levels", { status: "refused", reason: "several-levels", problems: [] }, 409, { ok: false, generator: "v2", reason: "several-levels" }, 0],
  ["a seeded test child whose level has no live snapshot", { status: "refused", reason: "no-live-snapshot", problems: [] }, 409, { ok: false, generator: "v2", reason: "no-live-snapshot" }, 0],
] as const)("answers %s while the switch is on", async (_, made, status, body, v1Runs) => {
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
  h.handles.mockResolvedValue(true);
  h.make.mockResolvedValue(made);
  const res = await post();
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject(body);
  expect(h.start).toHaveBeenCalledTimes(v1Runs);
});

// UNI-383: the older run makes no book below Level 3, so it is never the way round the refusal.
it.each(["", "test-only"])("starts no run for a child placed in Level 2, with the v2 switch %j", async (value) => {
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", value);
  h.handles.mockResolvedValue(false);
  h.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
  const res = await post();
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ ok: false, reason: "placed-lower", error: "This child was placed in Level 2. Level 2 workbooks aren't ready yet." });
  expect(h.lower).toHaveBeenCalledWith("service-db", CHILD);
  expect(h.start).not.toHaveBeenCalled();
});

it("starts no run when the newest test cannot be read", async () => {
  h.lower.mockRejectedValue(new Error("down"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await post()).status).toBeGreaterThanOrEqual(500);
  expect(h.start).not.toHaveBeenCalled();
});
