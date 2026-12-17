// The sample email of the first pages (docs/first-pages.md): one email per test, when its four pages are ready, with
// the four-page PDF attached and "Start your plan today", which opens the report's plan choice and card step. Sent by the
// /api/reminders run only while FIRST_PAGES_EMAIL_ENABLED is "on". Right before the claim the store says whether the
// email may still go: the set is ready and not hidden or kept by a run, the family has no saved card (stored and with
// Stripe; an answer that is not known stops it), the parent has not unsubscribed, and the family is not being deleted.
// The email log (kind first_pages, one per test) is the send ledger: at most one email per test, never two.
// CASL: it offers a plan, so it names the sender, the mailing address and the website, and has an unsubscribe link.
import { SUPPORT_EMAIL } from "@/lib/contact";
import { sendEmailOnce, type EmailMessage, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { START_PLAN_TODAY } from "@/lib/first-pages-words";
import { PARENT_NOTICE_SENDER, parentNoticeEmail } from "@/lib/parent-notice-email";
import { reportReturnPath } from "@/lib/report-view";


export interface DueFirstPagesEmail {
  firstPagesId: string;
  assessmentId: string;
  reportId: string;
  parentId: string;
  childId: string;
  parentName: string;
  parentEmail: string;
  childName: string;
  pdfPath: string;
  /** A refused email of an earlier run, to try again: its log row and its attempts. */
  retry: { logId: string; attempts: number } | null;
}

export interface FirstPagesEmailStore {
  /** Ready sets whose email has not gone and may be tried, oldest first, at most `limit`. */
  due(limit: number): Promise<DueFirstPagesEmail[]>;
  /** Asked right before the claim: why this email may not go now, or null. A read that fails is a reason. */
  blocked(d: DueFirstPagesEmail): Promise<string | null>;
  /** The four-page PDF. */
  pdf(path: string): Promise<Uint8Array>;
  /**
   * The database checks again, awaited by the transport right before the request (after any wait behind other emails):
   * true when the email may still go. A failed read is a no.
   */
  admit(d: DueFirstPagesEmail): Promise<boolean>;
  ledger: SendLedger<DueFirstPagesEmail, string>;
}

/** The PDF's file name: the child's name in plain letters, then "workbook-1-first-pages.pdf". */
export const firstPagesFilename = (child: string) => {
  const name = child.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40);
  return `${name ? `${name}-` : ""}workbook-1-first-pages.pdf`;
};

/** Where the action goes: the report's plan choice and card step, signed in. */
export const firstPagesActionUrl = (origin: string, reportId: string) => `${origin}${reportReturnPath(reportId, { src: "account", step: "plan" })}`;

/**
 * The email: subject, text and HTML, in the approved one-button format (2026-12-11). The parent's first name ("Hi," when
 * blank) and the child's name; nothing the AI wrote. No free-month line: no free trial since 2026-12-06.
 */
export function firstPagesEmail({ parentName, childName, url, unsubscribeUrl }: { parentName: string | null; childName: string; url: string; unsubscribeUrl: string }) {
  return parentNoticeEmail({
    subject: `The first pages of ${childName}'s Workbook 1`,
    preview: "The cover, the first lesson and two practice pages, attached.",
    parentName,
    paragraphs: [
      `We made the first pages of ${childName}'s Workbook 1 from ${childName}'s test: the cover, the first lesson and two practice pages. They're attached as a PDF.`,
      `These are real pages from the workbook we'd mail to ${childName}, so you can print them and try them together.`,
    ],
    action: { label: START_PLAN_TODAY, url },
    why: `You get this email because you asked for ${childName}'s free math placement report.`,
    unsubscribe: { url: unsubscribeUrl, label: "Unsubscribe" },
  });
}

export interface FirstPagesEmailCounts {
  due: number;
  sent: number;
  blocked: number;
  busy: number;
  refused: number;
  unknown: number;
}

/**
 * Sends the due sample emails, one at a time, each at most once (the email log is the ledger). Off unless `enabled`.
 * `newToken` makes the unsubscribe token and its hash; `inTime` stops starting sends near the run's end. Never throws
 * for one email: its failure is counted and the next goes on.
 */
export async function runFirstPagesEmails(store: FirstPagesEmailStore, o: {
  enabled: boolean; origin: string; transport: MailTransport; newToken: () => { token: string; hash: string }; limit?: number; inTime?: () => boolean;
}): Promise<FirstPagesEmailCounts | { off: true }> {
  if (!o.enabled) return { off: true };
  const due = await store.due(o.limit ?? 10);
  const counts: FirstPagesEmailCounts = { due: due.length, sent: 0, blocked: 0, busy: 0, refused: 0, unknown: 0 };
  for (const d of due) {
    if (o.inTime && !o.inTime()) break;
    try {
      // The PDF first: the checks are the last thing before the claim, so a card saved or an unsubscribe during the
      // download still stops the email.
      const pdf = await store.pdf(d.pdfPath);
      const reason = await store.blocked(d);
      if (reason) {
        counts.blocked++;
        console.info("[first pages email] not sent", d.firstPagesId, reason);
        continue;
      }
      const { token, hash } = o.newToken();
      const email = firstPagesEmail({ parentName: d.parentName, childName: d.childName, url: firstPagesActionUrl(o.origin, d.reportId), unsubscribeUrl: `${o.origin}/unsubscribe?t=${token}` });
      const message: EmailMessage = {
        sender: PARENT_NOTICE_SENDER, to: d.parentEmail, replyTo: SUPPORT_EMAIL, ...email,
        headers: { "List-Unsubscribe": `<${o.origin}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        attachments: [{ filename: firstPagesFilename(d.childName), contentType: "application/pdf", content: pdf }],
      };
      const outcome = await sendEmailOnce(store.ledger, d, message, { transport: o.transport, claimFields: { unsubscribe_hash: hash }, admit: () => store.admit(d) });
      counts[outcome.status === "busy" ? "busy" : outcome.status]++;
      if (outcome.status !== "sent" && outcome.status !== "busy") console.error("[first pages email]", outcome.status, d.firstPagesId, outcome.error);
    } catch (e) {
      counts.refused++;
      console.error("[first pages email] failed", d.firstPagesId, e instanceof Error ? e.message : String(e));
    }
  }
  return counts;
}
