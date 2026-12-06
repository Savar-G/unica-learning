import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { factsRoute } from "@/lib/assessment-v2-attempt/facts-route";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

export async function GET(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/facts">) {
  const { id } = await ctx.params;
  return factsRoute(request, id, "read", assessmentV2Access, assessmentV2ServerDeps);
}

export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/facts">) {
  const { id } = await ctx.params;
  return factsRoute(request, id, "start", assessmentV2Access, assessmentV2ServerDeps);
}
