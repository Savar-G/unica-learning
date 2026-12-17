import { BUSINESS_NAME, MAILING_ADDRESS, SUPPORT_EMAIL, WEBSITE } from "@/lib/contact";

/** Who signs an email under the shared email layouts. */
export type Signer = "team" | "founders" | "results-founders";

// Approved email design A. These fragments are table rows, with inline styles and system fonts.
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#0c0c0e";
const SECONDARY = "#44444c";
const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const BUTTON = "#2b2622";
/**
 * The space above and below the button or the code. A paragraph's 1.6 line height leaves about 4px of space above and
 * below its text, and the button and the code have none, so 18px around them reads as the 14px between paragraphs.
 */
const ACTION_GAP = 18;

/** The button's height in every mail app: 14px padding above and below a 16px label at line-height 1.2. */
const BUTTON_HEIGHT = 47;
const BUTTON_PAD_X = 22;
/** Outlook for Windows on a high-DPI screen scales VML unless the email says it was laid out at 96 DPI. */
export const MSO_HEAD = "<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->";

/** Arial Bold advance widths in 1/1000 em, for sizing Outlook's fixed-width button. Other characters count as wide. */
const BOLD_WIDTH: Record<string, number> = {};
for (const [width, chars] of [
  [238, "'"], [278, " ijl.,’"], [333, "ft:-!"], [389, "r"], [500, "z"], [556, "acekJsvxy0123456789"],
  [611, "bdghnopquFLTZ?"], [667, "EPSVXY"], [722, "ABCDHKNRU&"], [778, "wGOQ"], [833, "M"], [889, "m"], [944, "W"],
] as const) for (const c of chars) BOLD_WIDTH[c] = width;
BOLD_WIDTH.I = 278;

/**
 * Outlook's button width in whole pixels: the label in 16px Arial Bold, 10% more so Segoe UI Bold never wraps to a second
 * line, and the side padding.
 */
export function emailButtonWidth(label: string): number {
  const em = [...label].reduce((sum, c) => sum + (BOLD_WIDTH[c] ?? 889), 0);
  return Math.ceil((em * 16 * 1.1) / 1000) + 2 * BUTTON_PAD_X;
}

/** Outlook for Windows' button: a VML rounded rectangle, the whole of it a link. */
function vmlButton(label: string, url: string): string {
  return `<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${esc(url)}" style="height:${BUTTON_HEIGHT}px;v-text-anchor:middle;width:${emailButtonWidth(label)}px" arcsize="13%" stroke="f" fillcolor="${BUTTON}"><w:anchorlock/><center style="color:#ffffff;font-family:'Segoe UI',Arial,sans-serif;font-size:16px;font-weight:bold">${esc(label)}</center></v:roundrect>`;
}

/** Every other mail app's button (Outlook on the web and on Mac included): the padded link. */
function linkButton(label: string, url: string): string {
  return `<a href="${esc(url)}" style="display:inline-block;background:${BUTTON};color:#ffffff;text-decoration:none;padding:14px ${BUTTON_PAD_X}px;border-radius:6px;font-weight:600;font-size:16px;line-height:1.2">${esc(label)}</a>`;
}

/**
 * The one email button, with no space around it, for a layout that spaces it itself. Outlook for Windows draws email
 * with Word, which ignores padding and rounded corners on a link, so a plain link button shows there as highlighted
 * text. Word reads only the [if mso] part and every other mail app only the [if !mso] part.
 */
export function emailButtonLinkHtml(label: string, url: string): string {
  return `<!--[if mso]>${vmlButton(label, url)}<![endif]--><!--[if !mso]><!-->${linkButton(label, url)}<!--<![endif]-->`;
}

/** The approved format's one button. Spaced like a paragraph, so the gap after it to "Thank you," matches the rest. */
export function emailButtonHtml(label: string, url: string): string {
  // Outlook for Windows keeps a table cell's padding. Word does not collapse margins, so the paragraph above already
  // gives its 14px and 4px more makes the 18px the other apps show.
  const mso = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:4px 0 ${ACTION_GAP}px">${vmlButton(label, url)}</td></tr></table>`;
  // Everyone else: line-height:0 keeps the line box to the button's own height, so no strut space sits under it.
  const other = `<p style="margin:${ACTION_GAP}px 0;line-height:0">${linkButton(label, url)}</p>`;
  return `<!--[if mso]>${mso}<![endif]--><!--[if !mso]><!-->${other}<!--<![endif]-->`;
}

/** A sign-in or confirmation code, in place of the button, with the same spacing. */
export function emailCodeHtml(code: string): string {
  return `<p style="margin:${ACTION_GAP}px 0;font-size:28px;line-height:1.2;letter-spacing:4px;font-weight:600">${esc(code)}</p>`;
}

export interface EmailFooter {
  why: string;
  note?: string;
  unsubscribe?: { url: string; label: string };
  /** Hosted Auth mail has no app-owned Reply-To header. Put the support address in the footer. */
  support?: "email" | "none";
  /** The sign-off. Default: the team. */
  signer?: Signer;
}

export function emailSignatureText(support?: EmailFooter["support"], signer: Signer = "team"): string {
  const by = signer === "results-founders" ? `Cedric and Savar\nCo-founders, ${BUSINESS_NAME}` : signer === "founders" ? `Savar & Cedric\nCo-founders, ${BUSINESS_NAME}` : `The ${BUSINESS_NAME} team`;
  return support ? `Thank you,\n${by}` : `Thank you,\n${by}\nQuestions? Reply to this email.`;
}

