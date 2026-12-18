import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { submitAnswerRoute } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/answers">) {
  const { id } = await ctx.params;
  return submitAnswerRoute(request, id, () => assessmentV2Access(), assessmentV2ServerDeps);
}
