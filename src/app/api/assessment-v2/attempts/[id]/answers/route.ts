import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { submitAnswerRoute } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

// Answers the current question of an Assessment v2 attempt: { questionId, boxes, timeMs, awayCount?, awayMs? }.
// Gives the next question or the result. Out-of-order, repeated and expired answers are refused.
export async function POST(request: Request, ctx: RouteContext<"/api/assessment-v2/attempts/[id]/answers">) {
  const { id } = await ctx.params;
  return submitAnswerRoute(request, id, () => assessmentV2Access(), assessmentV2ServerDeps);
}
