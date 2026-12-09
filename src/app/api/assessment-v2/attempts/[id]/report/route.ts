import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { reportAccount } from "@/lib/assessment-v2-attempt/server";
import { previewReportRoute } from "@/lib/assessment-v2-attempt/report-route";
import { loadV2TokenReport } from "@/lib/assessment-v2-report/server";
import { adminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/report">) {
  const { id } = await ctx.params;
  return previewReportRoute(request, id, assessmentV2Access, (attemptId, token, region) => {
    const admin = adminClient();
    return loadV2TokenReport(admin, attemptId, token, region, async () => {
      if (!admin || process.env.REPORT_V2_ENABLED !== "on") return false;
      const account = await reportAccount();
      if (!account) return false;
      if (process.env.REPORT_V2_PUBLIC === "on") return true;
      const family = await admin.from("test_accounts").select("parent_id").eq("parent_id", account.parentId).maybeSingle();
      return !family.error && family.data?.parent_id === account.parentId;
    });
  });
}
