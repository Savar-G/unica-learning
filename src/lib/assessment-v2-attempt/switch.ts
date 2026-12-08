// ASSESSMENT_V2_ENABLED (.env.example): exact `on` opens the v2 test to everyone, exact `off` closes it to everyone, and
// anything else (unset or `test-only`, the production default) opens it only to signed-in test families
// (public.test_accounts) and admins (public.admin_users). Only `on` also cuts new tests over from v1 (cutover.ts,
// UNI-333): new public and parent starts open v2, while a v1 test in progress finishes on v1 and v1 reports stay open.
export type AssessmentV2Mode = "on" | "off" | "test-only";

export function assessmentV2Mode(env: Readonly<Record<string, string | undefined>>): AssessmentV2Mode {
  const value = env.ASSESSMENT_V2_ENABLED;
  return value === "on" || value === "off" ? value : "test-only";
}

/** Whether a caller may use the v2 test: `marked` is true only for a signed-in test family or admin. */
export const assessmentV2Open = (mode: AssessmentV2Mode, marked: boolean): boolean => mode === "on" || (mode === "test-only" && marked);

/** The v2 test's first page: a signed-out visitor's /start opens it once the switch is `on` (cutover.ts). */
export const V2_START_PATH = "/start/test";
