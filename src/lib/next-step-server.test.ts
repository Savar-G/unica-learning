import { storedPlacementFixture } from "./assessment-v2-attempt/stored-placement.fixtures";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The card-link alert to Savar (#66, moved to the delivery module in #149). A BC parent chose a plan on the report, but
// the card page cannot open (here: no Stripe key), so Savar gets an alert to email a link by hand. Supabase and Resend
// are the system boundaries: a fake Supabase answers the reads and writes, and a stubbed network stands in for Resend.
vi.mock("server-only", () => ({}));
const newest = vi.hoisted(() => ({ lower: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: newest.lower }));
let db: SupabaseClient;
/** Overrides for the fake database in the v2 card tests: the status answers in turn (an Error throws as a failed read), and every rpc seen. */
let statusAnswers: (Record<string, unknown> | Error)[] = [];
let registerAnswer: { status: number; body: unknown } | null = null;
let rpcCalls: string[] = [];
let checkoutEventKey: string | null;
let checkoutSetupKey: string | undefined;
const stripeFake = vi.hoisted(() => ({ client: null as unknown, calls: 0 }));
vi.mock("@/lib/stripe", async (original) => {
  const actual = await original<typeof import("@/lib/stripe")>();
  return {
    ...actual,
    stripe: () => {
      stripeFake.calls++;
      return (stripeFake.client ?? actual.stripe()) as ReturnType<typeof actual.stripe>;
    },
    reportCardCustomer: (...args: Parameters<typeof actual.reportCardCustomer>) => (stripeFake.client ? Promise.resolve("cus_fake") : actual.reportCardCustomer(...args)),
    reportCardCheckout: (...args: Parameters<typeof actual.reportCardCheckout>) => {
      if (!stripeFake.client) return actual.reportCardCheckout(...args);
      checkoutSetupKey = args[2].reportEventKey;
      return Promise.resolve({ id: "cs_live_fake", url: "https://checkout.test/c" });
    },
  };
});
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => db, sessionClient: async () => ({}), parentId: async () => PARENT }));
/** Work the route schedules with after(); the test runs it when the route has answered. */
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
/** The v1 report row the fake answers for REPORT; null when the id is a v2 attempt's. */
let v1Report: Record<string, unknown> | null;
/** The v2 attempt row and the child row (UNI-324). */
let attemptRow: Record<string, unknown> | null;
let childRow: Record<string, unknown> | null;
/** The card_setups writes, in order. */
let currentReport: string | null;
let cardWrites: Record<string, unknown>[];
let cardRequests: string[];
let parentCreatedAt: string;
let waitlistRows: Map<string, Record<string, unknown>>;
let waitlistFailNext: boolean;
/** The child's newest finished test as lower-placement reads it; null: none. */
let newestAttempt: Record<string, unknown> | null;
const NEWER = "9a1b2c3d-3333-4b2b-9c3d-0000000000ee";
let existingBook: boolean;
let savedCard: "legacy" | "v2" | null;
let levelStatus: string | null;
let planReadFails: boolean;
let planStates: Map<string, { kind: string; ends_at?: string | null }>;
let mutations: string[];

