import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { parentStartRoute } from "@/lib/assessment-v2-attempt/parent-start-route";
import { parentStartServerDeps } from "@/lib/assessment-v2-attempt/server";
import { parentId, sessionClient } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  return parentStartRoute(
    request,
    async () => parentId(await sessionClient()),
    (parent) => assessmentV2Access(process.env, { signedIn: async () => parent }),
    parentStartServerDeps,
  );
}
