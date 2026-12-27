import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const { access, rpc } = vi.hoisted(() => ({ access: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({ rpc }) }));

const email = "parent@example.invalid";
const LAST_MOMENT = Date.parse("2027-01-01T07:59:59.999Z");
const join = (fields: object, contentType = "application/json") => POST(new Request("https://example.invalid/api/assessment-v2/waitlist", {
  method: "POST", headers: { "content-type": contentType }, body: JSON.stringify(fields),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(LAST_MOMENT);
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6");
  access.mockResolvedValue({ open: true, parentId: null });
  rpc.mockResolvedValue({ error: null, data: true });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("joins with the grade, normalized email and optional recognized code only", async () => {
  const reply = await join({ grade: 8, email: " PARENT@example.invalid ", promoCode: " stmatTHEWS " });
  expect(reply.status).toBe(200);
  expect(await reply.json()).toEqual({ ok: true });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("join_assessment_waitlist", { p_email: email, p_grade: 8, p_promo_code: "STMATTHEWS" });
});

it.each([
  { promoCode: "random-code", at: LAST_MOMENT, promoProblem: "unknown" },
  { promoCode: "random-code", at: LAST_MOMENT + 1, promoProblem: "unknown" },
  { promoCode: " stmatTHEWS ", at: LAST_MOMENT + 1, promoProblem: "expired" },
])("saves nothing and names the problem for %o", async ({ promoCode, at, promoProblem }) => {
  vi.mocked(Date.now).mockReturnValue(at);
  const refused = await join({ grade: 12, email, promoCode });
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ ok: false, promoProblem });
  expect(rpc).not.toHaveBeenCalled();
});

it.each([undefined, "", "  "])("still joins without a code (%o) after the offer ends", async (promoCode) => {
  vi.mocked(Date.now).mockReturnValue(LAST_MOMENT + 1);
  expect((await join({ grade: 12, email, promoCode })).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("join_assessment_waitlist", { p_email: email, p_grade: 12 });
});

it.each([{ grade: 13, email }, { grade: "7", email }, { grade: 7, email: "not an email" }, { grade: 7, email, childName: "Sam" }])(
  "rejects invalid or unexpected fields %o before touching the store",
  async (fields) => {
    expect((await join(fields)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  },
);

it.each([7, 8])("returns 409 for a Grade %i waitlist join when that grade opens", async (grade) => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-8");
  const refused = await join({ grade, email });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ ok: false });
  expect(rpc).not.toHaveBeenCalled();
});

it.each([9, 12])("still accepts Grade %i on the waitlist when Grades 7 and 8 open", async (grade) => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-8");
  expect((await join({ grade, email })).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("join_assessment_waitlist", { p_email: email, p_grade: grade });
});

it("keeps Grade 10 on the waitlist when Grade 9 opens alongside Level 10", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-10");
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-9");
  expect((await join({ grade: 9, email })).status).toBe(409);
  expect(rpc).not.toHaveBeenCalled();
  expect((await join({ grade: 10, email })).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("join_assessment_waitlist", { p_email: email, p_grade: 10 });
});

it("returns a limit response without echoing the email", async () => {
  rpc.mockResolvedValue({ error: null, data: false });
  const reply = await join({ grade: 7, email });
  expect(reply.status).toBe(429);
  expect(await reply.json()).toEqual({ ok: false });
});

it("refuses when the assessment switch is closed", async () => {
  access.mockResolvedValue({ open: false, parentId: null });
  expect((await join({ grade: 7, email })).status).toBe(404);
  expect(rpc).not.toHaveBeenCalled();
});
