import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { currentParent, record } = vi.hoisted(() => ({
  currentParent: vi.fn<() => Promise<string | null>>(),
  record: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({}),
  parentId: currentParent,
  sessionClient: async () => ({}),
}));
vi.mock("@/lib/report-events-server", () => ({ recordReportEvent: record }));
vi.mock("@/lib/contact", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/contact")>(),
  BOOKING_URL: "https://cal.com/unicalearning/15min?other=ignored#ignored",
}));

const KEY = "33333333-3333-4333-8333-333333333333";
const call = (query: string, headers?: HeadersInit) => GET(new Request(`https://unicalearning.test/r/call?${query}`, { headers }));

beforeEach(() => {
  vi.stubEnv("REPORT_V2_ENABLED", "on");
  currentParent.mockReset().mockResolvedValue("signed-in-parent");
  record.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("report call links", () => {
  it("records a click before redirecting to the configured booking page", async () => {
    const response = await call(`key=${KEY}&next=https://elsewhere.example`);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("https://cal.com/unicalearning/15min");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(record).toHaveBeenCalledWith(expect.anything(), "signed-in-parent", KEY, "report_call_clicked");
  });

  it("keeps the booking link usable without an attributable click", async () => {
    currentParent.mockResolvedValueOnce(null);
    expect((await call(`key=${KEY}`)).status).toBe(303);
    expect((await call("key=invalid")).status).toBe(303);
    expect((await call(`key=${KEY}`, { "sec-purpose": "prefetch;prerender" })).status).toBe(303);
    expect((await GET(new Request(`https://unicalearning.test/r/call?key=${KEY}`, { method: "HEAD" }))).status).toBe(303);
    expect(record).not.toHaveBeenCalled();
  });

  it("redirects a previously copied link without tracking when the flag is off", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    expect((await call(`key=${KEY}`)).status).toBe(303);
    expect(currentParent).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("redirects even when attribution is unavailable", async () => {
    record.mockRejectedValueOnce(new Error("unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await call(`key=${KEY}`)).headers.get("Location")).toBe("https://cal.com/unicalearning/15min");
    } finally {
      log.mockRestore();
    }
  });
});
