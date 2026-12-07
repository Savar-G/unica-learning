import { describe, expect, it } from "vitest";
import { DATA_COLLECTION, sharedOptions } from "@/lib/sentry-options";
import { replayAllowed, scrubEvent, scrubLog, scrubMetric, scrubRecordingEvent, scrubSpan, scrubText, scrubUrl, stripElementLabels, type ScrubbableEvent } from "@/lib/sentry-scrub";

const QR = "/tutor/p/AbCdEf0123456789xyz";

describe("scrubUrl", () => {
  it("drops the query and the hash", () => {
    expect(scrubUrl("https://unicalearning.com/thank-you?session_id=cs_live_123&from=report#x")).toBe("https://unicalearning.com/thank-you");
    expect(scrubUrl("/unsubscribe?token=abc")).toBe("/unsubscribe");
  });
  it("replaces a QR token, the scan pages and admin records", () => {
    expect(scrubUrl(`https://unicalearning.com${QR}`)).toBe("https://unicalearning.com/tutor/p/token");
    expect(scrubUrl("/admin/children/1b4e28ba-2fa1-11d2-883f-0016d3cca427")).toBe("/admin");
    expect(scrubUrl("/account/scan/abc")).toBe("/account/scan");
  });
  it("keeps an ordinary page", () => {
    expect(scrubUrl("https://unicalearning.com/pricing")).toBe("https://unicalearning.com/pricing");
  });
});

describe("scrubText", () => {
  it("hides emails, bearer values and long tokens", () => {
    const out = scrubText("send to jane.doe+kid@example.com with Bearer sk_live_abcdefghijklmnop and eyJhbGciOiJIUzI1NiJ9.payload.sig");
    expect(out).not.toContain("jane.doe");
    expect(out).not.toContain("sk_live");
    expect(out).not.toContain("eyJhbGci");
    expect(out).toContain("[email]");
  });
  it("keeps a UUID, our own id", () => {
    expect(scrubText("child 1b4e28ba-2fa1-11d2-883f-0016d3cca427 failed")).toContain("1b4e28ba-2fa1-11d2-883f-0016d3cca427");
  });
});

describe("scrubEvent", () => {
  function event(): ScrubbableEvent {
    return {
      message: `failed at https://unicalearning.com${QR}?next=/x for parent@example.com`,
      transaction: "/thank-you?session_id=cs_1",
      request: { url: "https://unicalearning.com/report?src=email", query_string: "src=email", data: { answer: "42" }, cookies: { sb: "x" }, headers: { cookie: "sb=x", authorization: "Bearer y", "user-agent": "UA", "x-forwarded-for": "1.2.3.4" } },
      exception: { values: [{ value: "no row for kid@example.com", stacktrace: { frames: [{ vars: { childName: "Iris" } }] } }] },
      breadcrumbs: [
        { category: "console", message: "child answer 42" },
        { category: "fetch", data: { url: "/api/account/card?ref=abc", method: "POST", request_body: "{}" } },
        { category: "navigation", data: { from: QR, to: "/account?reminder=r1" } },
      ],
      user: { id: "parent-1", email: "parent@example.com", ip_address: "1.2.3.4" },
      tags: { page: `https://unicalearning.com${QR}` },
    };
  }

  it("removes bodies, cookies, query strings, private headers, frame variables and console lines", () => {
    const out = scrubEvent(event());
    expect(out.request).toEqual({ url: "https://unicalearning.com/report", headers: { "user-agent": "UA" } });
    expect(out.exception?.values?.[0].stacktrace?.frames?.[0].vars).toBeUndefined();
    expect(out.breadcrumbs?.map((b) => b.category)).toEqual(["fetch", "navigation"]);
    expect(out.breadcrumbs?.[0].data).toEqual({ url: "/api/account/card", method: "POST" });
    expect(out.transaction).toBe("/thank-you");
  });

  it("keeps no email, QR token or address detail anywhere", () => {
    const text = JSON.stringify(scrubEvent(event()));
    expect(text).not.toMatch(/@example\.com/);
    expect(text).not.toContain("AbCdEf0123456789xyz");
    expect(text).not.toContain("reminder=");
    expect(text).not.toContain("1.2.3.4");
    expect(text).not.toContain("Iris");
  });

  it("keeps only the pseudonymous user id", () => {
    expect(scrubEvent(event()).user).toEqual({ id: "parent-1" });
    expect(scrubEvent({ user: { email: "a@b.co" } }).user).toEqual({});
  });
});

describe("scrubLog", () => {
  it("cleans the message and drops the printed arguments", () => {
    const log = scrubLog({ message: "[reminders] sent to mom@example.com", attributes: { "sentry.message.parameter.0": { name: "Iris" }, "url.full": "https://unicalearning.com/x?y=1" } });
    expect(log.message).toBe("[reminders] sent to [email]");
    expect(log.attributes).toEqual({ "url.full": "https://unicalearning.com/x" });
  });
});

describe("scrubSpan", () => {
  it("drops AI content, database statements and bodies, and cleans addresses", () => {
    const span = scrubSpan({
      name: `GET ${QR}`,
      attributes: {
        "gen_ai.input.messages": "[{\"content\":\"the child wrote 7\"}]",
        "gen_ai.output.messages": "x",
        "gen_ai.request.model": "anthropic/claude-sonnet-5.5",
        "gen_ai.usage.input_tokens": 120,
        "db.query.text": "select * from children where name = 'Iris'",
        "http.request.body.size": 20,
        "url.full": "https://abc.supabase.co/rest/v1/children?parent_id=eq.123",
        "url.query": "parent_id=eq.123",
      },
    });
    expect(span.name).toBe("GET /tutor/p/token");
    expect(span.attributes).toEqual({
      "gen_ai.request.model": "anthropic/claude-sonnet-5.5",
      "gen_ai.usage.input_tokens": 120,
      "url.full": "https://abc.supabase.co/rest/v1/children",
    });
  });
});

