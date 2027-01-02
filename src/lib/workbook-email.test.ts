import { afterEach, describe, expect, it, vi } from "vitest";
import { planStartEmail, shownWorkbookEmailStatus, workbookDelivery, workbookEmail } from "@/lib/workbook-email";

afterEach(() => vi.unstubAllEnvs());

const mail = { method: "mail" as const, carrier: "Canada Post", trackingNumber: "ABC123", trackingUrl: "https://example.com/track?code=ABC123&lang=en" };
const parent = { parentName: "Priya", childName: "Asha", workbookNumber: 1 };

describe("workbook delivery details", () => {
  it("requires a carrier and tracking number for mail", () => {
    expect(workbookDelivery(mail)).toEqual(mail);
    expect(workbookDelivery({ ...mail, trackingNumber: " " })).toBeNull();
    expect(workbookDelivery({ ...mail, carrier: "" })).toBeNull();
    expect(workbookDelivery({ ...mail, trackingUrl: "" })).toEqual({ ...mail, trackingUrl: "" });
  });
  it("keeps hand delivery free of old tracking fields", () => {
    expect(workbookDelivery({ ...mail, method: "hand" })).toEqual({ method: "hand" });
  });
  it.each(["javascript:alert(1)", "http://example.com", "https://user:password@example.com", "not a link"])("rejects an unsafe tracking link: %s", (trackingUrl) => {
    expect(workbookDelivery({ ...mail, trackingUrl })).toBeNull();
  });
  it("rejects control characters and oversized fields", () => {
    expect(workbookDelivery({ ...mail, trackingNumber: "A\nB" })).toBeNull();
    expect(workbookDelivery({ ...mail, carrier: "x".repeat(81) })).toBeNull();
    expect(workbookDelivery({ ...mail, trackingNumber: "x".repeat(101) })).toBeNull();
    expect(workbookDelivery(null)).toBeNull();
    expect(workbookDelivery({ method: "other" })).toBeNull();
  });
});

describe("workbook emails", () => {
  it("previews a numbered ready notice without tracking or a dispatch claim", () => {
    const email = workbookEmail({ ...parent, workbookNumber: 2, kind: "ready", delivery: null });
    for (const format of [email.text, email.html]) expect(format).not.toContain("tracking number");
    expect(() => workbookEmail({ ...parent, workbookNumber: 0, kind: "ready", delivery: null })).toThrow();
  });
  it("the welcome makes no delivery estimate and no dispatch claim, and gives no old notices", () => {
    const message = workbookEmail({ ...parent, kind: "welcome", delivery: null });
    for (const old of ["5 to 7 days", "2 to 3 weeks", "local hand delivery", "tracking", "You have nothing to do right now", "feedback"]) expect(message.text).not.toContain(old);
  });
  it("the founders sign every notice", () => {
    for (const kind of ["welcome", "ready", "dispatch"] as const) {
      const email = workbookEmail({ ...parent, kind, delivery: kind === "dispatch" ? { method: "hand" } : null });
      expect(email.text).toContain("Thank you,\nCedric and Savar\nCo-founders, Unica Learning");
      expect(email.text).not.toContain("The Unica Learning team");
    }
  });
  it("keeps the carrier and tracking number as text and links the tracking page from the button", () => {
    const message = workbookEmail({ ...parent, kind: "dispatch", delivery: mail });
    expect(message.text).toContain("Asha's Workbook 1 is on its way by Canada Post. Your tracking number is ABC123.");
    expect(message.text).toContain("Track the workbook: https://example.com/track?code=ABC123&lang=en");
    expect(message.html).toContain('href="https://example.com/track?code=ABC123&amp;lang=en"');
    expect(message.text).not.toContain("https://unicalearning.com/account/scan");
  });
  it("describes hand delivery without inventing tracking or an arrival time", () => {
    const message = workbookEmail({ ...parent, kind: "dispatch", delivery: { method: "hand" } });
    expect(message.text).toContain("on its way by hand delivery");
    expect(message.text).not.toContain("tracking");
    expect(message.text).not.toContain("arrived");
  });
  it("escapes family names and tracking text in HTML", () => {
    const message = workbookEmail({ ...parent, parentName: '<img src=x onerror="alert(1)">', childName: "<script>Asha</script>", kind: "dispatch", delivery: { ...mail, trackingNumber: "<b>123</b>" } });
    expect(message.html).not.toContain("<script>");
    expect(message.html).not.toContain("<img src=x");
    expect(message.html).toContain("&lt;b&gt;123&lt;/b&gt;");
  });
  it("refuses an incomplete dispatch", () => {
    expect(() => workbookEmail({ ...parent, kind: "dispatch", delivery: null })).toThrow();
    expect(() => workbookEmail({ ...parent, workbookNumber: 0, kind: "dispatch", delivery: mail })).toThrow();
  });
  it("shows a stopped send as uncertain, not retryable", () => {
    const claimed_at = "2026-11-01T10:00:00Z";
    expect(shownWorkbookEmailStatus({ status: "sending", claimed_at }, Date.parse(claimed_at) + 599999)).toBe("sending");
    expect(shownWorkbookEmailStatus({ status: "sending", claimed_at }, Date.parse(claimed_at) + 600000)).toBe("unknown");
  });
});

