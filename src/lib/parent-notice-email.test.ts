// The approved workbook and scan notices (2026-12-11), word for word: every email and variant has the founders'
// sender, "Hi <first name>," or "Hi,", one button with nothing after it but the sign-off and footer, and HTML that says
// the same words in the same order as the plain text.
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstPagesEmail } from "@/lib/first-pages-email";
import { PARENT_NOTICE_SENDER, parentGreeting, parentNoticeEmail } from "@/lib/parent-notice-email";
import { resendFrom } from "@/lib/email-resend";
import { scanLinkEmail } from "@/lib/scan-link";
import { sheetHelpEmail } from "@/lib/sheet-help-email";
import { workbookEmail, type WelcomeTerms } from "@/lib/workbook-email";
import { workbookScanReminderEmail } from "@/lib/workbook-scan-reminder-email";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const TOKEN = "a".repeat(43);
const SIGN_OFF = "Thank you,\nCedric and Savar\nCo-founders, Unica Learning";
const ADDRESS = "Unica Learning, 16557 87A Ave, Surrey, BC V4N 5B2\nunicalearning.com";
const PROGRAM = "You received this email about your Unica Learning program.";
const ACCOUNT = "https://unicalearning.com/account";
const mail = { method: "mail" as const, carrier: "Canada Post", trackingNumber: "1234 5678 9012", trackingUrl: "https://track.invalid/p?c=1234&l=en" };
const paid = (stMatthews: boolean): WelcomeTerms => ({ kind: "paid", currency: "CAD", firstCents: 3999, monthlyCents: 7999, stMatthews });

interface Case {
  name: string;
  email: (parentName: string | null) => { subject: string; text: string; html: string };
  subject: string;
  preview: string;
  paragraphs: string[];
  button: [label: string, url: string];
  why: string;
  unsubscribe?: [label: string, url: string];
}

const welcome = (billing: string) => [
  "Thank you for choosing Unica Learning for Alex. We're preparing Alex's first workbook, and we'll email you again when it's on its way.",
  billing,
];
const dispatchSecond = "When it arrives, follow the schedule on page 2. Scan Alex's finished pages in your account after each day, and we'll use them to plan the next workbook.";