function fakeSupabase() {
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  db = createClient("https://fixture.invalid", "sb_secret_synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { retry: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        cardRequests.push(url.pathname);
        if (init?.method && init.method !== "GET" && init.method !== "HEAD") mutations.push(url.pathname);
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
          const canadian = childRow?.country === "CA" || (childRow?.country === null && ["BC", "AB", "SK", "MB", "ON"].includes(String(childRow?.province)));
          const clear = attemptRow?.result && typeof attemptRow.result === "object" && "status" in attemptRow.result && attemptRow.result.status === "clear";
          if (!canadian || clear || attemptRow?.report_only || currentReport) {
            return json({ status: "redirect", reportId: currentReport ?? attemptRow?.id });
          }
          return json({ status: "eligible" });
        }
        if (url.pathname.endsWith("/rpc/report_event_key_for")) return json(checkoutEventKey);
        if (url.pathname.startsWith("/rest/v1/rpc/")) return json(null);
        if (url.pathname === "/rest/v1/reports") return json(v1Report ? [v1Report] : []);
        if (url.pathname === "/rest/v1/assessment_v2_attempts" && !url.searchParams.has("id")) {
          const owner = url.searchParams.get("parent_id");
          return json(newestAttempt && (!owner || owner === `eq.${newestAttempt.parent_id ?? PARENT}`) ? [newestAttempt] : []);
        }
        if (url.pathname === "/rest/v1/bank_levels") return json(levelStatus ? [{ status: levelStatus }] : []);
        if (url.pathname === "/rest/v1/child_plan_states") {
          if (planReadFails) return Response.json({ message: "Synthetic read failure" }, { status: 500 });
          const plan = url.searchParams.get("parent_id") === `eq.${PARENT}`
            ? planStates.get(url.searchParams.get("child_id")?.slice(3) ?? "") : undefined;
          return json(plan ? [{ ends_at: null, next_charge_at: null, monthly_cents: 5000, ending_free: false, ...plan }] : []);
        }
        if (url.pathname === "/rest/v1/assessment_v2_attempts") return json(attemptRow && url.searchParams.get("id") === `eq.${attemptRow.id}` ? [attemptRow] : []);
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
          if ((init?.method ?? "GET") === "GET") return json(savedCard && (savedCard === "legacy" || !url.searchParams.has("or")) ? [{ id: "synthetic-saved-card" }] : []);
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
  checkoutSetupKey = undefined;
  stripeFake.client = null;
  stripeFake.calls = 0;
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
  savedCard = null;
  levelStatus = "draft";
  planReadFails = false;
  planStates = new Map();
  mutations = [];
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

it.each(["saved card", "ended plan", "failed plan read"])("keeps a stored Ontario waitlist join with a %s", async history => {
  v1Report = { ...v1Report, cta: "waitlist", assessment: { province: "ON", grade: 4 } };
  if (history === "saved card") savedCard = "legacy";
  if (history === "ended plan") planStates.set("child-1", { kind: "ended" });
  if (history === "failed plan read") planReadFails = true;
  const response = await waitlistRoute.POST(new Request("https://unica.test/api/account/waitlist", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ report: REPORT }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, state: "joined" });
  expect(waitlistRows.get("child-1")).toEqual({ parent_id: PARENT, child_id: "child-1", report_id: REPORT, v2_attempt_id: null, province: "ON" });
  expect(mutations).toEqual(["/rest/v1/waitlist_joins"]);
  expect(cardRequests).not.toContain("/rest/v1/child_plan_states");
  expect(stripeFake.calls).toBe(0);
});

