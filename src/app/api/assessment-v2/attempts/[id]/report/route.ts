import { linkOrigin } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { readTokenReportRoute, reportDeliveryRoute, sendReportRoute } from "@/lib/assessment-v2-attempt/report-route";
import { claimV2Session, reportSendServerDeps } from "@/lib/assessment-v2-attempt/server";
import { loadV2TokenReport } from "@/lib/assessment-v2-report/server";
import { adminClient } from "@/lib/supabase-admin";

// UNI-345: the placement report after the v2 test, by the attempt token (Authorization: Bearer, never in the address).
// POST { email?, firstName, region, goals }: a signed-in parent with a confirmed email claims at once and gets the email at
// the account's address; anyone else gets a pending claim and the email with a one-time save link.
export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/report">) {
  const { id } = await ctx.params;
  return sendReportRoute(request, id, () => assessmentV2Access(), claimV2Session, reportSendServerDeps, linkOrigin);
}

// The report before any account: while the test is unsaved with an open pending claim.
export async function GET(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/report">) {
  const { id } = await ctx.params;
  const delivery = new URL(request.url).searchParams.get("delivery");
  if (delivery !== null) return reportDeliveryRoute(request, id, delivery, () => assessmentV2Access(), reportSendServerDeps);
  return readTokenReportRoute(request, id, () => assessmentV2Access(), (attemptId, token) => loadV2TokenReport(adminClient(), attemptId, token));
}
