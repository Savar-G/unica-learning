// The emails the founders sign at each step with a family (D-225): the welcome after signup (on a phone, the welcome
// with the laptop sign-in link) and the waitlist. The card-saved welcome is the workbook welcome (workbook-email.ts).
// Pure: the callers send them with `sender: { to: "parent", from: "founders" }`. Each goes once by its own guard: the
// family is created once, a child joins the waitlist once.
import { emailDocument, emailFooterText, emailSignatureText, type EmailFooter } from "@/lib/email-brand";

/** The founders' one line on why they built Unica Learning, from the home page's "Our promise". */
export const FOUNDERS_WHY = "We both grew up on workbooks and tutored other kids, so we built the middle ground: personal, on paper, and affordable.";

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const BUTTON = "#2b2622";

type Block =
  | { p: string }
  | { list: { lead?: string; text: string }[]; ordered?: boolean }
  | { button: string; url: string };

export interface FounderEmail {
  subject: string;
  text: string;
  html: string;
}

function build({ subject, preview, parentName, blocks, footer }: {
  subject: string; preview: string; parentName: string | null; blocks: Block[]; footer: EmailFooter;
}): FounderEmail {
  const greeting = parentName === null ? "Hi," : `Hi ${firstName(parentName)},`;
  const textBlock = (b: Block) => {
    if ("p" in b) return b.p;
    if ("button" in b) return `${b.button}: ${b.url}`;
    return b.list.map((i, n) => `${b.ordered ? `${n + 1}.` : "-"} ${i.lead ? `${i.lead} ` : ""}${i.text}`).join("\n");
  };
  const htmlBlock = (b: Block) => {
    if ("p" in b) return `<p style="margin:0 0 14px">${esc(b.p)}</p>`;
    if ("button" in b) {
      return `<p style="margin:6px 0 20px"><a href="${esc(b.url)}" style="display:inline-block;background:${BUTTON};color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">${esc(b.button)}</a></p>`;
    }
    const tag = b.ordered ? "ol" : "ul";
    const items = b.list.map((i) => `<li style="margin:0 0 8px">${i.lead ? `<strong style="font-weight:600">${esc(i.lead)}</strong> ` : ""}${esc(i.text)}</li>`).join("");
    return `<${tag} style="margin:0 0 14px;padding-left:22px">${items}</${tag}>`;
  };
  const text = [greeting, ...blocks.map(textBlock), emailSignatureText(footer.support, footer.signer), emailFooterText(footer)].join("\n\n");
  const html = emailDocument({
    title: subject,
    preview,
    footer,
    body: `<tr><td style="padding:0 24px 4px">\n<p style="margin:0 0 14px">${esc(greeting)}</p>\n${blocks.map(htmlBlock).join("\n")}\n</td></tr>`,
  });
  return { subject, text, html };
}

/** Right after signup on a laptop or tablet. A phone signup gets the sign-in link email instead. */
export function welcomeEmail({ parentName, childName, url }: { parentName: string; childName: string; url: string }): FounderEmail {
  return build({
    subject: "Welcome to Unica Learning",
    preview: `What happens next with ${childName}'s free math test.`,
    parentName,
    footer: { why: "You get this email because you made an account for the free math assessment.", signer: "founders" },
    blocks: [
      { p: `Thanks for signing up. We're Savar and Cedric, the founders of Unica Learning. ${FOUNDERS_WHY}` },
      { p: "Here's what happens next:" },
      {
        ordered: true,
        list: [
          { text: `${childName} takes the free math test on a laptop or tablet, alone, in one sitting.` },
          { text: `You get the report by email within minutes. It shows ${childName}'s math level and the gaps to work on.` },
        ],
      },
      { button: `Start ${childName}'s test`, url },
    ],
  });
}

/**
 * The phone signup's one email (D-225): the founders' welcome and the sign-in link for the laptop or tablet in one, so
 * the parent never gets two emails at once. A link asked for again later is the team's plain link email.
 */
export function phoneWelcomeEmail({ parentName, childName, url }: { parentName: string; childName: string; url: string }): FounderEmail {
  return build({
    subject: "Welcome to Unica Learning: open this on a laptop or tablet",
    preview: `${childName}'s free math test starts on the laptop or tablet ${childName} will use.`,
    parentName,
    footer: { why: "You get this email because you made an account for the free math assessment.", signer: "founders" },
    blocks: [
      { p: `Thanks for signing up. We're Savar and Cedric, the founders of Unica Learning. ${FOUNDERS_WHY}` },
      { p: `Open this email on the laptop or tablet ${childName} will use. The button signs you in and opens ${childName}'s start screen.` },
      { button: "Sign in and start", url },
      { p: "Here's what happens next:" },
      {
        ordered: true,
        list: [
          { text: `${childName} takes the free math test on that laptop or tablet, alone, in one sitting.` },
          { text: `You get the report by email within minutes. It shows ${childName}'s math level and the gaps to work on.` },
        ],
      },
      { p: "The link works once and only for 24 hours. If it doesn't work, the page lets you send a new link." },
    ],
  });
}

/** A result or waitlist email has one action and the short founders' sign-off. */
export function parentReportEmail({ subject, preview, parentName, message, label, reportUrl, why }: {
  subject: string; preview: string; parentName: string | null; message: string; label: string; reportUrl: string; why: string;
}): FounderEmail {
  return build({
    subject, preview, parentName: parentName?.trim() || null,
    footer: { why, signer: "results-founders", support: "none" },
    blocks: [{ p: message }, { button: label, url: reportUrl }],
  });
}

export function waitlistEmail({ parentName, childName, curriculum, reportUrl }: {
  parentName: string | null; childName: string; curriculum: string | null; reportUrl: string;
}): FounderEmail {
  const child = childName.replace(/\s+/g, " ").trim() || "your child";
  const bc = curriculum === "BC";
  const where = curriculum ? `the ${curriculum} curriculum` : `${child}'s curriculum`;
  const outsideBcFollowUp = `We'll email you if we add workbooks for ${where}.`;
  const ready = bc
    ? `We're building workbooks for the BC curriculum, and we'll email you when ${child}'s are ready to order.`
    : `Our workbooks follow the BC curriculum for now. ${outsideBcFollowUp}`;
  return parentReportEmail({
    subject: `You're on the waitlist for ${child}'s workbooks`,
    preview: `${bc ? "We'll email you when they're ready." : outsideBcFollowUp} You won't pay anything until then.`,
    parentName,
    message: `Thanks for joining the waitlist. ${ready} You won't pay anything until then.`,
    label: `See ${child}'s report`, reportUrl,
    why: `You get this email because you joined the workbook waitlist from ${child}'s report.`,
  });
}
