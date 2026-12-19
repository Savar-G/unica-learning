import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { userAgent } from "next/server";
import { bandFor, createAdaptiveSession, type Grade } from "@/lib/assessment";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { parentTestTarget } from "@/lib/assessment-v2-attempt/cutover";
import type { V2ChildAttempt } from "@/lib/assessment-v2-attempt/account-state";
import { readV2ChildAttempts } from "@/lib/assessment-v2-attempt/account-state-server";
import { stateFor } from "@/lib/test-attempt";
import { parentStartStatesOrNull } from "@/lib/test-attempt-server";
import { pageMetadata } from "@/lib/metadata";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { goalsPath } from "@/lib/child-goals";
import { childNeedsGoals } from "@/lib/child-goals-server";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { TakeTest } from "@/components/test";

export const metadata = pageMetadata({
  path: "/account/test",
  title: "Math test",
  description: "Your child's free math assessment.",
  index: false,
});

export default async function TestPage(props: PageProps<"/account/test/[childId]">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect("/sign-in");
  if (userAgent({ headers: await headers() }).device.type === "mobile") redirect("/account");

  const { childId } = await props.params;
  // External (Next.js / Node.js): notFound() and redirect() throw before this promise is awaited, so attach a catch handler to avoid unhandledRejection.
  const v2AttemptsPromise = (async (): Promise<{ ok: true; attempts: V2ChildAttempt[] } | { ok: false; error: unknown }> => {
    try {
      const admin = adminClient();
      if (!admin) return { ok: false, error: new Error("assessment v2 child attempts: the secret key is not set") };
      return { ok: true, attempts: await readV2ChildAttempts(admin, parent, childId) };
    } catch (error) {
      return { ok: false, error };
    }
  })();
  const [{ data: child }, states] = await Promise.all([
    db.from("children").select("id, first_name, grade, province").eq("id", childId).maybeSingle(),
    parentStartStatesOrNull(parent, childId),
  ]);
  if (!child) notFound();
  if (!assessmentStartsPaused() && await childNeedsGoals(db, parent, child.id)) redirect(goalsPath(`/account/test/${child.id}`, child.id));
  const v2 = await parentTestTarget({
    env: process.env, parentId: parent, childId: child.id, grade: child.grade, v1State: states && stateFor(states, child.id),
    v2Attempts: async () => {
      const res = await v2AttemptsPromise;
      if (!res.ok) throw res.error;
      return res.attempts;
    },
    gate: () => assessmentV2Access(process.env, { signedIn: async () => parent }),
    deps: async () => (await import("@/lib/assessment-v2-attempt/server")).parentStartServerDeps(),
  });
  if (v2) redirect(v2);
  const state = stateFor(states ?? new Map(), child.id);
  const mode = state.kind === "resume" || state.kind === "finish" ? state.kind : state.kind === "expired" ? "restart" : "new";

  const grade = child.grade as Grade;
  let ready = true;
  try {
    createAdaptiveSession({ grade, province: child.province }, 0);
  } catch {
    ready = false;
  }
  const band = bandFor(grade);
  const afterBreak = state.kind === "resume" && state.afterBreak === true;
  const checkGrid = state.kind === "finish" && state.checkGrid === true;
  return <TakeTest childId={child.id} name={child.first_name} breakAfter={band.stage1} ready={ready} done={state.kind === "wait"} mode={mode} typing={band.whiteboardTyping} afterBreak={afterBreak} checkGrid={checkGrid} />;
}
