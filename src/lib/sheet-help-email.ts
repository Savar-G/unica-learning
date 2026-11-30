import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { SHEET_HELP_COPY, sheetHelpPath } from "@/lib/sheet-help-copy";

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character]);

export function sheetHelpEmail(notice: { id: string; skill: string; child: string }, origin: string) {
  const url = new URL(sheetHelpPath(notice.id), origin).href;
  const subject = SHEET_HELP_COPY.subject(notice.child, notice.skill);
  const paragraph = SHEET_HELP_COPY.body(notice.child, notice.skill);
  const action = SHEET_HELP_COPY.action;
  const footer = { why: SHEET_HELP_COPY.emailReason(notice.child) };
  return {
    subject,
    text: [paragraph, `${action}: ${url}`, emailSignatureText(), emailFooterText(footer)].join("\n\n"),
    html: emailDocument({ title: subject, preview: paragraph, footer, body: `
<tr><td style="padding:0 24px 12px"><p style="margin:0">${escapeHtml(paragraph)}</p></td></tr>
<tr><td style="padding:6px 24px 8px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">${escapeHtml(action)}</a></td></tr>` }),
  };
}