// UNI-324: the card step of a v2 report. The id is the attempt's; the step opens in every Canadian province for a child
// with a start topic, never for a "Clear" child, a check-in, or a US family while no USD price exists (R4).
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
    ["a US state while no USD price exists", TX, "placed", {}],
    ["a US state while no USD price exists", TX, "early-sign", {}],
    ["a Clear child", BC, "clear", {}],
    ["a check-in for a child who has a v2 book", BC, "placed", { report_only: true }],
  ] as const)("refuses %s (%s) before any card write", async (_case, region, status, over) => {
    v2(status, region, over);
    expect(await startCard(PARENT, ATTEMPT, "one", "account", "https://unica.test", readV2ReportEnrolment)).toEqual({ ok: true, state: "redirect", reportUrl: `/account/report/${ATTEMPT}` });
    expect(await checkReportCard(PARENT, ATTEMPT)).toEqual({ state: "redirect", reportUrl: `/account/report/${ATTEMPT}` });
    expect(cardWrites).toEqual([]);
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

  /** Both card routes, as the report page calls them: the status and body of each. */
  async function routes(report: string) {
    const post = (body: unknown) => new Request("https://unica.test/api/account/card", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const card = await cardRoute.POST(post({ report, plan: "one" }));
    const check = await cardCheckRoute.POST(post({ report }));
    return { card: { status: card.status, body: await card.json() }, check: { status: check.status, body: await check.json() } };
  }

  // R6: every country x v1 province pair through both routes. CAD needs positive evidence; (null, "other") is the
  // reviewer's case: a US family's child added through Add child must not reach the Canadian card page.
  const grid = (["CA", "US", null] as const).flatMap((country) => (["BC", "AB", "SK", "MB", "ON", "other", null] as const).map((province) => [
    country, province, country === "CA" || (country === null && province !== null && province !== "other"),
  ] as const));
  it.each(grid)("answers the card routes for a child in country %s, province %s (opens: %s)", async (country, province, opens) => {
    v2("placed", { country, subdivision: null, province });
    const answered = await routes(ATTEMPT);
    if (opens) {
      expect(answered.card).toEqual({ status: 200, body: { ok: true, state: "later" } });
      expect(answered.check.status).toBe(200);
      expect(cardWrites).toHaveLength(1);
      expect(cardWrites[0]).toMatchObject({ child_id: "child-9", report_id: null, plan: "one" });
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
    // The row keeps the attempt whose report showed the offer; a newer report's click finds it and changes nothing.
    expect(waitlistRows.get("child-9")).toEqual({ parent_id: PARENT, child_id: "child-9", report_id: null, v2_attempt_id: ATTEMPT, province: region.province });
    expect(afterResponse).toHaveLength(2);
    const routed = await routes(newer);
    expect(routed.card.status).toBe(409);
    expect(routed.check.status).toBe(409);
    expect(rpcCalls).not.toContain("report_checkout_status");
    expect(cardWrites).toEqual([]);
  });

  // UNI-383: the button of an older report, once a newer test starts the child in Level 2.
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

  const newerLowerResult = { id: NEWER, result: { status: "placed", start: { levelId: "level-2", topicId: "2-20" } } };

  it("joins once for the child whose plan ended, through their older report, without starting or changing a plan or card", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    newestAttempt = newerLowerResult;
    planStates.set("child-9", { kind: "ended" });
    planStates.set("child-sibling", { kind: "paying" });
    existingBook = true;
    savedCard = "legacy";
    expect(await postWaitlist(ATTEMPT)).toMatchObject({ status: 200, body: { state: "joined" } });
    expect(await postWaitlist(ATTEMPT)).toMatchObject({ status: 200, body: { state: "already" } });
    expect(afterResponse).toHaveLength(2);
    v2("placed", BC, { child_id: "child-sibling" });
    expect((await postWaitlist(ATTEMPT)).status).toBe(409);
    expect([...waitlistRows.values()]).toEqual([{ parent_id: PARENT, child_id: "child-9", report_id: null, v2_attempt_id: NEWER, province: "BC" }]);
    expect(mutations).toEqual(["/rest/v1/waitlist_joins", "/rest/v1/waitlist_joins"]);
    expect(stripeFake.calls).toBe(0);
    expect(rpcCalls).toEqual([]);
    expect(cardWrites).toEqual([]);
  });

  it.each([
    ["paying", null, 409], ["paused", null, 409], ["payment_failed", null, 409],
    ["unknown", null, 409], ["ending", null, 409],
    ["ending", "2099-01-01T00:00:00Z", 409], ["ending", "2020-01-01T00:00:00Z", 200],
  ] as const)("handles a %s plan ending on %s", async (kind, ends_at, status) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    newestAttempt = newerLowerResult;
    planStates.set("child-9", { kind, ends_at });
    expect((await postWaitlist(ATTEMPT)).status).toBe(status);
    expect(mutations).toEqual(status === 200 ? ["/rest/v1/waitlist_joins"] : []);
  });

  it.each(["legacy card", "v2 card", "old workbook"])("requires a latest placement without ready workbooks for a child with a %s and no plan", async history => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    savedCard = history === "legacy card" ? "legacy" : history === "v2 card" ? "v2" : null;
    existingBook = history === "old workbook";
    newestAttempt = { ...newerLowerResult, result: { status: "placed", start } };
    expect((await postWaitlist(ATTEMPT)).status).toBe(409);
    newestAttempt = { ...newerLowerResult, parent_id: "synthetic-other-parent" };
    expect((await postWaitlist(ATTEMPT)).status).toBe(409);
    newestAttempt = newerLowerResult;
    for (const unavailableStatus of ["live", "retired", null]) {
      levelStatus = unavailableStatus;
      expect((await postWaitlist(ATTEMPT)).status).toBe(409);
    }
    levelStatus = "draft";
    expect((await postWaitlist(ATTEMPT)).status).toBe(200);
    expect(mutations).toEqual(["/rest/v1/waitlist_joins"]);
  });

  it("refuses when the plan read fails", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    v2("placed", BC);
    newestAttempt = newerLowerResult;
    planReadFails = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await postWaitlist(ATTEMPT)).status).toBe(502);
    expect(mutations).toEqual([]);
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
