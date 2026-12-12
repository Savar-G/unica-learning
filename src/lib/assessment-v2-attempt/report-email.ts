import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { keepLevelNumber } from "@/lib/assessment-v2-report/headline";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { reportPathOf } from "./test-client";

/** The short summary: the overall line, the comparison with the school grade, and where to start when there is one. */
export function reportSummary(view: V2ReportView): string[] {
  const where = view.workingLevelLabel && view.startTopicLabel ? [`Where to start: ${view.workingLevelLabel}, ${view.startTopicLabel}.`] : [];
  return [view.headline, view.subline, ...where];
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

/** The saved report summary and a link to the signed-in report. */
export function reportEmail(view: V2ReportView, origin: string): { subject: string; text: string; html: string } {
  const url = `${origin}${reportPathOf(view.attemptId)}`;
  const name = view.childName;
  const subject = name ? `${name}'s math placement report` : "Your child's math placement report";
  const intro = name ? `Here is ${name}'s math placement report.` : "Here is your child's math placement report.";
  const summary = [...reportSummary(view), view.emailGapLine].filter((line): line is string => Boolean(line));
  const htmlSummary = summary.map((line, index) =>
    esc(index === 0 && line === view.headline ? keepLevelNumber(line) : line));
  const button = "Open the report";
  const after = "The report is saved to your account. Open it to see every level the test checked and what to do next.";
  const footer = { why: "You get this email because you saved the math placement report to your account." };
  const lines = ["Hi,", intro, ...summary, `${button}:`, url, after, emailSignatureText(), emailFooterText(footer)];
  const html = emailDocument({ title: subject, preview: intro, footer, body: `<tr><td style="padding:0 24px">
<p style="margin:0 0 20px">Hi,</p>
<p>${esc(intro)}</p>
<p style="margin:0 0 16px;padding:12px 16px;background:#f6f4f1;border-radius:6px">${htmlSummary.join("<br>")}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">${button}</a></p>
<p style="font-size:14px;color:#555">${after}</p>
</td></tr>` });
  return { subject, text: lines.join("\n\n"), html };
}
