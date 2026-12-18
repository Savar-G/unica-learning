// External (CASL): commercial emails offering a paid plan must state sender, mailing address, website, and unsubscribe link.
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
  retry: { logId: string; attempts: number } | null;
}

export interface FirstPagesEmailStore {
  due(limit: number): Promise<DueFirstPagesEmail[]>;
  blocked(d: DueFirstPagesEmail): Promise<string | null>;
  pdf(path: string): Promise<Uint8Array>;
  admit(d: DueFirstPagesEmail): Promise<boolean>;
  ledger: SendLedger<DueFirstPagesEmail, string>;
}

export const firstPagesFilename = (child: string) => {
  const name = child.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40);
  return `${name ? `${name}-` : ""}workbook-1-first-pages.pdf`;
};

export const firstPagesActionUrl = (origin: string, reportId: string) => `${origin}${reportReturnPath(reportId, { src: "account", step: "plan" })}`;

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

export async function runFirstPagesEmails(store: FirstPagesEmailStore, o: {
  enabled: boolean; origin: string; transport: MailTransport; newToken: () => { token: string; hash: string }; limit?: number; inTime?: () => boolean;
}): Promise<FirstPagesEmailCounts | { off: true }> {
  if (!o.enabled) return { off: true };
  const due = await store.due(o.limit ?? 10);
  const counts: FirstPagesEmailCounts = { due: due.length, sent: 0, blocked: 0, busy: 0, refused: 0, unknown: 0 };
  for (const d of due) {
    if (o.inTime && !o.inTime()) break;
    try {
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