describe("the plan start email", () => {
  const input = { parentName: "Sam Lee", childName: "Alex Lee", grade: 3, price: 59.99, firstCharge: "January 19, 2027", marking: false, sharedWindow: true };
  const htmlText = (html: string) => html.replace(/<!--\[if mso\]>.*?<!\[endif\]-->/g, "").replace(/<[^>]*>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

  it("sends the approved three steps, the plan terms and the founders' signature", () => {
    const message = planStartEmail(input);
    expect(message.subject).toBe("Welcome to Unica Learning: Alex's plan");
    expect(message.text).toBe(`Hi Sam,

Alex's plan has started. Your part is three things:

1. Do one day at a time. 5 days a week, in order. See the schedule (https://unicalearning.com/account/schedule)
2. Scan the finished pages. Once a day, when Alex is done. Scan pages (https://unicalearning.com/account/scan)
3. Set up Maya. Our AI Teaching Assistant, for when Alex is stuck. Set up Maya (https://unicalearning.com/account)

Watch the 3-minute video: https://unicalearning.com/getting-started

Your plan is free until January 19, 2027. Then we charge your card CAD 59.99 a month, delivery included, until you cancel. We'll email you 7 days before. To pay nothing, open your plan (https://unicalearning.com/account/plan) before January 19 and press "Cancel plan".

Questions? Reply to this email or book a free call (https://cal.com/unicalearning/15min).

Thank you,
Cedric and Savar
Co-founders, Unica Learning

Unica Learning, 16557 87A Ave, Surrey, BC V4N 5B2
unicalearning.com
You received this email about your Unica Learning program.`);
  });

  it("says the same in the html, with every link behind its words", () => {
    const { html } = planStartEmail(input);
    const text = htmlText(html);
    for (const words of [
      "Hi Sam,", "Alex's plan has started. Your part is three things:",
      "Do one day at a time5 days a week, in order. See the schedule", "Scan the finished pagesOnce a day, when Alex is done. Scan pages",
      "Set up MayaOur AI Teaching Assistant, for when Alex is stuck. Set up Maya", "Watch the 3-minute video",
      "Your plan is free until January 19, 2027. Then we charge your card CAD 59.99 a month, delivery included, until you cancel. We'll email you 7 days before. To pay nothing, open your plan before January 19 and press \"Cancel plan\".",
      "Questions? Reply to this email or book a free call.", "Cedric and Savar",
    ]) expect(text).toContain(words);
    for (const url of ["account/schedule", "account/scan", "account", "getting-started", "account/plan"]) expect(html).toContain(`href="https://unicalearning.com/${url}"`);
    expect(html).toContain('href="https://cal.com/unicalearning/15min"');
    expect(text).not.toContain("https://");
  });

  it("asks a family who already owes the first payment for no free cancellation, and promises no reminder", () => {
    for (const reminder of [undefined, true, false]) {
      const message = planStartEmail({ ...input, free: false, reminder });
      expect(message.text).toContain("Your plan is CAD 59.99 a month, delivery included, until you cancel. Your first payment was due on January 19, 2027. To cancel, open your plan (https://unicalearning.com/account/plan) and press \"Cancel plan\".");
      expect(message.text + message.html).not.toMatch(/free until|pay nothing|7 days before|first charge/i);
    }
  });

  it("leaves out the 7-day email when it will not be sent", () => {
    const message = planStartEmail({ ...input, reminder: false });
    expect(message.text).toContain('until you cancel. To pay nothing, open your plan');
    expect(message.text + message.html).not.toContain("7 days before");
  });

  it.each([0, 1, 2, 3, 9, -1, 10, NaN])("includes the Maya step only for a valid school grade of at least 3 (%s)", (grade) => {
    const message = planStartEmail({ ...input, grade }), maya = grade === 3 || grade === 9;
    for (const format of [message.text, message.html]) {
      expect(format.includes("Maya")).toBe(maya);
      expect(format).toContain(`Your part is ${maya ? "three" : "two"} things:`);
    }
  });

  it("mentions marks only when marking is open for the child", () => {
    expect(planStartEmail({ ...input, marking: true }).text).toContain("when Alex is done. Then see the marks in your account. Scan pages");
    const closed = planStartEmail(input);
    expect(closed.text + closed.html).not.toContain("marks");
  });

  it("names a US family's price in US dollars", () => {
    const us = planStartEmail({ ...input, price: 55.99, currency: "USD" });
    expect(us.text).toContain("we charge your card USD 55.99 a month");
    expect(us.text + us.html).not.toContain("CAD");
  });

  it("escapes names in the html", () => {
    const { html } = planStartEmail({ ...input, parentName: "<b>Sam", childName: "A&B<i>" });
    expect(html).toContain("Hi &lt;b&gt;Sam,");
    expect(html).toContain("A&amp;B&lt;i&gt;'s plan has started.");
    expect(html).not.toMatch(/<b>Sam|A&B<i>/);
  });
});

describe("the other workbook notices", () => {
  it("no notice links a walkthrough video, even when one is configured: the dispatch email has one action", () => {
    vi.stubEnv("ONBOARDING_WALKTHROUGH_URL", "https://video.invalid/watch");
    for (const kind of ["welcome", "ready", "dispatch"] as const) {
      const email = workbookEmail({ ...parent, kind, delivery: kind === "dispatch" ? { method: "hand" } : null });
      expect(email.text).not.toContain("walkthrough");
      expect(email.html).not.toContain("video.invalid");
    }
  });
});
