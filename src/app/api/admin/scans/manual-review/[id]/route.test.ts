import sharp from "sharp";
import { setProductObserver } from "@/lib/product-monitoring";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() } }));
const deps = vi.hoisted(() => ({
  access: vi.fn(), contract: vi.fn(), session: vi.fn(), clean: vi.fn(), crops: vi.fn(), mark: vi.fn(), after: vi.fn(),
}));
vi.mock("@/lib/scan-marking-access", () => ({ scanChecksDecision: deps.access }));
vi.mock("@/lib/workbook-print-contract", () => ({ storedScanPrintContract: deps.contract }));
vi.mock("@/lib/admin-store", () => ({ adminSession: deps.session }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => db }));
vi.mock("@/lib/scan-photo-server", () => ({ cleanupScanPhoto: deps.clean, SCAN_BUCKET: "scan-photos", scanPath: vi.fn() }));
vi.mock("@/lib/scan-crops", () => ({ runScanCrops: deps.crops }));
vi.mock("@/lib/scan-crops-store", () => ({ scanCropStore: () => ({}) }));
vi.mock("@/lib/scan-send-marking", () => ({ markSentPhotos: deps.mark }));
vi.mock("next/server", () => ({ after: deps.after }));
import { GET, POST } from "./route";

const id = "00000000-0000-4000-8000-000000000001";
const base = "http://localhost";
const placed = { parent_id: "family", child_id: "child", old_photo_id: null, already_sent: false };
const post = (action = "", origin = base) => POST(new Request(base + "/api/admin/scans/manual-review/" + id + action, {
  method: "POST", headers: { origin }, body: new URLSearchParams({ book: "1", page: "2" }),
}), { params: Promise.resolve({ id }) });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  deps.access.mockResolvedValue({ open: true });
  deps.contract.mockReturnValue({});
  db.from.mockImplementation(table => {
    const data = table === "scan_photos" ? placed : { workbooks: { printed_revision: "r" }, image_path: "image", qr_token: "qr" };
    return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data }) };
  });
  deps.session.mockResolvedValue({ userId: "staff" });
});
afterEach(() => { setProductObserver(null); vi.unstubAllEnvs(); });

it("requires a same-origin admin session and the enabled switch", async () => {
  expect((await post("", "http://elsewhere")).status).toBe(403);
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "");
  expect((await post()).status).toBe(404);
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  deps.session.mockResolvedValue(null);
  expect((await post("?action=dismiss")).status).toBe(404);
  expect(db.rpc).not.toHaveBeenCalled();
});

it("confirms dismissal only after the photo and its derivatives are removed", async () => {
  db.rpc.mockResolvedValue({ data: "family" });
  deps.clean.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await post("?action=dismiss")).status).toBe(503);
  expect((await post("?action=dismiss")).status).toBe(303);
  expect(db.rpc).toHaveBeenCalledWith("dismiss_scan_manual_review", { p_id: id, p_actor: "staff" });
  expect(deps.clean).toHaveBeenCalledWith(db, "family", id);
  expect(deps.mark).not.toHaveBeenCalled();
});

it("checks the placed page, sends that photo alone, and starts marking once across a retry", async () => {
  db.rpc.mockResolvedValueOnce({ data: [placed] }).mockResolvedValueOnce({ data: [id] })
    .mockResolvedValueOnce({ data: [{ ...placed, already_sent: true }] });
  deps.crops.mockResolvedValue({ status: "ready" });
  deps.mark.mockResolvedValue({});
  expect((await post()).status).toBe(303);
  expect(db.rpc).toHaveBeenCalledWith("place_review_on_page", { p_id: id, p_actor: "staff", p_book: 1, p_page: 2 });
  expect(db.rpc).toHaveBeenCalledWith("send_scan_photos", { p_parent: "family", p_child: "child", p_ids: [id] });
  expect((await post()).status).toBe(303);
  expect(deps.after).toHaveBeenCalledTimes(1);
  await deps.after.mock.calls[0][0]();
  expect(deps.mark).toHaveBeenCalledWith("family", [id], expect.any(Number));
});

it("leaves unsupported pages and closed plans unplaced", async () => {
  deps.access.mockResolvedValueOnce({ open: false, reason: "off" });
  expect((await post()).status).toBe(403);
  expect(deps.access).toHaveBeenCalledWith(db, "family", process.env, { child: "child" });
  deps.contract.mockReturnValueOnce(null).mockReturnValueOnce("unsupported");
  expect((await post()).status).toBe(409);
  expect((await post()).status).toBe(409);
  expect(db.rpc).not.toHaveBeenCalled();
  expect(deps.crops).not.toHaveBeenCalled();
});

it("keeps an incomplete sheet check out of marking", async () => {
  const observe = vi.fn(); setProductObserver(observe);
  db.rpc.mockResolvedValue({ data: [placed] });
  deps.crops.mockResolvedValue({ status: "busy" });
  expect((await post()).status).toBe(503);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(deps.after).not.toHaveBeenCalled();
  expect(observe).toHaveBeenCalledWith({ code: "scan.check_failed", attributes: { photoId: id } });
});

it("distinguishes a failed placement from a placed page that could not be sent", async () => {
  const observe = vi.fn(); setProductObserver(observe);
  db.rpc.mockResolvedValueOnce({ error: { message: "PRIVATE" } })
    .mockResolvedValueOnce({ data: [placed] }).mockResolvedValueOnce({ data: [] });
  deps.crops.mockResolvedValue({ status: "ready" });
  expect((await post()).status).toBe(503);
  expect((await post()).status).toBe(503);
  expect(observe.mock.calls).toEqual([
    [{ code: "scan.review_failed", attributes: { photoId: id } }],
    [{ code: "scan.send_failed", attributes: { photoId: id } }],
  ]);
});

it("serves a bounded private thumbnail while preserving the original on request", async () => {
  const bytes = await sharp({ create: { width: 1440, height: 960, channels: 3, background: "white" } }).jpeg().toBuffer();
  const data = new Blob([new Uint8Array(bytes)]);
  db.storage.from.mockReturnValue({ download: async () => ({ data }) });
  db.rpc.mockResolvedValue({ data: [placed] });
  const get = (query: string) => GET(new Request(base + "/" + id + query), { params: Promise.resolve({ id }) });
  const preview = await get("?size=thumbnail");
  expect(preview.headers.get("cache-control")).toBe("private, no-store");
  expect(await sharp(await preview.arrayBuffer()).metadata()).toMatchObject({ width: 720, height: 480 });
  expect(Buffer.from(await (await get("")).arrayBuffer())).toEqual(bytes);
  db.rpc.mockResolvedValueOnce({ data: [placed] }).mockResolvedValueOnce({ data: [] });
  expect((await get("?size=thumbnail")).status).toBe(404);
});
