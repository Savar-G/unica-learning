import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { markedFamily } from "@/lib/scan-pages-access";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { assessmentV2Mode, assessmentV2Open } from "./switch";

export interface AssessmentV2Access { open: boolean; parentId: string | null }

export async function assessmentV2Access(
  env: Readonly<Record<string, string | undefined>> = process.env,
  deps: { signedIn?: () => Promise<string | null>; db?: SupabaseClient<Database> | null } = {},
): Promise<AssessmentV2Access> {
  const mode = assessmentV2Mode(env);
  if (mode === "off") return { open: false, parentId: null };
  const parent = await (deps.signedIn ?? (async () => parentId(await sessionClient())))();
  if (mode === "on") return { open: true, parentId: parent };
  const marked = parent ? await markedFamily(parent, deps.db === undefined ? adminClient() : deps.db) : false;
  return { open: assessmentV2Open(mode, marked), parentId: parent };
}
