// The reminder emails (#73, D-085, D-102): "start your test", the last start reminder, "continue your test" and
// "come back". Pure: the reminder job (src/lib/reminders.ts) sends them through the parent email delivery module (#152).
// Every parent email uses the shared founders' format: a greeting, one or two short paragraphs, one button, and nothing
// after the button but the sign-off from Cedric and Savar and the compact grey footer (same layout as the results email).
// CASL: every reminder names the sender, gives the mailing address and the website, and has an unsubscribe link.
import { familyWhen, familyZone } from "@/lib/family-time";
import { emailDocument, emailFooterText, emailSignatureText, type EmailFooter } from "@/lib/email-brand";
import type { ReminderKind } from "@/lib/reminders";

interface Common {
  /** The parent's name. Blank or null greets with "Hi,". */
  parentName: string | null;
  childName: string;
  /** Opens the child's start screen, through sign-in when the parent is signed out. */
  url: string;
  unsubscribeUrl: string;
  /** An older signup's postal code (D-224): familyZone uses it after the saved time zone, before the region and province. Otherwise null. */
  postal: string | null;
  timeZone?: string | null;
  /** The oldest child's country and subdivision (UNI-346), before the v1 province. */
  country?: string | null;
  subdivision?: string | null;
  province?: string | null;
}

export type ReminderEmailInput =
  | (Common & { kind: "continue"; answered: number; resumeUntil: number })
  | (Common & { kind: Exclude<ReminderKind, "continue"> });

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const BUTTON = "#2b2622";

/** "Hi Priya," from the parent's first name, or "Hi," when the name is blank or unknown. */
export function reminderGreeting(parentName: string | null | undefined): string {
  const first = parentName?.trim().split(/\s+/)[0];
  return first ? `Hi ${first},` : "Hi,";
}

const SIGN_IN = "You may be asked to sign in first.";

/** What each reminder says: the subject, a line for the inbox preview, the paragraphs above the button and the button. */
function content(e: ReminderEmailInput): { subject: string; preview: string; paragraphs: string[]; button: string } {
  const name = e.childName;
  switch (e.kind) {
    case "start":
      return {
        subject: `${name}'s free math test is ready`,
        preview: "About 20 minutes on a laptop or tablet.",
        paragraphs: [
          `${name}'s free math test is ready whenever you are. It takes about 20 minutes on a laptop or tablet, and it works best when ${name} answers alone.`,
          SIGN_IN,
        ],
        button: `Start ${name}'s test`,
      };
    case "start_followup":
      // Asks what is in the way, so a parent can reply (D-225). The sign-off names Cedric and Savar.
      return {
        subject: `A quick question about ${name}'s math test`,
        preview: "Is anything getting in the way?",
        paragraphs: [
          `We noticed ${name} hasn't had a chance to take the free math test yet. Is anything getting in the way, like timing, signing in, or questions about how it works? Just reply and let us know.`,
          "If you'd like to go ahead, it takes about 20 minutes. It's free, with no card needed.",
        ],
        button: `Start ${name}'s test`,
      };
    case "continue": {
      const until = `${name} can pick up from the same question until ${familyWhen(e.resumeUntil, familyZone(e))}.`;
      const answered = e.answered > 0
        ? e.answered === 1
          ? `${name} answered 1 question on the free math test, and that answer is saved.`
          : `${name} answered ${e.answered} questions on the free math test, and those answers are saved.`
        : `${name} opened the free math test but hasn't answered a question yet.`;
      return {
        subject: `${name}'s math test is saved`,
        preview: until,
        paragraphs: [`${answered} ${until}`, `After that, ${name} would start over with new questions. ${SIGN_IN}`],
        button: `Continue ${name}'s test`,
      };
    }
    case "come_back":
      return {
        subject: `${name} can start the math test fresh`,
        preview: "A new set of questions, about 20 minutes.",
        paragraphs: [
          `${name}'s free math test closed before we could make a report. ${name} can start fresh with a new set of questions whenever ${name} is ready.`,
          `It takes about 20 minutes on a laptop or tablet, and it works best when ${name} answers alone. ${SIGN_IN}`,
        ],
        button: "Start again",
      };
  }
}

/** One reminder email in the founders' format, with its CASL footer and unsubscribe link. Cedric and Savar sign all four. */
export function reminderEmail(e: ReminderEmailInput): { subject: string; preview: string; text: string; html: string } {
  const { subject, preview, paragraphs, button } = content(e);
  const greeting = reminderGreeting(e.parentName);
  const footer: EmailFooter = {
    why: `You get this reminder because you signed up for ${e.childName}'s free math placement test.`,
    unsubscribe: { url: e.unsubscribeUrl, label: "Unsubscribe from reminders" },
    signer: "results-founders",
    support: "none",
  };

  const text = [
    greeting,
    ...paragraphs,
    `${button}: ${e.url}`,
    emailSignatureText(footer.support, footer.signer),
    emailFooterText(footer),
  ].join("\n\n");

  const p = (body: string) => `<p style="margin:0 0 14px">${esc(body)}</p>`;
  const html = emailDocument({ title: subject, preview, footer, body: `<tr><td style="padding:0 24px 4px">
${[greeting, ...paragraphs].map(p).join("\n")}
<p style="margin:6px 0 20px"><a href="${esc(e.url)}" style="display:inline-block;background:${BUTTON};color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">${esc(button)}</a></p>
</td></tr>` });
  return { subject, preview, text, html };
}
