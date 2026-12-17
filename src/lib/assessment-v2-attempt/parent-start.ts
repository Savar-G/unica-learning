// A signed-in parent starts a v2 test for one of their children (UNI-319). The attempt belongs to the family and the
// child from its first row (claimed at start, no claim step), so the parent reads and answers it through the session
// alone: no token reaches the browser (a random token's hash still fills the column). An open attempt still inside its
// 24-hour window is resumed first, on its own pinned ladder only, so a live bank that cannot be read never blocks it; one
// past its window is expired. Only a new attempt reads the live ladder, and its start is one atomic step
// (startOwnedAttempt) that still resumes instead of duplicating when two starts race. When the child already has a v2 workbook or bank state, the test is report-only:
// it never changes where Workbook 1 starts.
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { assessmentWaitlistMessage, gradeIsLive, placementLiveGrades } from "./live-levels";
import type { ParentStartV2Store } from "./parent-start-store";
import type { AttemptStartDeps } from "./start";
import { isV2Grade, prepareAttempt, readAttempt, refuse, type OnCompleted, type ReportDamagedFacts } from "./service";
import { V2_MAX_GRADE, V2_MIN_GRADE, type AttemptV2Outcome, type AttemptV2View } from "./types";

export interface ParentStartV2Deps { store: ParentStartV2Store; bankStore: BankStore; now: () => number; newSeed: () => number; newToken: () => string; reportDamagedFacts?: ReportDamagedFacts; start?: AttemptStartDeps; onCompleted?: OnCompleted }

/** The attempt's view, with whether it was resumed, the child, and whether it is report-only. Never a token or flags. */
export type ParentStartedV2 = AttemptV2View & { resumed: boolean; childId: string; reportOnly: boolean };

export async function startParentAttemptV2(input: { parentId: string; childId: string } & ParentStartV2Deps): Promise<AttemptV2Outcome<ParentStartedV2>> {
  const { parentId, childId, store } = input;
  const child = await store.child(parentId, childId);
  if (!child) return refuse("not_found", "No child was found.");
  if (!isV2Grade(child.grade)) return refuse("bad_request", `This test is for children in Grades ${V2_MIN_GRADE} to ${V2_MAX_GRADE}.`);

  // The open attempt's view on its own pinned ladder; one whose engine already finished is completed here, and one past
  // its window is expired (conditionally) so a new attempt starts below.
  for (const open of await store.openAttempts(parentId, childId)) {
    const read = await readAttempt({ ...input, attemptId: open.id });
    if (!read.ok) {
      if (read.code === "not_found") continue;
      return read;
    }
    if (read.view.status !== "expired") return { ok: true, ...read.view, resumed: true, childId, reportOnly: open.reportOnly };
  }

  if (assessmentStartsPaused()) return refuse("not_found", "No test was found.");

  const grades = placementLiveGrades();
  if (!grades) return refuse("bank_unavailable", "The assessment's admission range is invalid.");
  if (!gradeIsLive(child.grade, grades)) return refuse("grade_not_open", assessmentWaitlistMessage(child.grade));

  const prepared = await prepareAttempt(child.grade, input);
  if (!prepared.ok) return prepared;
  const { attempt, question } = prepared;
  const started = await store.startOwnedAttempt({ ...attempt, parentId, childId });
  if (started.status === "not_found") return refuse("not_found", "No child was found.");
  if (started.status === "created") {
    return {
      ok: true, status: "in_progress", attemptId: started.attemptId, grade: child.grade, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: attempt.resumeUntil, question,
      resumed: false, childId, reportOnly: started.reportOnly,
    };
  }
  // A start that raced this one created the attempt meanwhile.
  const read = await readAttempt({ ...input, attemptId: started.attemptId });
  if (!read.ok) return read;
  return { ok: true, ...read.view, resumed: true, childId, reportOnly: started.reportOnly };
}
