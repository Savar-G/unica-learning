import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { userAgent } from "next/server";
import { bandFor, createAdaptiveSession, type Grade } from "@/lib/assessment";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { parentTestTarget } from "@/lib/assessment-v2-attempt/cutover";
import { parentStartServerDeps } from "@/lib/assessment-v2-attempt/server";
import { stateFor } from "@/lib/test-attempt";
import { parentStartStates } from "@/lib/test-attempt-server";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { goalsPath } from "@/lib/child-goals";
import { childNeedsGoals } from "@/lib/child-goals-server";
import { TakeTest } from "@/components/test";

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
  const [{ data: child }, states] = await Promise.all([
    db.from("children").select("id, first_name, grade, province").eq("id", childId).maybeSingle(),
    parentStartStates(parent, childId),
  ]);
  if (!child) notFound();
  // D-325: a child with no test yet starts only after the parent's goals, then comes back here.
  if (await childNeedsGoals(db, parent, child.id)) redirect(goalsPath(`/account/test/${child.id}`, child.id));
  // #72: an open test continues where it stopped; after one ran out of time the next has new questions.
  const state = stateFor(states, child.id);
  // UNI-333 (D-351): once ASSESSMENT_V2_ENABLED is exactly `on`, a new test for a child in Grades 3 to 12 is the v2 test,
  // started (or resumed) here and answered at /start/resume. An open v1 test still continues and finishes below, on v1.
  const v2 = await parentTestTarget({
    env: process.env, parentId: parent, childId: child.id, grade: child.grade, v1State: state,
    gate: () => assessmentV2Access(process.env, { signedIn: async () => parent }), deps: parentStartServerDeps,
  });
  if (v2) redirect(v2);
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
