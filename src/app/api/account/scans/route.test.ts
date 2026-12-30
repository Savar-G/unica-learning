import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const CHILD = "22222222-2222-4222-8222-222222222222", OTHER_CHILD = "33333333-3333-4333-8333-333333333333";
const f = vi.hoisted(() => ({ marked: false, plan: { open: true, reason: "open" } as { open: boolean; reason: string }, asked: [] as unknown[] }));
vi.mock("@/lib/scan-pages-access", () => ({ markedFamily: async () => f.marked }));
vi.mock("@/lib/scan-marking-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scan-marking-access")>();
  const gate = async (input: { parentId: string; childId: string }) => {
    f.asked.push(input);
    return input.childId === "22222222-2222-4222-8222-222222222222" ? f.plan as never : { open: false, reason: "no_plan" } as const;
  };
  return { ...actual, scanChecksAccess: (...args: Parameters<typeof actual.scanChecksAccess>) => actual.scanChecksAccess(args[0], args[1], args[2], args[3], gate) };
});
vi.mock("@/lib/scan-marking-server", () => ({ markingAccess: async () => false }));
const due = vi.hoisted(() => ({ asked: [] as unknown[], sent: [] as { parent: string; byChild: { child: string; sent: string[] }[] }[], order: [] as string[] }));
vi.mock("@/lib/scan-send", () => ({ sendDuePhotos: async (_db: unknown, o: unknown) => { due.asked.push(o); due.order.push("due"); return due.sent; } }));
vi.mock("@/lib/scan-send-marking", () => ({ sendMarkingStart: async (_db: unknown, _p: string, _c: string, sent: string[]) => sent, markSentPhotos: async () => ({}) }));
const later = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", () => ({ after: (task: () => unknown) => { later.push(task); } }));
vi.mock("@/lib/scan-stack-server", () => ({ readScanStack: async (_db: unknown, _parent: string, _child: string, checks: boolean) => { due.order.push("stack"); return { photos: [], pages: [], scanned: ["old"], echoed: checks }; }, withSavedPhotos: async (_db: unknown, _parent: string, offers: unknown[]) => offers, withTeamPages: async (_db: unknown, parent: string, scanned: string[], offers: { photo_id: string }[]) => [parent, ...scanned, ...offers.map((o) => o.photo_id)] }));
const reviewOffers = vi.hoisted(() => vi.fn());
const children = { rpc: reviewOffers, from: (table: string) => ({ select: () => ({ eq: (_c: string, id: string) => ({ eq: (_p: string, owner: string) => ({
  maybeSingle: async () => ({ data: table === "children" && owner === "family" && id === "22222222-2222-4222-8222-222222222222" ? { id } : null, error: null }),
}) }) }) }) };
vi.mock("@/lib/scan-photo-server", () => ({
  scanJson: (data: unknown, status = 200) => Response.json(data, { status }),
  scanSession: async () => ({ childOpen: async () => true, parent: "family", admin: children }),
}));
import { GET, POST } from "./route";

const stack = async (child = CHILD) => (await GET(new Request(`https://unicalearning.com/api/account/scans?child=${child}`))).json();
const admit = () => POST(new Request("https://unicalearning.com/api/account/scans", {
  method: "POST", headers: { Origin: "https://unicalearning.com" },
  body: JSON.stringify({ child: CHILD, id: OTHER_CHILD, bytes: 500 }),
}));

beforeEach(() => { Object.assign(f, { marked: false, plan: { open: true, reason: "open" }, asked: [] }); Object.assign(due, { asked: [], sent: [], order: [] }); later.length = 0; vi.stubEnv("SCAN_MARKING_ENABLED", "families"); });
afterEach(() => { reviewOffers.mockReset(); vi.unstubAllEnvs(); });

it.each(["size", "frequency", "daily", "quota", "busy", "page", "unknown"])("reports a refused reservation without needing a photo row: %s", async status => {
  vi.stubEnv("VERCEL_ENV", "production");
  reviewOffers.mockResolvedValueOnce({ data: status }).mockResolvedValueOnce({ error: null });
  expect((await admit()).status).toBe(429);
  expect(reviewOffers).toHaveBeenCalledTimes(1);
  await later[0]();
  expect(reviewOffers).toHaveBeenLastCalledWith("queue_scan_obstacle", {
    p_parent: "family", p_child: CHILD, p_reason: status === "page" ? "unmatched" : status === "unknown" ? "admission" : status,
  });
});

it("does not queue a Slack message for preview uploads", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  reviewOffers.mockResolvedValueOnce({ data: "busy" });
  expect((await admit()).status).toBe(429);
  expect(later).toHaveLength(0);
});

it.each(["open", "ending_until_end"])("families mode gives a real family the checks while the child's plan is %s", async (reason) => {
  f.plan = { open: true, reason };
  expect(await stack()).toMatchObject({ checks: true, echoed: true });
});

it.each(["no_plan", "ended", "payment_failed", "paused", "unknown", "read_failed"])("families mode gives no checks when the plan answer is %s", async (reason) => {
  f.plan = { open: false, reason };
  expect(await stack()).toMatchObject({ checks: false, echoed: false });
});

it("families mode gives no checks for another family's child", async () => {
  expect(await stack(OTHER_CHILD)).toMatchObject({ checks: false, echoed: false });
});

it.each(["test-only", "off"])("with switch %s the checks are unchanged: test families and admins only", async (flag) => {
  vi.stubEnv("SCAN_MARKING_ENABLED", flag);
  expect(await stack()).toMatchObject({ checks: false });
  f.marked = true;
  expect(await stack()).toMatchObject({ checks: true });
  expect(f.asked).toEqual([]);
});

it("the first load sends the family's pages whose Undo passed while nobody was here, before it reads the stack (#3)", async () => {
  due.sent = [{ parent: "family", byChild: [{ child: CHILD, sent: ["a"] }] }];
  await (await GET(new Request(`https://unicalearning.com/api/account/scans?child=${CHILD}&due=1`))).json();
  expect(due.asked).toEqual([{ parent: "family" }]);
  expect(due.order).toEqual(["due", "stack"]);
  expect(later).toHaveLength(1);
  await stack();
  expect(due.asked).toHaveLength(1);
});

it("returns a retryable response when the manual-review lookup fails", async () => {
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  reviewOffers.mockResolvedValue({ data: null, error: { code: "XX000" } });

  const response = await GET(new Request(`https://unicalearning.com/api/account/scans?child=${CHILD}`));

  expect(reviewOffers).toHaveBeenCalledWith("scan_review_offers", { p_parent: "family", p_child: CHILD });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "unavailable" });
});

it("loads the stack without querying manual-review offers when the flag is off", async () => {
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "");
  expect(await stack()).toMatchObject({ photos: [] });
  expect(reviewOffers).not.toHaveBeenCalled();
});

it("counts the pages our team holds among the family's scanned pages", async () => {
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  reviewOffers.mockResolvedValue({ data: [{ photo_id: "asked", page_number: 7, requested: true, placed: false }], error: null });
  expect(await stack()).toMatchObject({ scanned: ["family", "old", "asked"] });
});
