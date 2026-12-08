// ASSESSMENT_V2_ENABLED (docs/environment.md): exact `on` opens the v2 test to everyone, exact `off` closes it to
// everyone, and anything else (unset or `test-only`, the production default) opens it only to signed-in test families
// (public.test_accounts) and admins (public.admin_users). The v1 test is never affected.
export type AssessmentV2Mode = "on" | "off" | "test-only";

export function assessmentV2Mode(env: Readonly<Record<string, string | undefined>>): AssessmentV2Mode {
  const value = env.ASSESSMENT_V2_ENABLED;
  return value === "on" || value === "off" ? value : "test-only";
}

/** Whether a caller may use the v2 test: `marked` is true only for a signed-in test family or admin. */
export const assessmentV2Open = (mode: AssessmentV2Mode, marked: boolean): boolean => mode === "on" || (mode === "test-only" && marked);
