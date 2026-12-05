import { describe, expect, it } from "vitest";
import { redactPathTokens, redactUrlTokens } from "@/lib/url-tokens";
import { scrubAnalyticsEvent, scrubSpeedEvent } from "@/components/site-analytics";

// QR tokens never leave the site in analytics addresses (#301, reviews R349-3 and R349-4).
describe("QR token redaction", () => {
  it("replaces the token in a full address and keeps the rest", () => {
    expect(redactUrlTokens("https://unicalearning.com/tutor/p/abc123SECRET?x=1#y")).toBe("https://unicalearning.com/tutor/p/token?x=1#y");
  });
  it("handles encoded and mixed-case paths", () => {
    expect(redactUrlTokens("https://unicalearning.com/%74utor/p/abc123SECRET")).not.toContain("abc123SECRET");
    expect(redactUrlTokens("https://unicalearning.com/TUTOR/P/abc123SECRET")).not.toContain("abc123SECRET");
  });
  it("replaces a token held in a query value, such as the sign-in page's next address", () => {
    expect(redactUrlTokens("https://unicalearning.com/sign-in?next=%2Ftutor%2Fp%2Fabc123SECRET")).not.toContain("abc123SECRET");
    expect(redactUrlTokens("https://unicalearning.com/sign-in?next=/tutor/p/abc123SECRET")).toContain("next=%2Ftutor%2Fp%2Ftoken");
  });
  // A test's resume link holds its token in the query (UNI-321 S2); a sign-in link and an unsubscribe link hold theirs in `t`.
  it.each([
    ["https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555&token=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde", "https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555&token=redacted"],
    ["https://unicalearning.com/start/resume?TOKEN=SECRET&token=SECRET2", "https://unicalearning.com/start/resume?TOKEN=redacted&token=redacted"],
    ["https://unicalearning.com/sign-in/link?t=SECRET", "https://unicalearning.com/sign-in/link?t=redacted"],
    ["https://unicalearning.com/unsubscribe?t=SECRET#x", "https://unicalearning.com/unsubscribe?t=redacted#x"],
    ["/start/resume?attempt=a&token=SECRET", "/start/resume"],
    ["/start/resume?attempt=a&%74oken=SECRET", "/start/resume"],
    ["/start/resume?attempt=a&%54=SECRET", "/start/resume"],
    ["/start/resume?attempt=a", "/start/resume?attempt=a"],
  ])("replaces a credential query value in %s", (url, clean) => {
    expect(redactUrlTokens(url)).toBe(clean);
    expect(redactUrlTokens(url)).not.toContain("SECRET");
  });
  it("leaves other addresses unchanged", () => {
    expect(redactUrlTokens("https://unicalearning.com/account")).toBe("https://unicalearning.com/account");
    expect(redactPathTokens("/tutor")).toBe("/tutor");
  });
  const view = (url: string) => scrubAnalyticsEvent({ type: "pageview", url } as Parameters<typeof scrubAnalyticsEvent>[0]);
  it("drops every Vercel Analytics event on a desk or QR page", () => {
    expect(view("https://unicalearning.com/account/scan?child=private")).toBeNull();
    expect(view("https://unicalearning.com/api/account/scans/private/image")).toBeNull();
    expect(view("https://unicalearning.com/tutor/p/abc123SECRET")).toBeNull();
    expect(view("https://unicalearning.com/%74utor/p/abc123SECRET")).toBeNull();
    expect(view("https://unicalearning.com/tutor")).toBeNull();
  });
  it("drops a sign-in redirect whose next address holds a QR token, plain or encoded", () => {
    expect(view("https://unicalearning.com/sign-in?next=/tutor/p/abc123SECRET")).toBeNull();
    expect(view("https://unicalearning.com/sign-in?next=%2Ftutor%2Fp%2Fabc123SECRET")).toBeNull();
    expect(view("https://unicalearning.com/sign-in?next=%252Ftutor%252Fp%252Fabc123SECRET")).toBeNull();
  });
  it("sends a test page view without its resume token", () => {
    const url = "https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555&token=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";
    expect(view(url)?.url).toBe("https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555&token=redacted");
    expect(view("https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555")?.url).toBe("https://unicalearning.com/start/resume?attempt=11111111-2222-4333-8444-555555555555");
  });
  it("keeps other page views as they are", () => {
    expect(view("https://unicalearning.com/account")?.url).toBe("https://unicalearning.com/account");
    expect(view("https://unicalearning.com/sign-in?next=/account")?.url).toBe("https://unicalearning.com/sign-in?next=/account");
  });
  const vital = (url: string) => scrubSpeedEvent({ type: "vital", url });
  it("drops every Speed Insights event on a desk or QR page", () => {
    expect(vital("https://unicalearning.com/account/scan")).toBeNull();
    expect(vital("https://unicalearning.com/tutor/p/abc123SECRET")).toBeNull();
    expect(vital("https://unicalearning.com/sign-in?next=%2Ftutor%2Fp%2Fabc123SECRET")).toBeNull();
  });
  it("sends Speed Insights the page without its query or hash", () => {
    expect(vital("https://unicalearning.com/thank-you?session_id=cs_live_SECRET#x")?.url).toBe("https://unicalearning.com/thank-you");
    expect(vital("https://unicalearning.com/unsubscribe?token=SECRET")?.url).toBe("https://unicalearning.com/unsubscribe");
    expect(vital("https://unicalearning.com/account")?.url).toBe("https://unicalearning.com/account");
  });
});
