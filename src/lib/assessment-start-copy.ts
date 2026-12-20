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

export const assessmentSteps = assessmentStartCopy(process.env);
export const workbookWaitlist = "If your report offers a workbook waitlist, you can join without a card.";
