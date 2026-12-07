import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { previewReportRoute } from "@/lib/assessment-v2-attempt/report-route";
import { loadV2TokenReport } from "@/lib/assessment-v2-report/server";
import { adminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/report">) {
  const { id } = await ctx.params;
  return previewReportRoute(request, id, assessmentV2Access, (attemptId, token, region) => loadV2TokenReport(adminClient(), attemptId, token, region));
}
