import { BUSINESS_NAME, MAILING_ADDRESS, WEBSITE } from "@/lib/contact";
import { emailButtonHtml, emailFooterText, emailHeaderHtml, emailSignatureText, MSO_HEAD, type EmailFooter } from "@/lib/email-brand";

export const PARENT_NOTICE_SENDER = { to: "parent", from: "results-founders" } as const;

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#0c0c0e";
const SECONDARY = "#44444c";
const GAP = 14;

export function parentGreeting(parentName?: string | null): string {
  const first = parentName?.trim().split(/\s+/)[0];
  return first ? `Hi ${first},` : "Hi,";
}

export interface ParentNoticeEmail {
  subject: string;
  text: string;
  html: string;
}

export function parentNoticeEmail({ subject, preview, parentName, paragraphs, action, why, unsubscribe }: {
  subject: string;
  preview: string;
  parentName?: string | null;
  paragraphs: string[];
  action: { label: string; url: string };
  why: string;
  unsubscribe?: EmailFooter["unsubscribe"];
}): ParentNoticeEmail {
  const greeting = parentGreeting(parentName);
  const footer: EmailFooter = { why, signer: "results-founders", support: "none", ...(unsubscribe ? { unsubscribe } : {}) };
  const text = [greeting, ...paragraphs, `${action.label}: ${action.url}`, emailSignatureText(footer.support, footer.signer), emailFooterText(footer)].join("\n\n");
  const p = (s: string) => `<p style="margin:0 0 16px">${s}</p>`;
  const html = `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title>${MSO_HEAD}</head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="background:#ffffff;padding:24px 0">
<span style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preview)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;font-family:${FONT};font-size:16px;line-height:1.6;color:${INK}">
${emailHeaderHtml()}
<tr><td style="padding:0 24px">
${[greeting, ...paragraphs].map((s) => `<p style="margin:0 0 ${GAP}px">${esc(s)}</p>`).join("\n")}
${emailButtonHtml(action.label, action.url)}
</td></tr>
<tr><td style="padding:0 24px 32px;font-size:16px;line-height:1.6;color:${INK}">
Thank you,<br><strong style="font-weight:600">Cedric and Savar</strong><br><span style="color:${SECONDARY}">Co-founders, ${esc(BUSINESS_NAME)}</span>
</td></tr>
<tr><td style="padding:0 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e7;padding:24px 0 0;font-family:${FONT};font-size:13px;line-height:1.65;color:${SECONDARY}">
${p(`${esc(BUSINESS_NAME)} · ${esc(MAILING_ADDRESS).replace(/ (\d[A-Z]\d)$/, "&nbsp;$1")} · ${WEBSITE}`)}
${p(esc(why))}
${unsubscribe ? p(`<a href="${esc(unsubscribe.url)}" style="color:${SECONDARY}">${esc(unsubscribe.label)}</a>`) : ""}
</td></tr></table>
</td></tr>
</table></div></body></html>`;
  return { subject, text, html };
}
