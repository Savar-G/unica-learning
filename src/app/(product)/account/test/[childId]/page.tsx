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
import { ReturningParentMobile } from "@/components/parent-mobile";

export const metadata = pageMetadata({
  path: "/account/test",
  title: "Math test",
  description: "Your child's free math assessment.",
  index: false,
});

// The child's test. The child is read with the parent's own session, so row-level security returns only their children.
export default async function TestPage(props: PageProps<"/account/test/[childId]">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect("/sign-in");
  // On a phone the account page asks for a laptop or tablet (D-082).
  if (userAgent({ headers: await headers() }).device.type === "mobile") redirect("/account");

  const { childId } = await props.params;
  // Read v2 attempts alongside the child and v1 state so the cut-over adds no extra round trip; wrap errors so an early
  // notFound() or goals redirect never triggers an unhandled rejection.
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
    // Null when the tests cannot be read (UNI-333): the v2 cut-over below then starts nothing.
    parentStartStatesOrNull(parent, childId),
  ]);
  if (!child) notFound();
  // D-325: a child with no test yet starts only after the parent's goals, then comes back here.
  if (!assessmentStartsPaused() && await childNeedsGoals(db, parent, child.id)) redirect(goalsPath(`/account/test/${child.id}`, child.id));
  // UNI-333 (D-352): the child's own v2 attempt comes first (an open one resumes at /start/resume, a test completed in the
  // last 30 days opens its report), and once ASSESSMENT_V2_ENABLED is exactly `on`, a new test for a child in Grades 3 to
  // 12 is the v2 test, started here. An open v1 test still continues and finishes below, on v1. When the child's tests
  // cannot be read, the cut-over throws rather than start a v2 test over an open v1 test or a 30-day wait.
  const mobileForm = `/account/test/${child.id}?mobile=1`;
  const v2 = await parentTestTarget({
    env: process.env, parentId: parent, childId: child.id, grade: child.grade, v1State: states && stateFor(states, child.id),
    v2Attempts: async () => {
      const res = await v2AttemptsPromise;
      if (!res.ok) throw res.error;
      return res.attempts;
    },
    gate: () => assessmentV2Access(process.env, { signedIn: async () => parent }),
    beforeNew: async () => {
      const { data, error } = await db.from("parents").select("phone").eq("id", parent).maybeSingle();
      if (error || !data) throw new Error("Unable to read parent mobile status");
      return data.phone ? null : mobileForm;
    },
    // Lazy-import the v2 server stack only when ASSESSMENT_V2_ENABLED="on" actually starts a new v2 attempt.
    deps: async () => (await import("@/lib/assessment-v2-attempt/server")).parentStartServerDeps(),
  });
  if (v2 === mobileForm) return <ReturningParentMobile child={child.first_name} />;
  if (v2) redirect(v2);
  // #72: an open test continues where it stopped; after one ran out of time the next has new questions.
  const state = stateFor(states ?? new Map(), child.id);
  const mode = state.kind === "resume" || state.kind === "finish" ? state.kind : state.kind === "expired" ? "restart" : "new";

  const grade = child.grade as Grade;
  // A test that cannot be built for this grade shows "not ready".
  let ready = true;
  try {
    createAdaptiveSession({ grade, province: child.province }, 0);
  } catch {
    ready = false;
  }
  const band = bandFor(grade);
  // #253: a resume past the break (stage 1 locked) says the child can go back until the end of the test.
  const afterBreak = state.kind === "resume" && state.afterBreak === true;
  // #253: every answer is in and the next step is the part 2 grid: "Check your answers, then press Done checking."
  const checkGrid = state.kind === "finish" && state.checkGrid === true;
  return <TakeTest childId={child.id} name={child.first_name} breakAfter={band.stage1} ready={ready} done={state.kind === "wait"} mode={mode} typing={band.whiteboardTyping} afterBreak={afterBreak} checkGrid={checkGrid} />;
}
