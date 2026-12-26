import { placementLiveGrades } from "./assessment-v2-attempt/live-levels";
import { V2_MAX_GRADE } from "./assessment-v2-attempt/types";
import { assessmentV2Mode } from "./assessment-v2-attempt/switch";
import { assessmentStartsPaused } from "./signup-pause-server";

export function assessmentStartCopy(env: Readonly<Record<string, string | undefined>>) {
  if (assessmentStartsPaused(env)) return {
    start: "New assessments are paused. Check the start page for updates.",
    report: "If your child already finished, sign in to read their saved report.",
  };
  if (assessmentV2Mode(env) === "on") return {
    start: "Start without an account using your child's first name and school grade. If their grade isn't open yet, you can join the assessment waitlist.",
    report: "After the test, sign in or use the code we email you. Enter your phone number, your child's location and a math goal to save the report.",
  };
  return {
    start: "Create your parent account and confirm your email with the code we send you before your child starts.",
    report: "After the test, sign in to your account to read the report.",
  };
}

export function guideAvailability(env: Readonly<Record<string, string | undefined>>) {
  if (assessmentStartsPaused(env)) return "New assessments are paused.";
  if (assessmentV2Mode(env) !== "on") return "Create your parent account to start.";
  const range = placementLiveGrades(env);
  if (!range || range.lower > V2_MAX_GRADE) return "Check grade availability on the start page.";
  const upper = Math.min(range.upper, V2_MAX_GRADE);
  return range.lower === upper ? `Grade ${upper} is open now.` : `Grades ${range.lower} to ${upper} are open now.`;
}

export const assessmentSteps = assessmentStartCopy(process.env);
export const planAvailability = "After the report, families in Canada can choose a plan. Plans are not open in the United States yet.";
export const workbookWaitlist = "If your report offers a workbook waitlist, you can join without a card.";
