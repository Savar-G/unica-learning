import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

const f = vi.hoisted(() => ({ access: vi.fn(), crops: vi.fn(), photoCheck: vi.fn(), monitor: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/product-monitoring", () => ({ monitorProduct: f.monitor }));
vi.mock("@/lib/scan-marking-access", () => ({ scanChecksAccess: f.access }));
vi.mock("@/lib/scan-crops-store", () => ({ scanCropStore: () => ({}) }));
vi.mock("@/lib/scan-photo-check-start", () => ({ startPhotoCheck: f.photoCheck }));
vi.mock("@/lib/scan-crops", async (actual) => ({ ...await actual<typeof import("@/lib/scan-crops")>(), runScanCrops: f.crops }));
import { recoverRefusedScans } from "./scan-recovery";

const NOW = Date.parse("2026-12-30T12:00:00Z"), PARENT = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, "0")}`;
const refused = (n: number, change = {}) => ({
  photo_id: id(n), parent_id: PARENT, state: "refused", attempts: 1, reason: "retake", retakeCause: "unknown", qrRead: 2, qrPatches: 44,
  scan_photos: { child_id: `child-${n}` }, ...change,
});
const interrupted = (n: number, attempts: number) => refused(n, { state: "running", attempts, reason: null, retakeCause: null, qrRead: null, qrPatches: null });

function database(rows: ReturnType<typeof refused>[], holds: { deleting?: string; reviews?: { retake_hint: string | null; scan_photos: { retake_of: string | null } }[] } = {}) {
  const requests: { path: string; method?: string; filters: [string, string][] }[] = [];
  const db = createClient<Database>("https://scan.example.test", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/child_deletions")) return Response.json(url.searchParams.get("child_id") === `eq.${holds.deleting}` ? [{ child_id: holds.deleting }] : []);
      if (url.pathname.endsWith("/scan_manual_reviews")) return Response.json(holds.reviews ?? []);
      const after = url.searchParams.get("photo_id")!.slice(3);
      requests.push({ path: url.pathname, method: init?.method, filters: [...url.searchParams].filter(([key]) => key !== "select") });
      return Response.json(rows.filter((row) => row.photo_id > after).slice(0, 2));
    } },
  });
  return { db, requests };
}
const checked = () => f.crops.mock.calls.map(([, ref]) => ref.photo);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.resetAllMocks();
  f.access.mockResolvedValue(true);
  f.crops.mockResolvedValue({ status: "ready", original: true });
});
afterEach(() => vi.useRealTimers());

it("reads only finished or abandoned checks of active, saved, unsent photos that are not waiting to send", async () => {
  const { db, requests } = database([refused(1)]);
  await recoverRefusedScans(db, NOW + 1000);
  const now = new Date(NOW).toISOString();
  expect(requests[0]).toEqual({ path: "/rest/v1/scan_calibrations", method: "GET", filters: [
    ["state", "in.(refused,running)"], ["finished_at", "not.is.null"], ["lease_until", `lt.${now}`],
    ["scan_photos.state", "eq.saved"], ["scan_photos.sent_at", "is.null"], ["scan_photos.send_after", "is.null"], ["scan_photos.expires_at", `gt.${now}`],
    ["photo_id", "gt.00000000-0000-0000-0000-000000000000"], ["order", "photo_id.asc"], ["limit", "200"],
  ] });
  expect(requests.map((r) => r.method)).toEqual(["GET", "GET"]);
});

it("rechecks identified retakes and interrupted rechecks across reads, leaving other refusals and used-up attempts alone", async () => {
  const { db } = database([
    refused(1), refused(2, { retakeCause: "clipped" }), refused(3, { qrRead: 1 }), refused(4, { qrPatches: 19 }),
    refused(5, { reason: "failed" }), interrupted(6, 2), interrupted(7, 3), refused(8),
  ]);
  await recoverRefusedScans(db, NOW + 1000);
  expect(checked()).toEqual([id(1), id(6), id(8)]);
  expect(f.photoCheck.mock.calls.map((call) => call[2])).toEqual([id(1), id(6), id(8)]);
});

it("skips a closed child, and a failed or busy photo does not stop the rest", async () => {
  const { db } = database([refused(1), refused(2), refused(3), refused(4)]);
  f.access.mockImplementation(async (_db, _parent, _env, scope) => scope.child !== "child-1");
  f.crops.mockRejectedValueOnce(new Error("storage")).mockResolvedValueOnce({ status: "busy" });
  await recoverRefusedScans(db, NOW + 1000);
  expect(checked()).toEqual([id(2), id(3), id(4)]);
  expect(f.photoCheck.mock.calls.map((call) => call[2])).toEqual([id(4)]);
  expect(f.monitor).toHaveBeenCalledExactlyOnceWith("scan.recovery_failed", { photoId: id(2), step: "check" });
});

it("leaves a child being deleted and a page whose newer photo is with the team", async () => {
  const { db } = database([refused(1), refused(2), refused(3), refused(4)], {
    deleting: "child-1", reviews: [{ retake_hint: id(2), scan_photos: { retake_of: null } }, { retake_hint: null, scan_photos: { retake_of: id(3) } }],
  });
  await recoverRefusedScans(db, NOW + 1000);
  expect(checked()).toEqual([id(4)]);
  expect(f.monitor).not.toHaveBeenCalled();
});

it.each(["access check", "photo check"])("starts no photo once a slow %s uses up its time", async (slow) => {
  const { db } = database([refused(1), refused(2)]);
  if (slow === "access check") f.access.mockImplementation(async () => { vi.setSystemTime(NOW + 1000); return true; });
  f.crops.mockImplementation(async () => { vi.setSystemTime(NOW + 1000); return { status: "ready" }; });
  await recoverRefusedScans(db, NOW + 1000);
  expect(checked()).toEqual(slow === "access check" ? [] : [id(1)]);
});
