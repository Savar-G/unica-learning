import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { storedPlacementFixture } from "./assessment-v2-attempt/stored-placement.fixtures";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const newest = vi.hoisted(() => ({ lower: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: newest.lower }));
let db: SupabaseClient;
let statusAnswers: (Record<string, unknown> | Error)[] = [];
let registerAnswer: { status: number; body: unknown } | null = null;
let rpcCalls: string[] = [];
let planOfferAnswer: unknown;
let termsAnswer: { status: number; body: unknown };
let termsSaved: unknown[];
let noticeAnswers: { status: number; body: unknown }[];
let noticeSaved: unknown[];
let checkoutOffer: unknown;
let checkoutEventKey: string | null;
let checkoutSetupKey: string | undefined;
const stripeFake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/stripe", async (original) => {
  const actual = await original<typeof import("@/lib/stripe")>();
  return {
    ...actual,
    stripe: () => (stripeFake.client ?? actual.stripe()) as ReturnType<typeof actual.stripe>,
    reportCardCustomer: (...args: Parameters<typeof actual.reportCardCustomer>) => (stripeFake.client ? Promise.resolve("cus_fake") : actual.reportCardCustomer(...args)),
    reportCardCheckout: (...args: Parameters<typeof actual.reportCardCheckout>) => {
      if (!stripeFake.client) return actual.reportCardCheckout(...args);
      checkoutSetupKey = args[2].reportEventKey;
      checkoutOffer = args[2].offer;
      return Promise.resolve({ id: "cs_live_fake", url: "https://checkout.test/c" });
    },
  };
});
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => db, sessionClient: async () => ({}), parentId: async () => PARENT }));
let afterResponse: (() => unknown)[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (task: () => unknown) => void afterResponse.push(task) }));

const { checkReportCard, startCard } = await import("@/lib/next-step-server");
const { readV2ReportEnrolment } = await import("@/lib/assessment-v2-report/planning-store");
const cardRoute = await import("@/app/api/account/card/route");
const cardCheckRoute = await import("@/app/api/account/card/check/route");
const waitlistRoute = await import("@/app/api/account/waitlist/route");

const PARENT = "5e55-parent";
const REPORT = "7d9f3c4e-1111-4a2b-9c3d-0000000000aa";
let familyPostal: string | null;
let parentName: string;
let v1Report: Record<string, unknown> | null;
let attemptRow: Record<string, unknown> | null;
let childRow: Record<string, unknown> | null;
let currentReport: string | null;
let cardWrites: Record<string, unknown>[];
let cardRequests: string[];
let parentCreatedAt: string;
let waitlistRows: Map<string, Record<string, unknown>>;
let waitlistFailNext: boolean;
let newestAttempt: Record<string, unknown> | null;
const NEWER = "9a1b2c3d-3333-4b2b-9c3d-0000000000ee";
let existingBook: boolean;

