import type { LoadedV2Report } from "@/lib/assessment-v2-report/server";
import { SUPPORT_EMAIL } from "@/lib/contact";
import type { sendEmail } from "@/lib/email-delivery";
import type { ClaimedV2 } from "./claim";
import { reportEmail } from "./report-email";

export interface SavedReportEmailDeps {
  loadReport: (parentId: string, attemptId: string) => Promise<LoadedV2Report | null>;
  confirmedEmail: (parentId: string, attemptId: string) => Promise<string | null>;
  send: typeof sendEmail;
}

export async function emailSavedReport(claim: ClaimedV2, account: { parentId: string; email: string }, origin: string, deps: SavedReportEmailDeps): Promise<void> {
  const { attemptId, childId, alreadyClaimed } = claim;
  if (alreadyClaimed) return;
  try {
    const { parentId } = account;
    const saved = await deps.loadReport(parentId, attemptId);
    if (!saved || saved.childId !== childId) return;
    const message = reportEmail(saved.view, origin);
    // The recipient check is the last await before the send. Once the provider has the message it can still arrive.
    const email = await deps.confirmedEmail(parentId, attemptId);
    if (!email || email.toLowerCase() !== account.email.toLowerCase()) return;
    const result = await deps.send({ sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId, childId } });
    if (result.status !== "sent") console.warn("[assessment v2] report email outcome", attemptId, result.status);
  } catch {
    console.warn("[assessment v2] report email failed", attemptId);
  }
}
