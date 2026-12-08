import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { startAttemptRoute } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";

// Starts an anonymous Assessment v2 attempt (UNI-316). Body: { grade } only; a name or an email is refused (D-348).
// Behind ASSESSMENT_V2_ENABLED (test families and admins only unless `on`). The token in the reply is the only key.
export async function POST(request: Request) {
  return startAttemptRoute(request, () => assessmentV2Access(), assessmentV2ServerDeps);
}