function fakeSupabase() {
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  db = createClient("https://fixture.invalid", "sb_secret_synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { retry: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        cardRequests.push(url.pathname);
        const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
        if (url.pathname.startsWith("/rest/v1/rpc/")) rpcCalls.push(url.pathname.split("/").at(-1)!);
        if (url.pathname.endsWith("/rpc/report_checkout_status") && statusAnswers.length) {
          const next = statusAnswers.shift()!;
          if (next instanceof Error) throw next;
          return json(next);
        }
        if (url.pathname.endsWith("/rpc/register_report_checkout") && registerAnswer) {
          return new Response(JSON.stringify(registerAnswer.body), { status: registerAnswer.status, headers: { "content-type": "application/json" } });
        }
        if (url.pathname.endsWith("/rpc/report_checkout_status")) {
          const sold = childRow?.country === "CA" || childRow?.country === "US" || (childRow?.country === null && ["BC", "AB", "SK", "MB", "ON"].includes(String(childRow?.province)));
          const clear = attemptRow?.result && typeof attemptRow.result === "object" && "status" in attemptRow.result && attemptRow.result.status === "clear";
          if (!sold || clear || attemptRow?.report_only || currentReport) {
            return json({ status: "redirect", reportId: currentReport ?? attemptRow?.id });
          }
          return json({ status: "eligible" });
        }
        if (url.pathname.endsWith("/rpc/report_event_key_for")) return json(checkoutEventKey);
        if (url.pathname.endsWith("/rpc/tell_family_plan_offer_v2")) return json(planOfferAnswer);
        if (url.pathname.endsWith("/rpc/record_plan_checkout_terms_v2")) {
          termsSaved.push(JSON.parse(String(init?.body)));
          return Response.json(termsAnswer.body, { status: termsAnswer.status });
        }
        if (url.pathname.endsWith("/rpc/record_plan_checkout_notice")) {
          noticeSaved.push(JSON.parse(String(init?.body)));
          const answer = noticeAnswers.shift();
          return answer ? Response.json(answer.body, { status: answer.status }) : json(null);
        }
        if (url.pathname.startsWith("/rest/v1/rpc/")) return json(null);
        if (url.pathname === "/rest/v1/reports") return json(v1Report ? [v1Report] : []);
        if (url.pathname === "/rest/v1/assessment_v2_attempts" && !url.searchParams.has("id")) return json(newestAttempt ? [newestAttempt] : []);
        if (url.pathname === "/rest/v1/bank_levels") return json([{ status: "draft" }]);
        if (url.pathname === "/rest/v1/assessment_v2_attempts") return json(attemptRow && url.searchParams.get("id") === `eq.${attemptRow.id}` ? [{ ...attemptRow, assessment_v2_answers: [] }] : []);
        if (url.pathname === "/rest/v1/children") return json(childRow && url.searchParams.get("parent_id") === `eq.${PARENT}` ? [childRow] : []);
        if (url.pathname === "/rest/v1/parents") return json([{ name: parentName, email: "priya@family.ca", postal: familyPostal, time_zone: null, created_at: parentCreatedAt }]);
        if (url.pathname === "/rest/v1/workbooks") return json(existingBook ? [{ generator: "v2" }] : []);
        if (url.pathname === "/rest/v1/waitlist_joins" && init?.method === "POST") {
          if (waitlistFailNext) {
            waitlistFailNext = false;
            return Response.json({ message: "Temporary write failure" }, { status: 503 });
          }
          const row = JSON.parse(String(init.body));
          if (url.searchParams.get("on_conflict") !== "child_id") throw new Error("Waitlist must claim by child");
          if (waitlistRows.has(row.child_id)) return json([]);
          waitlistRows.set(row.child_id, row);
          return json([{ id: "join-1" }]);
        }
        if (url.pathname === "/rest/v1/card_setups") {
          if ((init?.method ?? "GET") === "GET") return json([]);
          cardWrites.push(JSON.parse(String(init?.body)));
          const row = { id: "card-1", plan: "one", stripe_customer_id: null, card_saved_at: null };
          return json(single ? row : [row]);
        }
        return json([]);
      },
    },
  });
}

let resend: { url: string; body: Record<string, unknown> }[];
function resendAnswers(status: number, body: unknown) {
  resend = [];
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    resend.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(body), { status });
  });
}

async function chooseThePlan() {
  const result = await startCard(PARENT, REPORT, "one", "email", "https://unica.test", readV2ReportEnrolment);
  for (const task of afterResponse) await task();
  return result;
}

