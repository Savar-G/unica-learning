import { describe, expect, it } from "vitest";
import { createAnalytics, FUNNEL_EVENT_PROPS, funnelPage, sanitizeProps, scrubEvent, type Client } from "@/lib/analytics";

// PostHog is the system boundary: a fake client records what reaches it.
function withConsent() {
  const calls: unknown[][] = [];
  const client: Client = {
    init: () => undefined,
    capture: (...args: unknown[]) => calls.push(args),
    reset: () => undefined,
    opt_in_capturing: () => undefined,
    opt_out_capturing: () => undefined,
  };
  const analytics = createAnalytics({
    key: "test",
    load: async () => client,
    getConsent: () => "granted",
    subscribe: () => () => undefined,
    clearStorage: () => undefined,
    whenIdle: (run) => run(),
  });
  return { analytics, calls };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("events sent as the page goes away (#72)", () => {
  it("go to PostHog at once with the sendBeacon transport", async () => {
    const { analytics, calls } = withConsent();
    analytics.track("test_stop", { status: "closed" }, { beacon: true });
    await settle();
    expect(calls).toEqual([["test_stop", { status: "closed" }, { transport: "sendBeacon", send_instantly: true }]]);
  });

  it("other events keep PostHog's normal transport, which retries after a dropped connection", async () => {
    const { analytics, calls } = withConsent();
    analytics.track("test_stop", { status: "offline" });
    await settle();
    expect(calls).toEqual([["test_stop", { status: "offline" }]]);
  });
});

describe("the admin area sends nothing (#77)", () => {
  // The visitor accepted analytics; `path` is the page they are on.
  function onPage(start: string) {
    const page = { path: start };
    const calls: unknown[][] = [];
    const loads: string[] = [];
    let config: { before_send?: (event: unknown) => unknown } = {};
    const client: Client = {
      init: (_key, c) => { config = c as typeof config; },
      capture: (...args: unknown[]) => calls.push(args),
      reset: () => undefined,
      opt_in_capturing: () => undefined,
      opt_out_capturing: () => undefined,
    };
    const analytics = createAnalytics({
      key: "test",
      load: async () => { loads.push(page.path); return client; },
      getConsent: () => "granted",
      subscribe: () => () => undefined,
      clearStorage: () => undefined,
      whenIdle: (run) => run(),
      path: () => page.path,
    });
    return { analytics, calls, loads, page, beforeSend: (event: unknown) => config.before_send?.(event) };
  }

  it("does not load PostHog on an admin page, and drops its events", async () => {
    for (const path of ["/account/scan", "/api/account/scans/private/image", "/admin", "/admin/assessments/1", "/%61dmin/parents", "/api/admin/families"]) {
      const { analytics, calls, loads } = onPage(path);
      analytics.begin();
      analytics.track("report_open", { src: "account" });
      await settle();
      expect(loads).toEqual([]);
      expect(calls).toEqual([]);
    }
  });

  it("drops what PostHog sends by itself after the visitor moves on to an admin page", async () => {
    const { analytics, calls, page, beforeSend } = onPage("/account");
    analytics.track("report_open", { src: "account" });
    await settle();
    expect(calls).toEqual([["report_open", { src: "account" }]]);
    const pageview = { properties: { $current_url: "https://unicalearning.com/admin" } };
    expect(beforeSend(pageview)).toBeNull();
    expect(beforeSend({ properties: { $current_url: "https://unicalearning.com/account" } })).not.toBeNull();
    page.path = "/admin";
    expect(beforeSend(pageview)).toBeNull();
    analytics.track("waitlist_join", { src: "account" });
    await settle();
    expect(calls).toHaveLength(1);
  });

  it("still tracks pages whose name only starts with the same letters", async () => {
    const { analytics, calls } = onPage("/administer");
    analytics.track("cta_click");
    await settle();
    expect(calls).toEqual([["cta_click", {}]]);
  });

  it("removes the previous admin page and its timing from a later public pageview", async () => {
    const { analytics, beforeSend } = onPage("/");
    analytics.begin();
    await settle();
    const event = { properties: {
      $current_url: "https://unicalearning.com/",
      $prev_pageview_pathname: "/admin/parents/11111111-1111-4111-8111-111111111111",
      $prev_pageview_id: "admin-view-id",
      $prev_pageview_duration: 42,
      $prev_pageview_max_scroll_percentage: 0.8,
    } };
    expect(beforeSend(event)).toEqual({ properties: { $current_url: "https://unicalearning.com/" } });
  });
});

// R349-3: a page's QR code (/tutor/p/<token>) never reaches PostHog with its token, in any URL or path field.
describe("QR tokens in analytics", () => {
  it("are hidden in the current URL, the path, the previous page and the referrer", () => {
    const event = scrubEvent({
      properties: {
        $current_url: "https://unicalearning.com/tutor/p/nonuuid_test_qr_token_12345?x=1",
        $pathname: "/tutor/p/nonuuid_test_qr_token_12345",
        $prev_pageview_pathname: "/Tutor/p/nonuuid_test_qr_token_12345/",
        $referrer: "https://unicalearning.com/tutor/p/nonuuid_test_qr_token_12345",
        $initial_current_url: "https://unicalearning.com/%74utor/p/nonuuid_test_qr_token_12345",
      },
      $set_once: { $initial_pathname: "/tutor/p/nonuuid_test_qr_token_12345" },
    });
    expect(JSON.stringify(event)).not.toContain("nonuuid_test_qr_token");
    expect(event.properties).toMatchObject({
      $current_url: "https://unicalearning.com/tutor/p/token",
      $pathname: "/tutor/p/token",
      $prev_pageview_pathname: "/Tutor/p/token/",
      $referrer: "https://unicalearning.com/",
    });
  });

  it("leaves other paths alone", () => {
    const event = scrubEvent({ properties: { $pathname: "/tutor", $current_url: "https://unicalearning.com/account/report/abc" } });
    expect(event.properties).toEqual({ $pathname: "/tutor", $current_url: "https://unicalearning.com/account/report/abc" });
  });
});

describe("report reading properties", () => {
  it("lets the reading properties through and still drops personal fields", () => {
    expect(sanitizeProps({ section: "found", depth: 75, seconds: 42, status: "placed", report_key: "0b7b2f1e-8a4c-4f0e-9d3a-5c1e2b7a9f10", email: "a@b.c", grade: 4, childName: "Sam" }))
      .toEqual({ section: "found", depth: 75, seconds: 42, status: "placed", report_key: "0b7b2f1e-8a4c-4f0e-9d3a-5c1e2b7a9f10" });
  });
});

describe("the launch funnel's events in PostHog's last gate (UNI-332)", () => {
  const ATTEMPT = "11111111-2222-4333-8444-555555555555";
  const EMAIL = "parent@example.com";
  const TOKEN = "t".repeat(43);

  /** The real before_send of a page on `path`, with consent. */
  async function beforeSendOn(path: string) {
    let config: { before_send?: (event: unknown) => unknown } = {};
    const client: Client = {
      init: (_key, c) => { config = c as typeof config; },
      capture: () => undefined,
      reset: () => undefined,
      opt_in_capturing: () => undefined,
      opt_out_capturing: () => undefined,
    };
    const analytics = createAnalytics({
      key: "test", load: async () => client, getConsent: () => "granted", subscribe: () => () => undefined,
      clearStorage: () => undefined, whenIdle: (run) => run(), path: () => path,
    });
    analytics.sync();
    await settle();
    return (event: unknown) => config.before_send!(event) as { event: string; properties: Record<string, unknown>; $set?: unknown; $set_once?: unknown } | null;
  }

  /** An event as posthog-js builds it before before_send: the SDK's page, campaign, referrer and device fields too. */
  const sdkEvent = (event: string, own: Record<string, unknown>, page = `https://unicalearning.com/account/report/${ATTEMPT}?utm_source=${EMAIL}`) => ({
    uuid: "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
    event,
    timestamp: new Date("2026-12-07T18:00:00.000Z"),
    properties: {
      ...own,
      token: "phc_project_key", distinct_id: "0193a1b2-anon", $device_id: "0193a1b2-anon", $session_id: "0193a1b2-session", $window_id: "0193a1b2-window",
      $lib: "web", $lib_version: "1.300.0", $insert_id: "abc123", $time: 1_765_130_400, $process_person_profile: false, $is_identified: false,
      $host: "unicalearning.com", $current_url: page, $pathname: new URL(page).pathname,
      $referrer: `https://unicalearning.com/start/resume?attempt=${ATTEMPT}&token=${TOKEN}`, $referring_domain: "unicalearning.com",
      utm_source: EMAIL, utm_campaign: `grade-5-${EMAIL}`, gclid: "Cj0KCQiA", $session_entry_utm_source: EMAIL, $session_entry_url: page,
      $session_entry_pathname: `/account/report/${ATTEMPT}`, $session_entry_referrer: "https://mail.example.com/", $initial_utm_source: EMAIL,
      $initial_current_url: page, $raw_user_agent: "Mozilla/5.0 (Macintosh)", $browser: "Chrome", $os: "Mac OS X", $device_type: "Desktop",
      $screen_height: 900, $timezone: "America/Vancouver", $browser_language: "en-CA", $prev_pageview_pathname: `/account/report/${ATTEMPT}`,
      $pageview_id: "0193a1b2-view", email: EMAIL, grade: 5, attemptId: ATTEMPT, level: "L5", name: "Asha",
    },
    $set: { $initial_utm_source: EMAIL, email: EMAIL },
    $set_once: { $initial_current_url: page, $initial_referrer: "https://mail.example.com/" },
  });

  const SDK_KEPT = {
    token: "phc_project_key", distinct_id: "0193a1b2-anon", $device_id: "0193a1b2-anon", $session_id: "0193a1b2-session", $window_id: "0193a1b2-window",
    $lib: "web", $lib_version: "1.300.0", $insert_id: "abc123", $time: 1_765_130_400, $process_person_profile: false, $is_identified: false,
    $host: "unicalearning.com",
  };

  /** No email, attempt id, token, query string or grade survives anywhere in what reaches PostHog. */
  function expectNothingPrivate(sent: unknown) {
    const text = JSON.stringify(sent);
    for (const secret of [EMAIL, "%40", ATTEMPT, TOKEN, "utm_", "?", "#", "grade", "Asha", "L5", "mail.example.com", "Mozilla", "Vancouver"]) {
      expect(text).not.toContain(secret);
    }
  }

  it("keeps only the event's own props and what PostHog needs, with no id or query in the page", async () => {
    const beforeSend = await beforeSendOn(`/account/report/${ATTEMPT}`);
    const sent = beforeSend(sdkEvent("placement_test_flagged", { status: "gated" }));
    expect(sent).toEqual({
      uuid: "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", event: "placement_test_flagged", timestamp: new Date("2026-12-07T18:00:00.000Z"),
      properties: { status: "gated", ...SDK_KEPT, $current_url: "https://unicalearning.com/account/report/[id]", $pathname: "/account/report/[id]" },
    });
    expectNothingPrivate(sent);
  });

  it.each([
    ["placement_test_started", { channel: "phone" }],
    ["placement_test_finished", { channel: "computer", status: "early-sign" }],
    ["placement_questions_asked", { channel: "phone", count: 20 }],
    ["placement_early_sign", { channel: "computer" }],
    ["placement_email_entered", { channel: "phone", src: "code" }],
  ] as const)("strips the SDK's private fields from %s on the test pages", async (event, own) => {
    const page = `https://unicalearning.com/start/resume?attempt=${ATTEMPT}&token=${TOKEN}&utm_source=${encodeURIComponent(EMAIL)}#q`;
    const beforeSend = await beforeSendOn("/start/resume");
    const sent = beforeSend(sdkEvent(event, { ...own, src: "src" in own ? own.src : "leak@example.com" }, page));
    expect(sent?.properties).toEqual({ ...own, ...SDK_KEPT, $current_url: "https://unicalearning.com/start/resume", $pathname: "/start/resume" });
    expect(sent).not.toHaveProperty("$set");
    expect(sent).not.toHaveProperty("$set_once");
    expectNothingPrivate(sent);
  });

  it("drops a placement event it does not know, and an own prop that holds an address", async () => {
    const beforeSend = await beforeSendOn("/start/test");
    expect(beforeSend(sdkEvent("placement_grade_seen", { channel: "phone" }))).toBeNull();
    const sent = beforeSend(sdkEvent("placement_email_entered", { channel: "phone", src: EMAIL }));
    expect(sent?.properties).not.toHaveProperty("src");
    expectNothingPrivate(sent);
  });

  it("leaves other events to the usual scrub", async () => {
    const beforeSend = await beforeSendOn("/account");
    const sent = beforeSend({ event: "report_open", properties: { src: "email", $current_url: "https://unicalearning.com/account?x=1", $browser: "Chrome" } });
    expect(sent?.properties).toEqual({ src: "email", $current_url: "https://unicalearning.com/account", $browser: "Chrome" });
  });

  it("reads report, resume, encoded and token pages without their ids", () => {
    expect(funnelPage(`https://unicalearning.com/account/report/${ATTEMPT}?ready=1`)).toEqual({ url: "https://unicalearning.com/account/report/[id]", path: "/account/report/[id]" });
    expect(funnelPage(`/account//report/${encodeURIComponent(EMAIL)}/x`)?.path).toBe("/account//report/[id]/x");
    expect(funnelPage(`https://unicalearning.com/start/test/${ATTEMPT}`)?.path).toBe("/start/test/[id]");
    expect(funnelPage(`https://unicalearning.com/tutor/p/${TOKEN}`)?.path).toBe("/tutor/p/token");
    expect(funnelPage(`https://unicalearning.com/start/resume?attempt=${ATTEMPT}#token=${TOKEN}`)).toEqual({ url: "https://unicalearning.com/start/resume", path: "/start/resume" });
    expect(Object.keys(FUNNEL_EVENT_PROPS).every((event) => event.startsWith("placement_"))).toBe(true);
  });
});
