import { describe, expect, it } from "vitest";
import { createAnalytics, sanitizeProps, scrubEvent, type Client } from "@/lib/analytics";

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
