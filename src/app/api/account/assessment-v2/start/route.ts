import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { parentStartRoute } from "@/lib/assessment-v2-attempt/parent-start-route";
import { parentStartServerDeps } from "@/lib/assessment-v2-attempt/server";
import { parentId, sessionClient } from "@/lib/supabase-auth";

// A signed-in parent starts (or resumes) an Assessment v2 test for one of their children (UNI-319). Body: { childId }.
// Behind ASSESSMENT_V2_ENABLED (test families and admins only unless `on`). The attempt belongs to the family from its
// first row, so the parent reads and answers it at /api/assessment-v2/attempts/[id] with their session, no token.
export async function POST(request: Request) {
  return parentStartRoute(
    request,
    async () => parentId(await sessionClient()),
    (parent) => assessmentV2Access(process.env, { signedIn: async () => parent }),
    parentStartServerDeps,
  );
}
