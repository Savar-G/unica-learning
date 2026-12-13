// The approved parent email format (2026-12-11): the founders send it, it greets the parent by first name ("Hi," when
// the name is blank), gives one or two short paragraphs and one dark button, then nothing but the founders' sign-off and
// the compact grey footer. The plain text says the same words in the same order as the HTML.
//
// Spacing: the gap from the button to "Thank you," looks like the paragraph gap, not the larger gap the shared end rows
// of src/lib/email-brand.ts put above their sign-off. So this format writes its own sign-off and footer rows, with the
// same words and footer markup as emailEndHtml's compact footer.
import { BUSINESS_NAME, MAILING_ADDRESS, WEBSITE } from "@/lib/contact";
import { emailFooterText, emailHeaderHtml, emailSignatureText, type EmailFooter } from "@/lib/email-brand";

/** Who sends every email in this format: the founders' name on the sender address. */
export const PARENT_NOTICE_SENDER = { to: "parent", from: "results-founders" } as const;

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#0c0c0e";
const SECONDARY = "#44444c";
const BUTTON = "#2b2622";
/** The space between paragraphs. */
const GAP = 14;
/**
 * The space above and below the button. A paragraph's line height adds about 4px of space above and below its text, and
 * the button has none, so 18px around the button looks the same as 14px between paragraphs.
 */
const BUTTON_GAP = 18;

/** "Hi Jordan," from "Jordan Lee"; "Hi," when the name is blank or missing. */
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
  // line-height:0 keeps the line box to the button's own height, so no strut space sits under it.
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="background:#ffffff;padding:24px 0">
<span style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preview)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;font-family:${FONT};font-size:16px;line-height:1.6;color:${INK}">
${emailHeaderHtml()}
<tr><td style="padding:0 24px">
${[greeting, ...paragraphs].map((s) => `<p style="margin:0 0 ${GAP}px">${esc(s)}</p>`).join("\n")}
<p style="margin:${BUTTON_GAP}px 0;line-height:0"><a href="${esc(action.url)}" style="display:inline-block;background:${BUTTON};color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600;font-size:16px;line-height:1.2">${esc(action.label)}</a></p>
</td></tr>
<tr><td style="padding:0 24px 32px;font-size:16px;line-height:1.6;color:${INK}">
Thank you,<br><strong style="font-weight:600">Cedric and Savar</strong><br><span style="color:${SECONDARY}">Co-founders, ${esc(BUSINESS_NAME)}</span>
</td></tr>
<tr><td style="padding:0 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e7;padding:24px 0 0;font-size:13px;line-height:1.65;color:${SECONDARY}">
${p(`${esc(BUSINESS_NAME)} · ${esc(MAILING_ADDRESS).replace(/ (\d[A-Z]\d)$/, "&nbsp;$1")} · ${WEBSITE}`)}
${p(esc(why))}
${unsubscribe ? p(`<a href="${esc(unsubscribe.url)}" style="color:${SECONDARY}">${esc(unsubscribe.label)}</a>`) : ""}
</td></tr></table>
</td></tr>
</table></div></body></html>`;
  return { subject, text, html };
}
