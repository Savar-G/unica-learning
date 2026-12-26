import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notFound } from "next/navigation";
import sharp from "sharp";
vi.mock("server-only", () => ({}));
const fake = vi.hoisted(() => ({ active: true, signedIn: true, frozen: false, delivered: false, revokeOnDownload: false, photo: new Blob(["private bytes"], { type: "image/jpeg" }) }));
const dispatch = vi.hoisted(() => vi.fn(() => { throw new Error("AI must not run in S1"); }));
vi.mock("@/lib/ai-client", () => ({ aiClient: dispatch }));
vi.mock("@/lib/scan-photo-server", () => ({
  SCAN_HEADERS: { "Cache-Control": "private, no-store, max-age=0" },
  SCAN_BUCKET: "scan-photos",
  scanPath: () => "family/revision/photo.jpg",
  scanJson: (data: unknown, status = 200) => Response.json(data, { status }),
  scanSession: async () => {
    if (!fake.signedIn) notFound();
    const photo = () => fake.active ? { id: "00000000-0000-4000-8000-000000000001", parent_id: "family", state: "saved", created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString() } : null;
    return {
      parent: "family",
      active: async () => fake.signedIn,
      photoOpen: async () => true,
      db: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: photo() }) }) }) }), auth: { getUser: async () => ({ data: { user: { id: "family" } } }) } },
      admin: {
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { deletion_requested_at: fake.frozen ? new Date().toISOString() : null } }) }) }) }),
        storage: { from: () => ({ download: async () => { fake.delivered = true; if (fake.revokeOnDownload) fake.signedIn = false; return { data: fake.photo }; } }) },
      },
    };
  },
}));
import { GET } from "./route";

const request = (query = "") => GET(new Request(`https://unicalearning.com/api/account/scans/00000000-0000-4000-8000-000000000001/image${query}`), { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" }) });
describe("authenticated scan image delivery", () => {
  beforeEach(() => { fake.active = true; fake.signedIn = true; fake.frozen = false; fake.delivered = false; fake.revokeOnDownload = false; fake.photo = new Blob(["private bytes"], { type: "image/jpeg" }); dispatch.mockClear(); vi.stubEnv("OPENROUTER_API_KEY", "synthetic-configured-key"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  it.each(["", "?size=thumb"])("refuses delivery when the session is revoked during the Storage read %s", async (query) => {
    fake.revokeOnDownload = true;
    fake.photo = new Blob([new Uint8Array(await sharp({ create: { width: 600, height: 800, channels: 3, background: "#ffffff" } }).jpeg().toBuffer())]);
    expect((await request(query)).status).toBe(404);
    expect(fake.delivered).toBe(true);
  });
  it("returns bytes privately and does not dispatch AI with a configured key", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(await response.text()).toBe("private bytes");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it.each([["landscape", 800, 600, 1, [240, 180]], ["portrait", 600, 800, 1, [240, 320]], ["portrait held sideways", 800, 600, 6, [240, 320]]] as const)("makes an upright small picture of a %s photo", async (_name, width, height, orientation, size) => {
    const leftEdge = await sharp({ create: { width: Math.round(width / 4), height, channels: 3, background: "#ff0000" } }).png().toBuffer();
    fake.photo = new Blob([new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite([{ input: leftEdge, left: 0, top: 0 }]).withMetadata({ orientation }).jpeg().toBuffer())]);
    const response = await request("?size=thumb");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(response.headers.get("x-scan-size")).toBe("thumb");
    const { data, info } = await sharp(await response.arrayBuffer()).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual(size);
    const isRed = (x: number, y: number) => data[(y * info.width + x) * info.channels + 1] < 60;
    expect({ top: isRed(120, 10), left: isRed(10, info.height - 10) }).toEqual({ top: orientation === 6, left: orientation === 1 });
    const whole = await request();
    expect(whole.headers.get("x-scan-size")).toBeNull();
    expect(Buffer.from(await whole.arrayBuffer()).equals(Buffer.from(await fake.photo.arrayBuffer()))).toBe(true);
  });
  it("sends the full photo when the small picture cannot be made", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await request("?size=thumb");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-scan-size")).toBeNull();
    expect(await response.text()).toBe("private bytes");
    expect(log).toHaveBeenCalledOnce();
  });
  it.each(["?size=", "?size=full", "?size=Thumb", "?size=2400"])("refuses an unknown size before any Storage read: %s", async (query) => {
    expect((await request(query)).status).toBe(404); expect(fake.delivered).toBe(false);
  });
  it.each(["", "?size=thumb"])("does not read Storage for signed-out, denied, terminal or family-frozen requests %s", async (query) => {
    fake.signedIn = false; await expect(request(query)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }); expect(fake.delivered).toBe(false);
    fake.signedIn = true; fake.active = false; expect((await request(query)).status).toBe(404); expect(fake.delivered).toBe(false);
    fake.active = true; fake.frozen = true; expect((await request(query)).status).toBe(404); expect(fake.delivered).toBe(false);
  });
});
