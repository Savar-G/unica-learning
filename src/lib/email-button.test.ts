import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { authEmail } from "@/lib/auth-email";
import { emailButtonHtml, emailButtonLinkHtml, emailButtonWidth } from "@/lib/email-brand";
import { firstPagesEmail } from "@/lib/first-pages-email";
import { waitlistEmail } from "@/lib/founder-emails";
import { scanLinkEmail } from "@/lib/scan-link";
import { sheetHelpEmail } from "@/lib/sheet-help-email";
import { linkEmail } from "@/lib/sign-in-link";
import { workbookScanReminderEmail } from "@/lib/workbook-scan-reminder-email";

vi.mock("server-only", () => ({}));

/** What Outlook for Windows (Word) reads: [if mso] blocks opened, [if !mso] blocks dropped. */
const asOutlook = (html: string) => html.replace(/<!--\[if !mso\]><!-->[\s\S]*?<!--<!\[endif\]-->/g, "").replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, "$1");
/** What every other mail app reads: [if mso] blocks are comments, [if !mso] content shows. */
const asOthers = (html: string) => html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "").replace(/<!--\[if !mso\]><!-->|<!--<!\[endif\]-->/g, "");
/** A link drawn as a button: a background colour on the link itself. Word shows it as highlighted text. */
const LINK_BUTTON = /<a\b[^>]*style="[^"]*background[^"]*"/;

describe("the shared email button", () => {
  it("gives Outlook for Windows a VML button and every other app the same padded link", () => {
    expect(emailButtonHtml("Start your plan today", "https://example.invalid/r?a=1&t=x")).toBe(
      '<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:4px 0 18px">'
      + '<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="https://example.invalid/r?a=1&amp;t=x" style="height:47px;v-text-anchor:middle;width:221px" arcsize="13%" stroke="f" fillcolor="#2b2622">'
      + '<w:anchorlock/><center style="color:#ffffff;font-family:\'Segoe UI\',Arial,sans-serif;font-size:16px;font-weight:bold">Start your plan today</center></v:roundrect>'
      + '</td></tr></table><![endif]-->'
      + '<!--[if !mso]><!--><p style="margin:18px 0;line-height:0"><a href="https://example.invalid/r?a=1&amp;t=x" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600;font-size:16px;line-height:1.2">Start your plan today</a></p><!--<![endif]-->',
    );
  });

  it("keeps the #1686 spacing for every app but Outlook for Windows", () => {
    // Gmail, Apple Mail and Outlook on the web and Mac see exactly the button #1686 approved.
    expect(asOthers(emailButtonHtml("See Asha's report", "https://example.invalid/r"))).toBe(
      '<p style="margin:18px 0;line-height:0"><a href="https://example.invalid/r" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600;font-size:16px;line-height:1.2">See Asha&#39;s report</a></p>',
    );
    expect(asOutlook(emailButtonHtml("See Asha's report", "https://example.invalid/r"))).toMatch(/^<table [^>]*><tr><td style="padding:4px 0 18px"><v:roundrect [^>]*href="https:\/\/example\.invalid\/r"[^>]*>[\s\S]*See Asha&#39;s report<\/center><\/v:roundrect><\/td><\/tr><\/table>$/);
  });

  it("escapes the label and the link in both parts", () => {
    const html = emailButtonLinkHtml('Go <now> & "see"', 'https://example.invalid/?a="b"&c=<d>');
    expect(html).not.toMatch(/<now>|"see"|"b"|<d>/);
    expect(html.match(/href="https:\/\/example\.invalid\/\?a=&quot;b&quot;&amp;c=&lt;d&gt;"/g)).toHaveLength(2);
  });

  it("sizes Outlook's button to fit its label", () => {
    const labels = ["Scan pages", "Reset password", "Start a lesson with Maya", "Start your plan today", "Watch the getting-started video"];
    const widths = labels.map(emailButtonWidth);
    // 16px text measured in Arial Bold, 10% more for Segoe UI Bold, and the 22px side padding.
    expect(widths).toEqual([142, 179, 249, 221, 308]);
    for (const w of widths) expect(w).toBeLessThan(552);
  });
});

describe("every email button goes through the shared button", () => {
  const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|html)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

  it("leaves no hand-made link button in the code or the hosted Auth templates", () => {
    const own = [...sourceFiles("src"), ...sourceFiles("supabase/templates")]
      .filter((f) => f !== join("src", "lib", "email-brand.ts"))
      // A link button Word can see. The generated Auth templates hide theirs from Word behind a VML button.
      .filter((f) => LINK_BUTTON.test(asOutlook(readFileSync(f, "utf8"))));
    expect(own).toEqual([]);
  });

  const origin = "https://unicalearning.com";
  const emails: [string, string, string][] = [
    ["first pages (E15)", firstPagesEmail({ parentName: "Jordan Example", childName: "Sam", url: `${origin}/account/report/r1?plan=1`, unsubscribeUrl: `${origin}/unsubscribe?t=x` }).html, "Start your plan today"],
    ["Maya sheet help", sheetHelpEmail({ id: "n1", skill: "Fractions", child: "Sam" }, origin).html, "Start a lesson with Maya"],
    ["scan link", scanLinkEmail({ parentName: "Jordan Example", childName: "Sam", url: `${origin}/account/scan` }).html, "Open Scan pages"],
    ["laptop sign-in link", linkEmail({ parentName: "Jordan Example", childName: "Sam", url: `${origin}/sign-in/link?t=x` }).html, "Sign in and start"],
    ["scan reminder", workbookScanReminderEmail({ origin, token: "a".repeat(32), hasScanned: true }).html, "Scan pages"],
    ["password reset", authEmail("recovery").html, "Reset password"],
    ["waitlist (founders' format)", waitlistEmail({ parentName: "Jordan Example", childName: "Sam", curriculum: "BC", reportUrl: `${origin}/account/report/r1` }).html, "See Sam's report"],
  ];

  it.each(emails)("%s shows a VML button in Outlook for Windows and a padded link elsewhere", (_, html, label) => {
    const outlook = asOutlook(html);
    expect(outlook).not.toMatch(LINK_BUTTON);
    expect(outlook.match(/<v:roundrect\b/g)).toHaveLength(1);
    expect(outlook).toContain(`>${label.replace("'", "&#39;")}</center></v:roundrect>`);
    expect(outlook).toContain("<o:PixelsPerInch>96</o:PixelsPerInch>");
    // #1686's line-height:0 paragraph hid the button from Word entirely. Word's button never sits in one.
    expect(outlook).not.toMatch(/line-height:0[^>]*>(?:(?!<\/p>)[\s\S])*<v:roundrect/);
    // Word keeps the wordmark's orange square and the footer's font.
    expect(outlook).toContain('color:#ff6a3d">&#9632;</span>');
    expect(outlook).toMatch(/border-top:1px solid #e4e4e7;padding:24px 0 0;font-family:-apple-system/);
    const others = asOthers(html);
    expect(others).not.toContain("v:roundrect");
    expect(others.match(new RegExp(LINK_BUTTON.source, "g"))).toHaveLength(1);
    expect(others).toContain(`>${label.replace("'", "&#39;")}</a>`);
    // Both buttons open the same link.
    const vmlHref = outlook.match(/<v:roundrect [^>]*href="([^"]+)"/)?.[1];
    expect(others).toContain(`href="${vmlHref}" style="display:inline-block;background:#2b2622`);
  });
});
