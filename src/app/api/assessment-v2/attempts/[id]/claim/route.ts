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
    // Keep the handler the deps already carry (the results email) and queue the preview after it. The owner arrives as
    // (parentId, attemptId) or as one object with both, whichever shape the claim route is on.
    const prior = deps.onClaim;
    return { ...deps, onClaim: (...args: Parameters<NonNullable<typeof prior>>) => {
      prior?.(...args);
      const [first, second] = args;
      const owner = typeof first === "string" ? { parentId: first, attemptId: second as string } : first;
      if (process.env.REPORT_V2_ENABLED === "on") after(() => queueWorkbookPreview(owner.parentId, owner.attemptId));
    } };
  });
}