export function emailFooterText(f: EmailFooter): string {
  return [
    `${BUSINESS_NAME}, ${MAILING_ADDRESS}`,
    WEBSITE,
    f.why,
    ...(f.support === "email" ? [`Questions? Email ${SUPPORT_EMAIL}.`] : []),
    ...(f.note ? [f.note] : []),
    ...(f.unsubscribe ? [`${f.unsubscribe.label}: ${f.unsubscribe.url}`] : []),
  ].join("\n");
}

export function emailHeaderHtml(inset = 24): string {
  // The wordmark is text, so it remains visible when a mail app blocks images.
  // Outlook for Windows ignores an empty span's size, so it gets the orange square as a character.
  const dot = `<!--[if mso]><span aria-hidden="true" style="font-size:9px;color:#ff6a3d">&#9632;</span><![endif]--><!--[if !mso]><!--><span aria-hidden="true" style="display:inline-block;width:7px;height:7px;margin-left:3px;background:#ff6a3d"></span><!--<![endif]-->`;
  return `<tr><td style="padding:12px ${inset}px 32px;font-size:21px;line-height:1.1;font-weight:600;letter-spacing:-0.03em;color:${INK}">${esc(BUSINESS_NAME)}${dot}</td></tr>`;
}

export function emailEndHtml(f: EmailFooter, inset = 24): string {
  const p = (s: string) => `<p style="margin:0 0 16px">${s}</p>`;
  // The approved format (the "Cedric and Savar" sign-off) ends its body with emailButtonHtml or emailCodeHtml, whose
  // bottom margin is the whole gap to "Thank you,", the same rhythm as between paragraphs. Older layouts keep 24px.
  const top = f.signer === "results-founders" ? "0" : "24px";
  // The footer's own table names the font: Outlook for Windows does not carry the outer table's font into it.
  return `<tr><td style="padding:${top} ${inset}px 32px;font-size:16px;line-height:1.6;color:${INK}">
Thank you,<br>${f.signer === "results-founders"
    ? `<strong style="font-weight:600">Cedric and Savar</strong><br><span style="color:${SECONDARY}">Co-founders, ${esc(BUSINESS_NAME)}</span>`
    : f.signer === "founders"
    ? `<strong style="font-weight:600">Savar &amp; Cedric</strong><br><span style="color:${SECONDARY}">Co-founders, ${esc(BUSINESS_NAME)}</span>`
    : `<strong style="font-weight:600">The ${esc(BUSINESS_NAME)} team</strong>`}<br>
${f.support ? "" : `<span style="font-size:14px;color:${SECONDARY}">Questions? Reply to this email.</span>`}
</td></tr>
<tr><td style="padding:0 ${inset}px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e7;padding:24px 0 0;font-family:${FONT};font-size:13px;line-height:1.65;color:${SECONDARY}">
${p(f.support
  ? `${esc(BUSINESS_NAME)} · ${esc(MAILING_ADDRESS)} · ${WEBSITE}`
  : `<strong style="font-size:14px;font-weight:600;color:${INK}">${esc(BUSINESS_NAME)}</strong><br>${esc(MAILING_ADDRESS).replace(", Surrey", "<br>Surrey")}<br><a href="https://${WEBSITE}" style="color:${SECONDARY}">${WEBSITE}</a>`)}
${p(esc(f.why))}${f.support === "email" ? "\n" + p(`Questions? Email <a href="mailto:${esc(SUPPORT_EMAIL)}" style="color:${SECONDARY}">${esc(SUPPORT_EMAIL)}</a>.`) : ""}
${f.note ? p(esc(f.note)) : ""}
${f.unsubscribe ? p(`<a href="${esc(f.unsubscribe.url)}" style="color:${SECONDARY}">${esc(f.unsubscribe.label)}</a>`) : ""}
</td></tr></table>
</td></tr>`;
}

/** Body contains trusted template rows. Escape user values before they enter it. */
export function emailDocument({ title, preview, body, footer }: { title: string; preview: string; body: string; footer: EmailFooter }): string {
  return `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(title)}</title>${MSO_HEAD}</head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="background:#ffffff;padding:24px 0">
<span style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preview)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;font-family:${FONT};font-size:16px;line-height:1.6;color:${INK}">
${emailHeaderHtml()}
${body}
${emailEndHtml(footer)}
</table></div></body></html>`;
}

/** The short founders' format shared by account access, results, and waitlist emails. */
export function founderEmail({ subject, preview, parentName, paragraphs, action, why, unsubscribe }: {
  subject: string;
  preview: string;
  parentName?: string | null;
  paragraphs: string[];
  action: { label: string; url: string } | { code: string };
  why: string;
  unsubscribe?: EmailFooter["unsubscribe"];
}): { subject: string; text: string; html: string } {
  const first = parentName?.trim().split(/\s+/)[0];
  const greeting = first ? `Hi ${first},` : "Hi,";
  const lines = [greeting, ...paragraphs];
  const footer = { why, unsubscribe, signer: "results-founders", support: "none" } as const;
  const actionText = "code" in action ? action.code : `${action.label}: ${action.url}`;
  const actionHtml = "code" in action ? emailCodeHtml(action.code) : emailButtonHtml(action.label, action.url);
  const text = [...lines, actionText, emailSignatureText(footer.support, footer.signer), emailFooterText(footer)].join("\n\n");
  const body = lines.map(line => `<p style="margin:0 0 14px">${esc(line)}</p>`).join("\n");
  const html = emailDocument({
    title: subject,
    preview,
    footer,
    body: `<tr><td style="padding:0 24px">
${body}
${actionHtml}
</td></tr>`,
  });
  return { subject, text, html };
}
