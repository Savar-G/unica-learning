// The placement report email after the v2 test (UNI-345, docs/assessment-v2-claim.md): a short summary of the report with
// the child's first name, then one link. A signed-out parent gets the one-time link that saves the report to an account
// (/start/save); a signed-in parent gets a plain link to the report in their account. The send log keeps no copy of
// either (assessment_v2_report is a secret send kind). No server imports beyond node:crypto, so the copy is tested alone.
import { createHash, createHmac } from "node:crypto";
import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import type { PendingProfile } from "./report-claim-store";
import { reportPathOf } from "./test-client";
import { V2_UNCLAIMED_RETENTION_DAYS } from "./types";

/** The emailed link works this long at most, and never past the moment the unsaved test is deleted. */
export const REPORT_LINK_DAYS = 7;
/** Report emails one attempt may send, and across all attempts in the window (like the resume email). */
export const V2_MAX_REPORT_EMAILS = 3;
export const V2_GLOBAL_REPORT_EMAIL_MAX = 20;
export const V2_GLOBAL_REPORT_WINDOW_MINUTES = 10;

const DAY_MS = 86_400_000;

/** `min(now + REPORT_LINK_DAYS, started + retention)`: the link never outlives the unsaved test. */
export function reportLinkExpiresAt(nowMs: number, startedAt: string): string {
  return new Date(Math.min(nowMs + REPORT_LINK_DAYS * DAY_MS, Date.parse(startedAt) + V2_UNCLAIMED_RETENTION_DAYS * DAY_MS)).toISOString();
}

/** Resends with the same address and profile use the same token. The database stores its SHA-256 hash. */
export function reportClaimLinkToken(secret: string, attemptId: string, { email, firstName, province, country, subdivision, goals }: PendingProfile): { token: string; hash: string } {
  const token = createHmac("sha256", secret)
    .update(JSON.stringify(["unica.assessment-v2.report-claim.v2", attemptId, email, firstName, province, country, subdivision, goals.goal, goals.feeling, goals.help]))
    .digest("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

/**
 * The page the claim link opens; opening it changes nothing. The token rides in the fragment (`#t=`), which a browser
 * never sends to a server, so it reaches no request log; the page reads it and posts it in a body (save-page.ts).
 */
export const saveLinkPath = (token: string): string => `/start/save#t=${encodeURIComponent(token)}`;

/** The short summary: the overall line, the comparison with the school grade, and where to start when there is one. */
export function reportSummary(view: V2ReportView): string[] {
  const where = view.workingLevelLabel && view.startTopicLabel ? [`Where to start: ${view.workingLevelLabel}, ${view.startTopicLabel}.`] : [];
  return [view.headline, view.subline, ...where];
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

export interface ReportEmailInput {
  /** The report, or null when it could not be read for the email: the email then holds only the link. */
  view: V2ReportView | null;
  /** The child's first name for the subject when the view is missing. */
  childName: string | null;
  url: string;
  /** "link": the signed-out parent's one-time save link. "account": the report is already in the parent's account. */
  kind: "link" | "account";
}

/** The email: the summary and the one button. */
export function reportEmail({ view, childName, url, kind }: ReportEmailInput): { subject: string; text: string; html: string } {
  const name = view?.childName ?? childName;
  const subject = name ? `${name}'s math placement report` : "Your child's math placement report";
  const intro = name ? `Here is ${name}'s math placement report.` : "Here is your child's math placement report.";
  const summary = view ? reportSummary(view) : [];
  const button = kind === "link" ? "Save the report to your account" : "Open the report";
  const after = kind === "link"
    ? [
      "If you are new to Unica Learning, use the link to make a family account and save the report. If you already have an account, sign in with your email code on the device where your child took the test. Then go back to the test screen and save the report.",
      `The link works once. It stops working ${REPORT_LINK_DAYS} days after the test started, when we delete tests that are not saved.`,
      "If you did not ask for this report, you can ignore this email.",
    ]
    : ["The report is saved to your account. Open it to see every level the test checked and what to do next."];
  const footer = { why: kind === "link" ? "You get this email because you asked for the placement report after the math test." : "You get this email because your child finished the math placement test on your account." };
  const lines = ["Hi,", intro, ...summary, `${button}:`, url, ...after, emailSignatureText(), emailFooterText(footer)];
  const summaryHtml = summary.length > 0 ? `<p style="margin:0 0 16px;padding:12px 16px;background:#f6f4f1;border-radius:6px">${summary.map(esc).join("<br>")}</p>` : "";
  const html = emailDocument({ title: subject, preview: summary[0] ?? intro, footer, body: `<tr><td style="padding:0 24px">
<p style="margin:0 0 20px">Hi,</p>
<p>${esc(intro)}</p>
${summaryHtml}
<p><a href="${esc(url)}" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">${esc(button)}</a></p>
<p style="font-size:14px;color:#555">${after.map(esc).join("<br>")}</p>
</td></tr>` });
  return { subject, text: lines.join("\n\n"), html };
}

/** The account report's address in the email: a plain link, no claim. */
export const accountReportUrl = (origin: string, attemptId: string): string => `${origin}${reportPathOf(attemptId)}`;
