import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { readAttemptRoute } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

// Reads an Assessment v2 attempt by its token (Authorization: Bearer, or x-attempt-token) or its signed-in owner: the
// next question, or the result once finished. Never the expected answers, never the team-only flags.
export async function GET(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]">) {
  const { id } = await ctx.params;
  return readAttemptRoute(request, id, () => assessmentV2Access(), assessmentV2ServerDeps);
}