beforeEach(() => {
  newest.lower.mockReset().mockResolvedValue(null);
  afterResponse = [];
  statusAnswers = [];
  registerAnswer = null;
  rpcCalls = [];
  checkoutEventKey = null;
  planOfferAnswer = { monthly_cents: 7999, window: "none", ends_at: null };
  termsAnswer = { status: 200, body: true };
  termsSaved = [];
  noticeAnswers = [];
  noticeSaved = [];
  checkoutOffer = undefined;
  checkoutSetupKey = undefined;
  stripeFake.client = null;
  familyPostal = "V6B 1A1";
  parentName = "Priya Shah";
  v1Report = { id: REPORT, child_id: "child-1", assessment_id: "test-1", cta: "card", assessment: { province: "BC", grade: 4 }, child: { first_name: "Asha" } };
  attemptRow = null;
  childRow = null;
  cardWrites = [];
  waitlistRows = new Map();
  waitlistFailNext = false;
  newestAttempt = null;
  existingBook = false;
  currentReport = null;
  cardRequests = [];
  parentCreatedAt = "2026-12-07T20:00:00Z";
  fakeSupabase();
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "");
  vi.stubEnv("REPORT_V2_ENABLED", "");
  vi.stubEnv("SIGNUP_NOTIFY_EMAIL", "savar@unicalearning.com");
  vi.stubEnv("RESEND_API_KEY", "re_synthetic");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the card-link alert to Savar", () => {
  it("goes to Savar from EMAIL_FROM, the sender of every email (D-133)", async () => {
    vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
    resendAnswers(200, { id: "re_alert" });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await chooseThePlan()).toEqual({ ok: true, state: "later" });
    expect(resend).toHaveLength(1);
    expect(resend[0].url).toBe("https://api.resend.com/emails");
    expect(resend[0].body).toMatchObject({
      from: "Unica Learning <contact@unicalearning.com>",
      to: ["savar@unicalearning.com"],
      reply_to: "priya@family.ca",
      subject: "Card link needed: Priya Shah (Math, grade 4)",
    });
    expect(resend[0].body.text).toContain("Plan chosen from the report, but STRIPE_SECRET_KEY is not set: email them a link to add a card.");
    expect(resend[0].body.text).toContain("Postal code: V6B 1A1");
    expect(info).toHaveBeenCalledWith("[next-step] alert sent:", "Card link needed");
  });

  it("has no postal code line for a family without one (D-224)", async () => {
    vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
    familyPostal = null;
    resendAnswers(200, { id: "re_alert" });
    vi.spyOn(console, "info").mockImplementation(() => {});
    await chooseThePlan();
    expect(resend[0].body.text).not.toContain("Postal code");
  });

  it("is refused, and Resend is never asked, when EMAIL_FROM is not set", async () => {
    vi.stubEnv("EMAIL_FROM", "");
    resendAnswers(200, { id: "re_alert" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    await chooseThePlan();
    expect(resend).toHaveLength(0);
  });

  it("goes from EMAIL_FROM when it is set", async () => {
    vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
    resendAnswers(200, { id: "re_alert" });
    vi.spyOn(console, "info").mockImplementation(() => {});
    await chooseThePlan();
    expect(resend[0].body.from).toBe("Unica Learning <contact@unicalearning.com>");
  });

  it("is logged with the caller's prefix when Resend does not take it; the parent's answer does not change", async () => {
    vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
    resendAnswers(503, { message: "down" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await chooseThePlan()).toEqual({ ok: true, state: "later" });
    expect(error).toHaveBeenCalledWith("[next-step] alert failed", "unknown", 'Resend answered 503: {"message":"down"}');
  });

  it("is not sent when no alert address is set", async () => {
    vi.stubEnv("SIGNUP_NOTIFY_EMAIL", "");
    resendAnswers(200, { id: "re_alert" });
    expect(await chooseThePlan()).toEqual({ ok: true, state: "later" });
    expect(resend).toEqual([]);
  });
});

describe("an older report of a child since placed in Level 2", () => {
  it("keeps an older report on the waitlist and saves its child's latest start with no card", async () => {
    newestAttempt = { id: NEWER, result: { status: "placed", start: { levelId: "level-2", topicId: "2-1" } } };
    expect(await startCard(PARENT, REPORT, "one", "email", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "invalid", status: 409 });
    expect(await checkReportCard(PARENT, REPORT)).toEqual({ ok: false, error: "invalid", status: 409 });
    const response = await waitlistRoute.POST(new Request("https://unica.test/api/account/waitlist", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ report: REPORT }),
    }));
    expect(await response.json()).toEqual({ ok: true, state: "joined" });
    expect(waitlistRows.get("child-1")).toMatchObject({ parent_id: PARENT, v2_attempt_id: NEWER, report_id: null });
    expect(cardWrites).toEqual([]);
  });

  it("opens no card step when the newest test cannot be read", async () => {
    newestAttempt = { id: NEWER, result: {} };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await startCard(PARENT, REPORT, "one", "email", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "store_failed", status: 502 });
    expect(cardWrites).toEqual([]);
  });
});

describe("an older report of a child in the United States", () => {
  it("opens no payment page and writes no card", async () => {
    v1Report = { ...v1Report, child: { first_name: "Asha", country: "US" } };
    planOfferAnswer = { monthly_cents: 5599, window: "none", ends_at: null, currency: "USD" };
    expect(await startCard(PARENT, REPORT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "invalid", status: 409 });
    expect(cardWrites).toEqual([]);
    expect(rpcCalls).not.toContain("tell_family_plan_offer_v2");
  });
});

