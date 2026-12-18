import { linkOrigin } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { claimAttemptRoute } from "@/lib/assessment-v2-attempt/claim-route";
import { claimV2ServerDeps, claimV2Session } from "@/lib/assessment-v2-attempt/server";

export const maxDuration = 300;

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/claim">) {
  const { id } = await ctx.params;
  return claimAttemptRoute(request, id, () => assessmentV2Access(), claimV2Session, () => claimV2ServerDeps(linkOrigin(request)));
}
