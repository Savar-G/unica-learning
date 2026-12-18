import "server-only";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { emailConfigProblem, sendEmailOnce, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { PARENT_NOTICE_SENDER, parentNoticeEmail } from "@/lib/parent-notice-email";
import { scanPageUrl } from "@/lib/scan-tab";

export const SCAN_LINKS_PER_HOUR = 3;
export const SCAN_LINK_WINDOW_MS = 60 * 60_000;

export interface ScanLinkRecipient {
  parentName: string;
  email: string;
  childName: string;
}

export interface ScanLinkStore {
  recipient(parent: string, child: string): Promise<ScanLinkRecipient | null>;
  claim(parent: string, child: string): Promise<string | null>;
  sent(id: string, emailId: string): Promise<void>;
  refused(id: string, error: string): Promise<void>;
  unknown(id: string, error: string): Promise<void>;
}

export type ScanLinkResult = "sent" | "not_found" | "too_many" | "unsure" | "failed";

export function scanLinkEmail({ parentName, childName, url }: { parentName: string | null; childName: string; url: string }) {
  return parentNoticeEmail({
    subject: `Take pictures of ${childName}'s workbook pages`,
    preview: "Open this email on your phone.",
    parentName,
    paragraphs: [
      `Open this email on your phone to take pictures of ${childName}'s finished workbook pages. If your phone asks, sign in with the same account.`,
      "If you didn't ask for this email, you can ignore it.",
    ],
    action: { label: "Open Scan pages", url },
    why: "You get this email because you asked for the link to Scan pages.",
  });
}

export async function sendScanLink(
  store: ScanLinkStore,
  { parent, child, origin }: { parent: string; child: string; origin: string },
  { transport, configProblem = emailConfigProblem }: { transport?: MailTransport; configProblem?: () => string | null } = {},
): Promise<ScanLinkResult> {
  if (configProblem()) {
    console.error("[scan-link] RESEND_API_KEY or EMAIL_FROM is not set");
    return "failed";
  }
  const to = await store.recipient(parent, child);
  if (!to) return "not_found";
  const ledger: SendLedger<null, string> = {
    claim: () => store.claim(parent, child),
    sent: (id, emailId) => store.sent(id, emailId),
    refused: (id, error) => store.refused(id, error),
    unknown: (id, error) => store.unknown(id, error),
  };
  const email = scanLinkEmail({ parentName: to.parentName, childName: to.childName, url: scanPageUrl(origin) });
  const outcome = await sendEmailOnce(ledger, null, { sender: PARENT_NOTICE_SENDER, to: to.email, replyTo: SUPPORT_EMAIL, ...email, log: { kind: "scan_link", parentId: parent, childId: child } }, transport ? { transport } : {});
  if (outcome.status === "busy") return "too_many";
  if (outcome.status === "sent") return "sent";
  console.error("[scan-link] email not sent", outcome.status, outcome.error);
  return outcome.status === "unknown" ? "unsure" : "failed";
}