describe("replayAllowed", () => {
  it.each(["/", "/pricing", "/start", "/sign-in", "/account", "/account/plan", "/account/progress/abc", "/thank-you", "/?utm_source=meta&utm_medium=paid", "https://unicalearning.com/pricing"])("records on %s", (path) => {
    expect(replayAllowed(path)).toBe(true);
  });
  it.each(["/tutor", QR, "/TUTOR/p/x", "/%74utor", "/admin", "/admin/dashboard", "/account/test/abc", "/account/start/abc", "/account/scan", "/account/scan/results", "/sign-in?next=%2Ftutor%2Fp%2Fabc",
    "/sign-in/link?t=abc", "/unsubscribe?token=x", "/thank-you?session_id=cs_1", "/account?reminder=r1", "/report?src=email", "/?gclid=x", "/pricing#plan",
    "/start/test", "/start/resume", "/start/resume?attempt=11111111-2222-4333-8444-555555555555", "/START/test", "https://unicalearning.com/start/test?utm_source=meta"])("never records on %s", (path) => {
    expect(replayAllowed(path)).toBe(false);
  });
});

const selector = 'div.shell > button.pill[aria-label="Iris. Change child"][title=\'Iris\'][data-x=y]';

describe("element labels", () => {
  it("strips attribute values and keeps tag, id and classes", () => {
    expect(stripElementLabels(selector)).toBe("div.shell > button.pill");
  });
  it("removes a name from a click breadcrumb", () => {
    const out = scrubEvent({ breadcrumbs: [{ category: "ui.click", message: selector }] });
    expect(JSON.stringify(out)).not.toContain("Iris");
  });
  it("removes a name from an interaction span and keeps a route name with brackets", () => {
    expect(scrubSpan({ name: selector, attributes: { "sentry.op": "ui.interaction.click" } }).name).toBe("div.shell > button.pill");
    expect(scrubSpan({ name: "GET /account/progress/[child]", attributes: { "sentry.op": "http.server" } }).name).toBe("GET /account/progress/[child]");
  });
});

describe("scrubRecordingEvent", () => {
  it("cleans page addresses and click labels in replay meta and breadcrumb events", () => {
    const meta = scrubRecordingEvent({ type: 4, data: { href: "https://unicalearning.com/sign-in/link?t=secret", width: 390 } });
    expect(meta.data).toEqual({ href: "https://unicalearning.com/sign-in/link", width: 390 });
    const crumb = scrubRecordingEvent({ type: 5, data: { tag: "breadcrumb", payload: { category: "ui.click", message: selector, data: { from: QR, to: "/account?reminder=r1" } } } });
    const text = JSON.stringify(crumb);
    expect(text).not.toContain("Iris");
    expect(text).not.toContain("reminder=");
    expect(text).not.toContain("AbCdEf0123456789xyz");
  });
  it("leaves page snapshots alone", () => {
    const snapshot = { type: 2, data: { node: { href: "/x?y=1" } } };
    expect(scrubRecordingEvent(snapshot)).toEqual({ type: 2, data: { node: { href: "/x?y=1" } } });
  });
});

it("removes Slack webhook credentials from URLs, span names, and free error text", () => {
  const webhook = "https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret";
  expect(scrubUrl(webhook)).toBe("https://hooks.slack.com/services/[hidden]");
  expect(scrubText(`request failed: ${webhook}`)).not.toContain("synthetic-secret");
});

describe("DATA_COLLECTION privacy contract", () => {
  it("keeps every SDK v11 automatic PII/content collector explicitly disabled", () => {
    expect(DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { allow: ["user-agent", "content-type", "accept", "content-length"] },
        response: { allow: ["content-type", "content-length"] },
      },
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
      stackFrameVariables: false,
    });
  });

  it("attaches DATA_COLLECTION and all four scrubbers in sharedOptions", () => {
    const opts = sharedOptions({ VERCEL_ENV: "production" }, "server");
    expect(opts.dataCollection).toBe(DATA_COLLECTION);
    expect(opts.beforeSend).toBe(scrubEvent);
    expect(opts.beforeSendLog).toBe(scrubLog);
    expect(opts.beforeSendSpan).toBe(scrubSpan);
    expect(opts.beforeSendMetric).toBe(scrubMetric);
  });

  it("scrubs raw and percent-encoded emails in URL paths and malformed percent-escape messages", () => {
    expect(scrubUrl("https://unicalearning.com/parent/mom@example.com/plan?x=1")).toBe("https://unicalearning.com/parent/[email]/plan");
    expect(scrubUrl("/parent/mom%40example.com/plan")).toBe("/parent/[email]/plan");
    expect(scrubUrl("/parent/mom%2Btag%40example.com/plan")).toBe("/parent/[email]/plan");
    // Malformed percent escapes in paths fail closed in redactPathTokens without leaking the email.
    const malformed = scrubUrl("/parent/mom%40example.com/at-55%-capacity");
    expect(malformed).not.toContain("mom");
    expect(malformed).not.toContain("example.com");
    expect(scrubText("lookup mom%40example.com at 55% capacity")).toBe("lookup [email] at 55% capacity");
  });
});
