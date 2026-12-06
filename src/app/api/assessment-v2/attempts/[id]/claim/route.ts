import { after } from "next/server";
import { queueWorkbookPreview } from "@/lib/assessment-v2-report/preview-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { claimAttemptRoute } from "@/lib/assessment-v2-attempt/claim-route";
import { claimV2ServerDeps, claimV2Session } from "@/lib/assessment-v2-attempt/server";

// Saves a finished Assessment v2 attempt to the signed-in parent with a confirmed email (UNI-318), by the attempt token
// (Authorization: Bearer, or x-attempt-token): { existingChildId } or { firstName }, plus { region, goals }.
export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/claim">) {
  const { id } = await ctx.params;
  return claimAttemptRoute(request, id, () => assessmentV2Access(), claimV2Session, () => {
    const deps = claimV2ServerDeps();
    if (!deps) return null;
    return { ...deps, onClaim: (parentId, attemptId) => {
      if (process.env.REPORT_V2_ENABLED === "on") after(() => queueWorkbookPreview(parentId, attemptId));
    } };
  });
}
