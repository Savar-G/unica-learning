// The saved report email's server dependencies. Its own module so the claim deps (server.ts) send no email themselves.
// It loads the report with plan: false, so it reads no plan (plan-access-emails.test.ts).
import "server-only";
import { loadV2ReportView } from "@/lib/assessment-v2-report/server";
import { sendEmail } from "@/lib/email-delivery";
import type { adminClient } from "@/lib/supabase-admin";
import { emailSavedReport, type SavedReportEmailDeps, type SavedReportOwner } from "./report-send";

/** The saved report email's reads, its hold on the attempt's one report email, and the transport. */
function savedReportEmailDeps(db: NonNullable<ReturnType<typeof adminClient>>): SavedReportEmailDeps {
  return {
    loadReport: async (parentId, attemptId) => {
      // plan: false — the email shows the report only: it reads no plan and plans no workbook.
      const loaded = await loadV2ReportView(db, parentId, attemptId, undefined, { plan: false });
      return loaded.status === "found" ? loaded.report : null;
    },
    confirmedEmail: async (parentId, attemptId) => {
      const { data, error } = await db.rpc("assessment_v2_report_email", { p_parent_id: parentId, p_attempt_id: attemptId });
      return error ? null : data;
    },
    hold: async ({ attemptId, parentId, childId }) => {
      const { data, error } = await db.rpc("assessment_v2_hold_report_email", { p_attempt_id: attemptId, p_parent_id: parentId, p_child_id: childId });
      return error ? null : data;
    },
    settle: async ({ attemptId, parentId, childId }, held, emailId) => {
      const { data, error } = await db.rpc("settle_report_v2_results_email", {
        p_attempt: attemptId, p_parent: parentId, p_child: childId, p_claimed_at: held, ...(emailId && { p_email_id: emailId }),
      });
      if (error || !data) console.error("[assessment v2] report email hold could not be settled", attemptId);
    },
    send: sendEmail,
  };
}

/** Emails the saved report to the parent's confirmed address, once per attempt (see emailSavedReport). */
export function sendSavedReportEmail(db: NonNullable<ReturnType<typeof adminClient>>, owner: SavedReportOwner, account: { email: string }, origin: string): Promise<void> {
  return emailSavedReport(owner, account, origin, savedReportEmailDeps(db));
}
