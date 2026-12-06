import type { LoadedV2Report } from "@/lib/assessment-v2-report/server";
import { SUPPORT_EMAIL } from "@/lib/contact";
import type { sendEmail } from "@/lib/email-delivery";
import { reportEmail } from "./report-email";

/** The saved attempt: who owns it and the child it is saved to. */
export interface SavedReportOwner { attemptId: string; parentId: string; childId: string }

export interface SavedReportEmailDeps {
  loadReport: (parentId: string, attemptId: string) => Promise<LoadedV2Report | null>;
  confirmedEmail: (parentId: string, attemptId: string) => Promise<string | null>;
  /**
   * Holds the attempt's one report email (assessment_v2_hold_report_email): the time of the hold, or null when the
   * Report v2 results email has it, sent it, or the child is being deleted. While held, the results email and its
   * recovery skip the attempt.
   */
  hold: (owner: SavedReportOwner) => Promise<string | null>;
  /** Records the sent email's id on the hold, or releases the hold when no id is given (settle_report_v2_results_email). */
  settle: (owner: SavedReportOwner, held: string, emailId?: string) => Promise<void>;
  send: typeof sendEmail;
}

/**
 * The saved report email, once per attempt. It sends only under its hold, and the recipient check is the last step
 * before the provider (admit). A send that may have gone (unknown) keeps the hold, so nothing ever sends a second.
 */
export async function emailSavedReport(owner: SavedReportOwner, account: { email: string }, origin: string, deps: SavedReportEmailDeps): Promise<void> {
  const { attemptId, parentId, childId } = owner;
  let held: string | null = null;
  try {
    const saved = await deps.loadReport(parentId, attemptId);
    if (!saved || saved.childId !== childId) return;
    const message = reportEmail(saved.view, origin);
    held = await deps.hold(owner);
    if (!held) return;
    const result = await deps.send({ sender: { to: "parent" }, to: account.email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId, childId } }, {
      options: {
        async admit() {
          const email = await deps.confirmedEmail(parentId, attemptId);
          return !!email && email.toLowerCase() === account.email.toLowerCase();
        },
      },
    });
    if (result.status !== "refused") {
      // It went, or may have: the hold is never released from here on.
      const sent = held;
      held = null;
      if (result.status === "sent") await deps.settle(owner, sent, result.emailId);
      else console.warn("[assessment v2] report email outcome unknown", attemptId);
      return;
    }
    console.warn("[assessment v2] report email not sent", attemptId);
  } catch {
    console.warn("[assessment v2] report email failed", attemptId);
  }
  // Nothing went: a later send (the results email's recovery, when it covers this family) may try.
  if (held) await deps.settle(owner, held).catch(() => console.warn("[assessment v2] report email hold not released", attemptId));
}
