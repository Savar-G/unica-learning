import { linkOrigin } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { resumeLinkRoute } from "@/lib/assessment-v2-attempt/resume-route";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

// "Email me a link to finish later": { email } with the attempt token. Sends the resume link once and stores no address.
export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/resume-link">) {
  const { id } = await ctx.params;
  return resumeLinkRoute(request, id, () => assessmentV2Access(), assessmentV2ServerDeps, { origin: linkOrigin });
}
