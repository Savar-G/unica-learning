import { loadFamilyRegion } from "@/lib/family-time-server";
import Link from "next/link";
import { headers } from "next/headers";
import { after } from "next/server";
import { notFound, redirect } from "next/navigation";
import { pageMetadata } from "@/lib/metadata";
import { startWhen, familyZone } from "@/lib/family-time";
import { CURRICULA } from "@/lib/signup";
import { stateFor } from "@/lib/test-attempt";
import { parentStartStates } from "@/lib/test-attempt-server";
import { accountTestStates, prefetchV2ChildAttempts } from "@/lib/assessment-v2-attempt/account-state-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { gradeTestNote } from "@/lib/account";
import { gradeLabel } from "@/lib/assessment/grades";
import { isUuid } from "@/lib/assessment-store";
import { recordReminderClick } from "@/lib/email-clicks";
import { isPhone } from "@/lib/account-server";
import { isReminderKind } from "@/lib/reminders";
import { startPath } from "@/lib/sign-in-link";
import { goalsPath } from "@/lib/child-goals";
import { childNeedsGoals } from "@/lib/child-goals-server";
import { StartTest, TrackOnce } from "@/components/account";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/account/start",
  title: "Start the test",
  description: "Your child's free math assessment.",
  index: false,
});

// One child's start screen: the phone-to-laptop sign-in link opens it (#63), so the parent can hand the device over.
// Its button opens the test (#64) at /account/test/<child>.
export default async function StartScreen({ params, searchParams }: PageProps<"/account/start/[child]">) {
  const { child: id } = await params;
  const { via, reminder, a } = await searchParams;
  // A reminder email (#73) links here: "continue", "come_back", "start" or "start_followup", with its test (`a`) for
  // the first two.
  const fromReminder = isReminderKind(reminder) ? reminder : null;
  const reminderTest = fromReminder && typeof a === "string" && isUuid(a) ? a : null;
  const db = await sessionClient();
  const parent = await parentId(db);
  // Signed out (a reminder or another device): sign in, then come back to this child's start screen.
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(`${startPath(id)}${fromReminder ? `?reminder=${fromReminder}${reminderTest ? `&a=${reminderTest}` : ""}` : ""}`)}`);
  // Row-level security returns only this parent's children; an id that is not a uuid finds nothing.
  const [{ data: child }, states, { data: family }, v2Prefetched] = await Promise.all([
    db.from("children").select("id, first_name, grade, province").eq("id", id).maybeSingle(),
    parentStartStates(parent, id),
    db.from("parents").select("postal, time_zone").maybeSingle(),
    prefetchV2ChildAttempts(parent, id),
  ]);
  if (!child) notFound();
  // D-325: a child with no test yet starts only after the parent's goals; then back to this screen with its query.
  if (await childNeedsGoals(db, parent, child.id)) {
    const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))).toString();
    redirect(goalsPath(`${startPath(child.id)}${query ? `?${query}` : ""}`, child.id));
  }
  // The click on the reminder's button (D-105), counted after the page is sent, so it never slows or stops the page.
  if (fromReminder) {
    after(async () => {
      const admin = adminClient();
      if (admin) await recordReminderClick(admin, parent, child.id, fromReminder, reminderTest);
    });
  }
  // Start, continue, start again after 24 hours, or wait 30 days after a completed test (#72), v1 or v2 (UNI-333).
  const { states: merged, v2Reports } = await accountTestStates(parent, [child.id], states, undefined, v2Prefetched);
  const state = stateFor(merged, child.id);
  // A v2 report is ready as soon as the test ends: the wait after it links to it.
  const v2Report = v2Reports.get(child.id);
  const report = state.kind === "wait" && v2Report?.completedAt === state.completedAt ? v2Report.path : undefined;
  const region = await loadFamilyRegion(db, parent);
  const phone = isPhone(await headers());

  return (
    <SupportPage label="Free math assessment" title={`${child.first_name}'s math test.`}>
      {via === "link" && <TrackOnce event="sign_in" props={{ channel: "link" }} />}
      {fromReminder && <TrackOnce event="reminder_open" props={{ status: fromReminder }} />}
      <p className="small">{gradeLabel(child.grade)} · {CURRICULA[child.province]}</p>
      {/* D-156: Kindergarten hears the questions. */}
      {gradeTestNote(child.grade) && <p className="small">{gradeTestNote(child.grade)}</p>}
      {/* Inside the 30 days after a test there is nothing to start, on any device (#72): the screen gives the date. */}
      {phone && state.kind !== "wait" ? (
        <div className="acct-card acct-phone">
          <TrackOnce event="phone_screen" />
          <h2>Use a laptop or tablet for the test.</h2>
          <p>A phone screen is too small for the test. Go to your account to email yourself a sign-in link for the laptop or tablet.</p>
        </div>
      ) : (
        <>
          {state.kind !== "wait" && <p className="lead">{child.first_name} takes the test alone, on this device, in one sitting. Start when {child.first_name} is ready.</p>}
          <div className="acct-begin"><StartTest childId={child.id} name={child.first_name} state={state} report={report} when={startWhen(state, familyZone({ timeZone: family?.time_zone, postal: family?.postal, ...region }))} /></div>
        </>
      )}
      <p className="small acct-out"><Link href="/account">Your account</Link></p>
    </SupportPage>
  );
}