const CASES: Case[] = [
  {
    name: "E15 first pages sample",
    email: (parentName) => firstPagesEmail({ parentName, childName: "Alex", url: "https://unicalearning.com/report/r1?step=plan", unsubscribeUrl: `https://unicalearning.com/unsubscribe?t=${TOKEN}` }),
    subject: "The first pages of Alex's Workbook 1",
    preview: "The cover, the first lesson and two practice pages, attached.",
    paragraphs: [
      "We made the first pages of Alex's Workbook 1 from Alex's test: the cover, the first lesson and two practice pages. They're attached as a PDF.",
      "These are real pages from the workbook we'd mail to Alex, so you can print them and try them together.",
    ],
    button: ["Start your plan today", "https://unicalearning.com/report/r1?step=plan"],
    why: "You get this email because you asked for Alex's free math placement report.",
    unsubscribe: ["Unsubscribe", `https://unicalearning.com/unsubscribe?t=${TOKEN}`],
  },
  {
    name: "E16 welcome, January paid terms",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null, terms: paid(false) }),
    subject: "Your first workbook with Unica Learning",
    preview: "We'll email you when Alex's workbook is on its way.",
    paragraphs: welcome("Your card is saved. You weren't charged when you added it. Your first payment is CAD 39.99, charged when we confirm your first workbook has arrived. After that, it's CAD 79.99 a month."),
    button: ["See your plan", `${ACCOUNT}/plan`],
    why: PROGRAM,
  },
  {
    name: "E16 welcome, January paid terms with the St. Matthew's discount",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null, terms: paid(true) }),
    subject: "Your first workbook with Unica Learning",
    preview: "We'll email you when Alex's workbook is on its way.",
    paragraphs: welcome("Your card is saved. You weren't charged when you added it. Your first payment is CAD 39.99, charged when we confirm your first workbook has arrived. After that, it's CAD 79.99 a month. Your first payment includes your 50% St. Matthew's discount."),
    button: ["See your plan", `${ACCOUNT}/plan`],
    why: PROGRAM,
  },
  {
    name: "E16b welcome, old free-month offer (the default)",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null }),
    subject: "Your first workbook with Unica Learning",
    preview: "We'll email you when Alex's workbook is on its way.",
    paragraphs: welcome("Nothing was charged when you added your card. Your family gets one free month. It starts when your first workbook arrives."),
    button: ["See your plan", `${ACCOUNT}/plan`],
    why: PROGRAM,
  },
  {
    name: "E17 workbook ready",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "ready", workbookNumber: 2, delivery: null }),
    subject: "Alex's workbook is ready",
    preview: "We'll email you when it's on its way.",
    paragraphs: ["Alex's workbook is ready and will ship soon. We'll email you again when it's on its way."],
    button: ["Open your account", ACCOUNT],
    why: PROGRAM,
  },
  {
    name: "E18a dispatch by mail with a tracking link",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "dispatch", workbookNumber: 2, delivery: mail }),
    subject: "Alex's workbook is on its way",
    preview: "Your workbook delivery details.",
    paragraphs: ["Alex's Workbook 2 is on its way by Canada Post. Your tracking number is 1234 5678 9012.", dispatchSecond],
    button: ["Track the workbook", mail.trackingUrl],
    why: PROGRAM,
  },
  {
    name: "E18b dispatch by hand",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "dispatch", workbookNumber: 2, delivery: { method: "hand" } }),
    subject: "Alex's workbook is on its way",
    preview: "Your workbook delivery details.",
    paragraphs: ["Alex's Workbook 2 is on its way by hand delivery.", dispatchSecond],
    button: ["Open Scan pages", `${ACCOUNT}/scan`],
    why: PROGRAM,
  },
  {
    name: "E18b dispatch by mail without a tracking link",
    email: (parentName) => workbookEmail({ parentName, childName: "Alex", kind: "dispatch", workbookNumber: 2, delivery: { ...mail, trackingUrl: "" } }),
    subject: "Alex's workbook is on its way",
    preview: "Your workbook delivery details.",
    paragraphs: ["Alex's Workbook 2 is on its way by Canada Post. Your tracking number is 1234 5678 9012.", dispatchSecond],
    button: ["Open Scan pages", `${ACCOUNT}/scan`],
    why: PROGRAM,
  },
  {
    name: "E20 scan pages link",
    email: (parentName) => scanLinkEmail({ parentName, childName: "Alex", url: `${ACCOUNT}/scan` }),
    subject: "Take pictures of Alex's workbook pages",
    preview: "Open this email on your phone.",
    paragraphs: [
      "Open this email on your phone to take pictures of Alex's finished workbook pages. If your phone asks, sign in with the same account.",
      "If you didn't ask for this email, you can ignore it.",
    ],
    button: ["Open Scan pages", `${ACCOUNT}/scan`],
    why: "You get this email because you asked for the link to Scan pages.",
  },
  {
    name: "E21 scan reminder",
    email: (parentName) => workbookScanReminderEmail({ origin: "https://unicalearning.com", token: TOKEN, parentName, hasScanned: true }),
    subject: "Ready to scan your next page?",
    preview: "Send finished workbook pages from Scan pages.",
    paragraphs: ["It's been a few days since your last scan. Send finished workbook pages from Scan pages in your account, and we'll use them to plan the next workbook. You may be asked to sign in first."],
    button: ["Scan pages", `${ACCOUNT}/scan`],
    why: "You receive this reminder because your family has a delivered Unica Learning workbook.",
    unsubscribe: ["Unsubscribe from reminders", `https://unicalearning.com/unsubscribe?t=${TOKEN}`],
  },
  {
    name: "E21 scan reminder, never scanned",
    email: (parentName) => workbookScanReminderEmail({ origin: "https://unicalearning.com", token: TOKEN, parentName, hasScanned: false }),
    subject: "Ready to scan your first pages?",
    preview: "Send finished workbook pages from Scan pages.",
    paragraphs: ["Your workbook arrived a few days ago. Send finished workbook pages from Scan pages in your account, and we'll use them to plan the next workbook. You may be asked to sign in first."],
    button: ["Scan pages", `${ACCOUNT}/scan`],
    why: "You receive this reminder because your family has a delivered Unica Learning workbook.",
    unsubscribe: ["Unsubscribe from reminders", `https://unicalearning.com/unsubscribe?t=${TOKEN}`],
  },
  {
    name: "E22 extra help with a sheet",
    email: (parentName) => sheetHelpEmail({ id: "n1", skill: "fractions", child: "Alex", parentName }, "https://unicalearning.com"),
    subject: "Alex could use a hand with fractions",
    preview: "A short lesson with Maya can help it click.",
    paragraphs: ["Alex has worked on the fractions sheet three times. A short lesson with Maya, our AI Teaching Assistant, can help it click."],
    button: ["Start a lesson with Maya", `${ACCOUNT}/sheet-help/n1`],
    why: "You're receiving this because Alex is working through their Unica Learning workbook.",
  },
];

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** What Outlook for Windows (Word) reads. */
const asOutlook = (html: string) => html.replace(/<!--\[if !mso\]><!-->[\s\S]*?<!--<!\[endif\]-->/g, "").replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, "$1");
/** What every other mail app reads. */
const asOthers = (html: string) => html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "").replace(/<!--\[if !mso\]><!-->|<!--<!\[endif\]-->/g, "");
/** The words a reader sees in the HTML, in order: the hidden preview and the title are not read. */
const visible = (html: string) => decode(html.replace(/<xml>[\s\S]*?<\/xml>/, "").replace(/&#9632;/, "").replace(/<title>[^<]*<\/title>/, "").replace(/<span style="display:none[^>]*>[^<]*<\/span>/, "")
  .replace(/<br>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const words = (s: string) => s.replace(/\s+/g, " ").trim();

describe.each(CASES)("$name", (c) => {
  it.each([["Jordan Lee", "Hi Jordan,"], [null, "Hi,"], ["", "Hi,"], ["   ", "Hi,"]] as const)("says the approved words in text, for parent %j", (parentName, greeting) => {
    const email = c.email(parentName);
    expect(email.subject).toBe(c.subject);
    const unsubscribe = c.unsubscribe ? `\n${c.unsubscribe[0]}: ${c.unsubscribe[1]}` : "";
    expect(email.text).toBe([greeting, ...c.paragraphs, `${c.button[0]}: ${c.button[1]}`, SIGN_OFF, `${ADDRESS}\n${c.why}${unsubscribe}`].join("\n\n"));
    for (const old of ["Hi there", "Hello,", "Savar & Cedric", "The Unica Learning team", "Questions?", "nothing to do", "/account/feedback", "walkthrough"]) {
      expect(email.text).not.toContain(old);
    }
  });

  it("has HTML that says the same words in the same order, one button and nothing after it but the sign-off", () => {
    const email = c.email("Jordan");
    const body = words(["Hi Jordan,", ...c.paragraphs, c.button[0]].join(" "));
    // Logo, then the body, then the sign-off, then the compact footer.
    const page = words(`Unica Learning ${body} Thank you, Cedric and Savar Co-founders, Unica Learning Unica Learning · 16557 87A Ave, Surrey, BC V4N 5B2 · unicalearning.com ${c.why} ${c.unsubscribe?.[0] ?? ""}`);
    expect(visible(asOthers(email.html))).toBe(page);
    expect(visible(asOutlook(email.html))).toBe(page);
    expect(asOutlook(email.html).match(/<v:roundrect\b/g)).toHaveLength(1);
    expect(email.html).toContain(`<title>${c.subject.replace(/'/g, "&#39;")}</title>`);
    expect(email.html).toContain(`>${c.preview.replace(/'/g, "&#39;")}</span>`);
    // One dark button, and its link; the only other link is the unsubscribe link where the email has one.
    expect(email.html.match(/display:inline-block;background:#2b2622/g)).toHaveLength(1);
    expect(email.html).toContain(`href="${c.button[1].replace(/&/g, "&amp;")}"`);
    expect(email.html.match(/<a /g)).toHaveLength(c.unsubscribe ? 2 : 1);
    expect(email.html).not.toContain("<h1");
  });
});

describe("the shared format", () => {
  it("greets by first name, or says Hi, when the name is unknown", () => {
    expect(parentGreeting("  Jordan   Lee ")).toBe("Hi Jordan,");
    for (const blank of [null, undefined, "", "  "]) expect(parentGreeting(blank)).toBe("Hi,");
  });

  it("sends from Cedric and Savar, co-founders of Unica Learning", () => {
    vi.stubEnv("EMAIL_FROM", "Unica Learning <hello@unicalearning.com>");
    expect(resendFrom({ sender: PARENT_NOTICE_SENDER })).toBe('"Cedric and Savar, co-founders of Unica Learning" <hello@unicalearning.com>');
  });

  it("spaces the button like a paragraph, with no extra gap before the sign-off", () => {
    const html = asOthers(parentNoticeEmail({ subject: "s", preview: "p", parentName: "Jordan", paragraphs: ["One."], action: { label: "Go", url: "https://x.invalid/" }, why: "w" }).html);
    expect(html).toContain('<p style="margin:0 0 14px">One.</p>\n<p style="margin:18px 0;line-height:0"><a href="https://x.invalid/"');
    expect(html).toMatch(/<\/a><\/p>\n<\/td><\/tr>\n<tr><td style="padding:0 24px 32px;[^"]*">\nThank you,/);
  });

  it("keeps the postal code on one line in the footer", () => {
    const { html } = parentNoticeEmail({ subject: "s", preview: "p", paragraphs: [], action: { label: "Go", url: "https://x.invalid/" }, why: "w" });
    expect(html).toContain("Surrey, BC V4N&nbsp;5B2 · unicalearning.com");
  });

  it("escapes every dynamic value in HTML", () => {
    const email = parentNoticeEmail({
      subject: "<b>s</b>", preview: "<i>p</i>", parentName: "<img src=x onerror=alert(1)>", paragraphs: ["<script>alert(1)</script>"],
      action: { label: "<u>go</u>", url: 'https://x.invalid/"><script>' }, why: "<em>why</em>",
    });
    for (const raw of ["<script>", "<img", "<u>", "<em>", "<b>s", "<i>p", '"><script']) expect(email.html).not.toContain(raw);
    expect(email.html).toContain("Hi &lt;img,");
  });

  it("states the January terms in USD, and refuses amounts that are not whole cents", () => {
    const usd = workbookEmail({ parentName: "Jordan", childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null, terms: { kind: "paid", currency: "USD", firstCents: 2999, monthlyCents: 5999 } });
    expect(usd.text).toContain("Your first payment is USD 29.99, charged when we confirm your first workbook has arrived. After that, it's USD 59.99 a month.");
    expect(usd.text).not.toContain("St. Matthew's");
    for (const bad of [0, -1, 12.5, Number.NaN]) {
      expect(() => workbookEmail({ parentName: "Jordan", childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null, terms: { kind: "paid", currency: "CAD", firstCents: bad, monthlyCents: 7999 } })).toThrow();
    }
  });
});
