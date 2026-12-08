// Server-only gate of the v2 test (ASSESSMENT_V2_ENABLED, switch.ts): `on` opens it, `off` closes it, and otherwise
// only a signed-in test family or admin may use it. Read on every request; never cached.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { markedFamily } from "@/lib/scan-pages-access";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { signupPauseCutoff, signupPauseState } from "@/lib/signup-pause-server";
import { assessmentV2Mode, assessmentV2Open } from "./switch";

/** `paused`: closed by a signup pause (SIGNUP_PAUSE_FROM), not by the switch, so a page can send the visitor to /start. */
export interface AssessmentV2Access { open: boolean; parentId: string | null; paused?: true }

/** Whether this request may use the v2 test, and the signed-in parent (if any). */
export async function assessmentV2Access(
  env: Readonly<Record<string, string | undefined>> = process.env,
  deps: { signedIn?: () => Promise<string | null>; db?: SupabaseClient<Database> | null } = {},
): Promise<AssessmentV2Access> {
  const mode = assessmentV2Mode(env);
  if (mode === "off") return { open: false, parentId: null };
  const parent = await (deps.signedIn ?? (async () => parentId(await sessionClient())))();
  // A guest attempt can become a first signup at claim. During the pause v2 needs a saved, pre-cutoff family.
  const cutoff = signupPauseCutoff(env);
  if (cutoff !== null && await signupPauseState(parent, { db: deps.db === undefined ? adminClient() : deps.db, cutoff }) !== "open") {
    return { open: false, parentId: null, paused: true };
  }
  if (mode === "on") return { open: true, parentId: parent };
  const marked = parent ? await markedFamily(parent, deps.db === undefined ? adminClient() : deps.db) : false;
  return { open: assessmentV2Open(mode, marked), parentId: parent };
}
