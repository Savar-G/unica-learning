import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { startAttemptRoute } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

export async function POST(request: Request) {
  return startAttemptRoute(request, () => assessmentV2Access(), assessmentV2ServerDeps);
}
