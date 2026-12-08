import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { factsRoute } from "@/lib/assessment-v2-attempt/facts-route";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/facts/end">) {
  const { id } = await ctx.params;
  return factsRoute(request, id, "end", assessmentV2Access, assessmentV2ServerDeps);
}
