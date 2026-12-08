import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { admin, rpc } = vi.hoisted(() => {
  const rpc = vi.fn();
  return { admin: vi.fn(() => ({ rpc })), rpc };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: admin }));

const SECRET = "cal-test-signing-secret";
const KEY = "33333333-3333-4333-8333-333333333333";
const UID = "test-booking-id";
const sample = (triggerEvent = "BOOKING_CREATED", metadata: unknown = { report_key: KEY }) =>
  JSON.stringify({ triggerEvent, payload: { uid: UID, metadata, attendees: [{ name: "Sam", email: "sam@example.test" }] } }, null, 2);
const signature = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex");
const delivery = (body: string, signed: string | null = signature(body)) => POST(new Request(
  "https://unicalearning.test/api/cal-webhook",
  { method: "POST", body, headers: signed === null ? {} : { "x-cal-signature-256": signed } },
));

beforeEach(() => {
  vi.stubEnv("REPORT_V2_ENABLED", "on");
  vi.stubEnv("CAL_WEBHOOK_SECRET", SECRET);
  admin.mockClear();
  rpc.mockReset().mockResolvedValue({ data: "recorded", error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("Cal.com report bookings", () => {
  it("verifies the raw payload and forwards only the report key and booking digest", async () => {
    const response = await delivery(sample());
    expect(response.status).toBe(204);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("record_report_call_booking", {
      p_key: KEY, p_booking_hash: createHash("sha256").update(UID).digest("hex"),
    });
  });

  it("rejects absent, malformed, and tampered signatures before writing", async () => {
    const body = sample();
    expect((await delivery(body, null)).status).toBe(401);
    expect((await delivery(body, "not-a-signature")).status).toBe(401);
    expect((await delivery(`${body}\n`, signature(body))).status).toBe(401);
    expect(admin).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("ignores other triggers and bookings without a valid key", async () => {
    expect((await delivery(sample("BOOKING_RESCHEDULED"))).status).toBe(200);
    expect((await delivery(sample("BOOKING_CREATED", {}))).status).toBe(204);
    expect((await delivery(sample("BOOKING_CREATED", { report_key: "not-an-id" }))).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("acknowledges an unmatched key and rejects a recorded booking replay", async () => {
    rpc.mockResolvedValueOnce({ data: "unmatched", error: null }).mockResolvedValueOnce({ data: "duplicate", error: null });
    expect((await delivery(sample())).status).toBe(204);
    expect((await delivery(sample())).status).toBe(409);
  });

  it("rejects signed invalid JSON and requires a UID for a keyed booking", async () => {
    expect((await delivery("{")).status).toBe(400);
    const noUid = JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: { metadata: { report_key: KEY } } });
    expect((await delivery(noUid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["REPORT_V2_ENABLED", "CAL_WEBHOOK_SECRET"])("keeps the booking endpoint unavailable when %s is unset", async (setting) => {
    vi.stubEnv(setting, undefined);
    const body = sample();
    const request = new Request("https://unicalearning.test/api/cal-webhook", {
      method: "POST", body, headers: { "x-cal-signature-256": signature(body) },
    });
    const response = await POST(request);
    expect(response.status).toBe(503);
    expect(request.bodyUsed).toBe(false);
    expect(admin).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns a retryable response when recording is unavailable", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
      expect((await delivery(sample())).status).toBe(503);
    } finally {
      log.mockRestore();
    }
  });
});