describe("the card step of a v2 report", () => {
  const ATTEMPT = "9a1b2c3d-2222-4b2b-9c3d-0000000000bb";
  const start = { levelId: "lvl-4", topicId: "4-7" };
  function v2(status: "placed" | "early-sign" | "clear", region: { country: string | null; subdivision: string | null; province: string | null }, over: Record<string, unknown> = {}) {
    v1Report = null;
    attemptRow = {
      id: ATTEMPT, access_token_hash: "hash", status: "completed", grade: 5, seed: 1, ...storedPlacementFixture("v2", 4, "lvl-4"),
      started_at: "2026-12-04T19:00:00Z", last_answer_at: null, resume_until: "2026-12-05T19:00:00Z", completed_at: "2026-12-04T20:00:00Z",
      result: { status, start: status === "clear" ? null : start, gapTopics: [] }, flags: null, parent_id: PARENT, child_id: "child-9",
      claimed_at: "2026-12-04T20:05:00Z", report_only: false, ...over,
    };
    childRow = { first_name: "Kai", ...region };
  }
  const BC = { country: "CA", subdivision: "BC", province: "BC" };
  const NS = { country: "CA", subdivision: "NS", province: "other" };
  const OLD_CHILD = { country: null, subdivision: null, province: "ON" };
  const TX = { country: "US", subdivision: "TX", province: "other" };

  it.each([
    ["British Columbia", BC, "placed"], ["British Columbia", BC, "early-sign"],
    ["Nova Scotia", NS, "placed"], ["Nova Scotia", NS, "early-sign"],
    ["Ontario, a child added before regions", OLD_CHILD, "placed"],
  ] as const)("records the plan for a child in %s (%s), as no v1 report", async (_place, region, status) => {
    v2(status, region);
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: true, state: "later" });
    expect(cardWrites[0]).toMatchObject({ parent_id: PARENT, child_id: "child-9", report_id: null, plan: "one", price: 79.99 });
  });

  it.each([
    ["a child in another country", { country: "GB", subdivision: null, province: "other" }, "placed", {}],
    ["a Clear child", BC, "clear", {}],
    ["a check-in for a child who has a v2 book", BC, "placed", { report_only: true }],
  ] as const)("refuses %s (%s) before any card write", async (_case, region, status, over) => {
    v2(status, region, over);
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: true, state: "redirect", reportUrl: `/account/report/${ATTEMPT}` });
    expect(await checkReportCard(PARENT, ATTEMPT)).toEqual({ state: "redirect", reportUrl: `/account/report/${ATTEMPT}` });
    expect(cardWrites).toEqual([]);
  });

  it.each(["placed", "early-sign"] as const)("records the US plan and its US dollar price for a child in Texas (%s)", async (status) => {
    v2(status, TX);
    planOfferAnswer = { monthly_cents: 5599, window: "none", ends_at: null, currency: "USD" };
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: true, state: "later" });
    expect(cardWrites[0]).toMatchObject({ child_id: "child-9", plan: "one", price: 55.99, currency: "USD" });
  });

  it("opens no payment page when the family's terms are in another currency than the plan the parent chose", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    v2("placed", TX);
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "store_failed", status: 502 });
  });

  it("writes no card for a Level 2 start, or for an earlier Level 4 report of a child since placed in Level 2 (UNI-383)", async () => {
    v2("placed", BC, { result: { status: "placed", start: { levelId: "lvl-2", topicId: "2-7" }, gapTopics: [] } });
    await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment);
    expect(cardWrites).toEqual([]);
    v2("placed", BC);
    newest.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
    await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment);
    expect(newest.lower).toHaveBeenCalled();
    expect(cardWrites).toEqual([]);
  });

  it.each([
    ["another family's attempt", { parent_id: "other-parent" }],
    ["an unclaimed attempt", { parent_id: null, child_id: null }],
    ["an unfinished attempt", { status: "in_progress", result: null, completed_at: null }],
  ])("finds no report for %s", async (_case, over) => {
    v2("placed", BC, over);
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "not_found", status: 404 });
    expect(cardWrites).toEqual([]);
  });

  async function routes(report: string) {
    const post = (body: unknown) => new Request("https://unica.test/api/account/card", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const card = await cardRoute.POST(post({ report, plan: "one" }));
    const check = await cardCheckRoute.POST(post({ report }));
    return { card: { status: card.status, body: await card.json() }, check: { status: check.status, body: await check.json() } };
  }

  const grid = (["CA", "US", null] as const).flatMap((country) => (["BC", "AB", "SK", "MB", "ON", "other", null] as const).map((province) => [
    country, province, country !== null || (country === null && province !== null && province !== "other"),
  ] as const));
  it.each(grid)("answers the card routes for a child in country %s, province %s (opens: %s)", async (country, province, opens) => {
    v2("placed", { country, subdivision: null, province });
    if (country === "US") planOfferAnswer = { monthly_cents: 5599, window: "none", ends_at: null, currency: "USD" };
    const answered = await routes(ATTEMPT);
    if (opens) {
      expect(answered.card).toEqual({ status: 200, body: { ok: true, state: "later" } });
      expect(answered.check.status).toBe(200);
      expect(cardWrites).toHaveLength(1);
      expect(cardWrites[0]).toMatchObject({ child_id: "child-9", report_id: null, plan: "one", ...(country === "US" ? { price: 55.99, currency: "USD" } : { price: 79.99, currency: "CAD" }) });
    } else {
      const body = { state: "redirect", reportUrl: `/account/report/${ATTEMPT}` };
      expect(answered.card).toEqual({ status: 200, body: { ok: true, ...body } });
      expect(answered.check).toEqual({ status: 200, body });
      expect(cardWrites).toEqual([]);
    }
  });

  it("sends both card routes to the current report without a card write after a newer result", async () => {
    v2("placed", BC);
    currentReport = "9a1b2c3d-2222-4b2b-9c3d-0000000000cc";
    const body = { state: "redirect", reportUrl: `/account/report/${currentReport}` };
    expect(await routes(ATTEMPT)).toEqual({
      card: { status: 200, body: { ok: true, ...body } },
      check: { status: 200, body },
    });
    expect(cardWrites).toEqual([]);
  });

  it("claims a saved card only when the second status read confirms it", async () => {
    v2("placed", BC);
    const saved = { state: "saved", plan: "one" } as const;
    const store = await import("@/lib/saved-card");
    vi.spyOn(store, "checkCard").mockResolvedValue(saved);
    statusAnswers = [{ status: "eligible" }, { status: "eligible" }];
    expect(await checkReportCard(PARENT, ATTEMPT)).toEqual({ state: "unknown" });
    statusAnswers = [{ status: "eligible" }, { status: "saved" }];
    expect(await checkReportCard(PARENT, ATTEMPT)).toEqual(saved);
    statusAnswers = [{ status: "eligible" }, { status: "redirect", reportId: "r2" }];
    expect(await checkReportCard(PARENT, ATTEMPT)).toEqual({ state: "redirect", reportUrl: "/account/report/r2" });
  });

  it("settles a failed status read with a retryable error and releases the family hold", async () => {
    v2("placed", BC);
    statusAnswers = [new Error("connection lost")];
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "store_failed", status: 502 });
    expect(rpcCalls).toContain("begin_family_card_operation");
    expect(rpcCalls).toContain("end_family_card_operation");
    expect(cardWrites).toEqual([]);
    expect(rpcCalls).not.toContain("report_event_key_for");
  });

  describe("with Stripe answering", () => {
    const sessions = { expire: vi.fn() };
    beforeEach(() => {
      sessions.expire.mockReset().mockResolvedValue({ status: "expired" });
      stripeFake.client = { checkout: { sessions }, customers: {} };
    });
    const started = () => startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment);
    const refuse = { status: 409, body: { code: "PT409", message: "refused", details: null, hint: null } };

    it("closes the unissued page and releases the hold after an explicit registration refusal", async () => {
      v2("placed", BC);
      registerAnswer = refuse;
      expect(await started()).toEqual({ ok: false, error: "store_failed", status: 502 });
      expect(sessions.expire).toHaveBeenCalledWith("cs_live_fake");
      expect(rpcCalls).toContain("end_family_card_operation");
    });

    it("attaches attribution only after eligibility and still registers the session before giving its URL", async () => {
      v2("placed", BC);
      vi.stubEnv("REPORT_V2_ENABLED", "on");
      checkoutEventKey = "7d9f3c4e-1111-4a2b-9c3d-0000000000ab";
      registerAnswer = { status: 200, body: { status: "eligible" } };
      expect(await started()).toEqual({ ok: true, state: "stripe", cardUrl: "https://checkout.test/c" });
      expect(checkoutSetupKey).toBe(checkoutEventKey);
      expect(rpcCalls.filter((name) => ["report_checkout_status", "report_event_key_for", "register_report_checkout"].includes(name)))
        .toEqual(["report_checkout_status", "report_event_key_for", "register_report_checkout"]);
      expect(afterResponse).toEqual([]);
    });

    it("saves the terms the payment page shows before giving its URL", async () => {
      v2("placed", BC);
      registerAnswer = { status: 200, body: { status: "eligible" } };
      expect(await started()).toEqual({ ok: true, state: "stripe", cardUrl: "https://checkout.test/c" });
      expect(checkoutOffer).toEqual({ monthly: 79.99, window: "none" });
      expect(termsSaved).toEqual([{ p_card: "card-1", p_session: "cs_live_fake", p_agreed_cents: 7999, p_monthly_cents: 7999, p_window: "none", p_currency: "CAD" }]);
    });

    it("shows a US family its US dollar terms and saves them", async () => {
      v2("placed", TX);
      planOfferAnswer = { monthly_cents: 5599, window: "none", ends_at: null, currency: "USD" };
      registerAnswer = { status: 200, body: { status: "eligible" } };
      expect(await started()).toEqual({ ok: true, state: "stripe", cardUrl: "https://checkout.test/c" });
      expect(checkoutOffer).toEqual({ monthly: 55.99, currency: "USD", window: "none" });
      expect(termsSaved).toEqual([{ p_card: "card-1", p_session: "cs_live_fake", p_agreed_cents: 7999, p_monthly_cents: 5599, p_window: "none", p_currency: "USD" }]);
    });

    it.each([["the family's terms changed", { status: 200, body: false }], ["the save failed", { status: 500, body: { message: "Synthetic failure" } }]])("closes the payment page when %s", async (_, answer) => {
      v2("placed", BC);
      registerAnswer = { status: 200, body: { status: "eligible" } };
      termsAnswer = answer;
      expect(await started()).toEqual({ ok: false, error: "store_failed", status: 502 });
      expect(sessions.expire).toHaveBeenCalledWith("cs_live_fake");
      expect(rpcCalls).toContain("end_family_card_operation");
    });

    describe("the Maya notice next to the payment button", () => {
      const down = { status: 500, body: { message: "Synthetic failure" } };
      const shown = { p_session: "cs_live_fake", p_version: MAYA_NOTICE_VERSION };
      beforeEach(() => {
        v2("placed", BC);
        registerAnswer = { status: 200, body: { status: "eligible" } };
      });

      it("is recorded after the terms and before the page is handed out, with one retry", async () => {
        noticeAnswers = [down];
        expect(await started()).toMatchObject({ ok: true, state: "stripe" });
        expect(noticeSaved).toEqual([shown, shown]);
        expect(rpcCalls.indexOf("record_plan_checkout_notice")).toBeGreaterThan(rpcCalls.indexOf("record_plan_checkout_terms_v2"));
      });

      it.each([["the call fails", down], ["the function is missing", { status: 404, body: { code: "PGRST202", message: "Could not find the function" } }]])("closes the payment page when %s", async (_, answer) => {
        noticeAnswers = [answer, answer];
        expect(await started()).toEqual({ ok: false, error: "store_failed", status: 502 });
        expect(sessions.expire).toHaveBeenCalledWith("cs_live_fake");
      });
    });

    it.each([null, { monthly_cents: 7999, window: "unknown", ends_at: null }])("opens no payment page when the family's terms are unknown: %j", async (answer) => {
      v2("placed", BC);
      planOfferAnswer = answer;
      expect(await started()).toEqual({ ok: false, error: "store_failed", status: 502 });
      expect(checkoutOffer).toBeUndefined();
    });

    it("records attribution diagnostics after a registration refusal without changing the response", async () => {
      v2("placed", BC);
      vi.stubEnv("REPORT_V2_ENABLED", "on");
      checkoutEventKey = "7d9f3c4e-1111-4a2b-9c3d-0000000000ab";
      registerAnswer = refuse;
      expect(await started()).toEqual({ ok: false, error: "store_failed", status: 502 });
      expect(rpcCalls).not.toContain("record_report_checkout_failure");
      for (const task of afterResponse) await task();
      expect(rpcCalls.filter((name) => name === "record_report_checkout_failure")).toHaveLength(1);
    });

    it("keeps the fence when the unissued page cannot be confirmed closed", async () => {
      v2("placed", BC);
      registerAnswer = refuse;
      sessions.expire.mockRejectedValue(new Error("stripe down"));
      expect(await started()).toEqual({ ok: true, state: "later" });
      expect(rpcCalls).not.toContain("end_family_card_operation");
    });

    it("keeps the fence when the registration answer is lost", async () => {
      v2("placed", BC);
      registerAnswer = { status: 502, body: "" };
      expect(await started()).toEqual({ ok: true, state: "later" });
      expect(sessions.expire).not.toHaveBeenCalled();
      expect(rpcCalls).not.toContain("end_family_card_operation");
    });

    it("closes the page a newer report made unregistrable, then sends the parent to that report", async () => {
      v2("placed", BC);
      registerAnswer = { status: 200, body: { status: "redirect", reportId: "r2" } };
      expect(await started()).toEqual({ ok: true, state: "redirect", reportUrl: "/account/report/r2" });
      expect(sessions.expire).toHaveBeenCalledOnce();
      expect(rpcCalls).toContain("end_family_card_operation");
    });
  });

  it("keeps the purchase path when the v2 waitlist is off", async () => {
    v2("placed", TX);
    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 409, body: { ok: false, error: "invalid" } });
  });

  async function postWaitlist(id: string) {
    const request = new Request("https://unica.test/api/account/waitlist", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ report: id }),
    });
    const response = await waitlistRoute.POST(request);
    return { status: response.status, body: await response.json() };
  }

  it.each([
    ["Priya Shah", "Hi Priya,"],
    ["", "Hi,"],
    ["   ", "Hi,"],
  ])("sends the report waitlist greeting for stored name %j once", async (name, greeting) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("EMAIL_FROM", "help@example.invalid");
    parentName = name;
    resendAnswers(200, { id: "re_waitlist" });
    v2("placed", BC);

    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 200, body: { ok: true, state: "joined" } });
    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 200, body: { ok: true, state: "already" } });
    for (const task of afterResponse) await task();

    const ownerMail = resend.filter(({ body }) => Array.isArray(body.to) && body.to.includes("priya@family.ca"));
    expect(ownerMail).toHaveLength(1);
    expect(String(ownerMail[0].body.text).split("\n")[0]).toBe(greeting);
    expect(ownerMail[0].body.html).toContain(`>${greeting}</p>`);
    expect(cardWrites).toEqual([]);
  });

  it.each([
    { country: "CA", subdivision: "ON", province: "ON" },
    { country: "CA", subdivision: "QC", province: "other" },
    TX,
  ])("tells a waitlisted family at %o that books are coming", async (region) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("EMAIL_FROM", "help@example.invalid");
    resendAnswers(200, { id: "re_waitlist" });
    v2("placed", region);
    expect(await postWaitlist(ATTEMPT)).toMatchObject({ status: 200 });
    for (const task of afterResponse) await task();
    const [mail] = resend.filter(({ body }) => Array.isArray(body.to) && body.to.includes("priya@family.ca"));
    expect(String(mail.body.text).includes("workbooks are ready to order")).toBe(true);
    expect(String(mail.body.text).includes("follow the BC curriculum for now")).toBe(false);
  });

  it.each([BC, TX])("reuses the one-per-child waitlist without opening checkout for %o", async (region) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", region);
    vi.spyOn(console, "error").mockImplementation(() => {});
    waitlistFailNext = true;
    expect(await postWaitlist(ATTEMPT)).toMatchObject({ status: 502, body: { error: "store_failed" } });
    expect(afterResponse).toHaveLength(0);
    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 200, body: { ok: true, state: "joined" } });

    const newer = "9a1b2c3d-2222-4b2b-9c3d-0000000000dd";
    v2("placed", region, { id: newer });
    expect(await postWaitlist(newer)).toEqual({ status: 200, body: { ok: true, state: "already" } });
    expect(waitlistRows.size).toBe(1);
    expect(waitlistRows.get("child-9")).toEqual({ parent_id: PARENT, child_id: "child-9", report_id: null, v2_attempt_id: ATTEMPT, province: region.province });
    expect(afterResponse).toHaveLength(2);
    const routed = await routes(newer);
    expect(routed.card.status).toBe(409);
    expect(routed.check.status).toBe(409);
    expect(rpcCalls).not.toContain("report_checkout_status");
    expect(cardWrites).toEqual([]);
  });

  it.each(["", "on"])("joins from an older report with the child's newest start, and never opens the card page (waitlist setting %j)", async (setting) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", setting);
    vi.stubEnv("EMAIL_FROM", "help@example.invalid");
    vi.stubEnv("SIGNUP_NOTIFY_EMAIL", "team@example.invalid");
    v2("placed", BC);
    newestAttempt = { id: NEWER, result: { status: "placed", start: { levelId: "level-2", topicId: "2-20" } } };
    newest.lower.mockImplementation((...args) => vi.importActual<typeof import("@/lib/lower-placement")>("@/lib/lower-placement").then((actual) => actual.lowerPlacement(args[0], args[1])));
    resendAnswers(200, { id: "re_waitlist" });
    const routed = await routes(ATTEMPT);
    expect([routed.card.status, routed.check.status]).toEqual([409, 409]);
    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 200, body: { ok: true, state: "joined" } });
    expect([...waitlistRows.values()]).toEqual([{ parent_id: PARENT, child_id: "child-9", report_id: null, v2_attempt_id: NEWER, province: "BC" }]);
    for (const task of afterResponse) await task();
    expect(resend).toHaveLength(2);
    for (const { body } of resend) {
      expect(String(body.text)).toContain(NEWER);
      expect(String(body.text)).not.toContain(ATTEMPT);
    }
    expect(cardWrites).toEqual([]);
  });

  it("keeps the join with the report's own test when the newest one can't be read", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.spyOn(console, "error").mockImplementation(() => {});
    v2("placed", BC);
    newestAttempt = { id: NEWER, result: { status: "placed" } };
    expect(await postWaitlist(ATTEMPT)).toEqual({ status: 200, body: { ok: true, state: "joined" } });
    expect(waitlistRows.get("child-9")).toMatchObject({ child_id: "child-9", v2_attempt_id: ATTEMPT });
  });

  it.each([
    ["another parent", "placed", { parent_id: "other-parent" }, 404],
    ["an unclaimed report", "placed", { parent_id: null, child_id: null }, 404],
    ["a check-in", "placed", { report_only: true }, 409],
    ["a top pass", "clear", {}, 409],
  ] as const)("refuses a waitlist join for %s", async (_label, status, fields, code) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2(status, BC, fields);
    expect((await postWaitlist(ATTEMPT)).status).toBe(code);
    expect(waitlistRows.size).toBe(0);
  });

  it("blocks a waitlist join while the family's sign-up is paused", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    v2("placed", BC);
    expect((await postWaitlist(ATTEMPT)).status).toBe(404);
    expect(waitlistRows.size).toBe(0);
  });

  it("refuses the card step for a child who already has a workbook while the waitlist is off", async () => {
    v2("placed", BC);
    existingBook = true;
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: false, error: "invalid", status: 409 });
    expect((await routes(ATTEMPT)).card).toEqual({ status: 409, body: { ok: false, error: "invalid" } });
    expect(cardWrites).toEqual([]);
    expect(afterResponse).toEqual([]);

    existingBook = false;
    expect((await routes(ATTEMPT)).card).toEqual({ status: 200, body: { ok: true, state: "later" } });
    expect(cardWrites).toHaveLength(1);
  });

  it("refuses a waitlist join with any key besides the report", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    const post = (body: unknown) => waitlistRoute.POST(new Request("https://unica.test/api/account/waitlist", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const extra = await post({ report: ATTEMPT, child_id: "child-other" });
    expect({ status: extra.status, body: await extra.json() }).toEqual({ status: 400, body: { ok: false, error: "invalid" } });
    expect(waitlistRows.size).toBe(0);
    expect((await post({ report: ATTEMPT })).status).toBe(200);
  });

  it("refuses a waitlist join if the child already has a workbook", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    existingBook = true;
    expect((await postWaitlist(ATTEMPT)).status).toBe(409);
    expect(waitlistRows.size).toBe(0);
  });
});

it("blocks a paused family's otherwise eligible card POST before any card operation, and keeps the existing family's path", async () => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
  vi.stubEnv("EMAIL_FROM", "fixture@example.invalid");
  resendAnswers(200, { id: "synthetic-alert" });
  const post = () => cardRoute.POST(new Request("https://example.invalid/api/account/card", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ report: REPORT, plan: "one", src: "email" }),
  }));
  expect((await post()).status).toBe(404);
  expect(cardRequests).toEqual(["/rest/v1/parents"]);
  expect(cardWrites).toEqual([]);
  expect(afterResponse).toEqual([]);
  expect(resend).toEqual([]);

  parentCreatedAt = "2026-12-07T19:59:59.999Z";
  expect(await (await post()).json()).toEqual({ ok: true, state: "later" });
  expect(cardWrites).toHaveLength(1);
});
