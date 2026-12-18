export type AssessmentV2Mode = "on" | "off" | "test-only";

export function assessmentV2Mode(env: Readonly<Record<string, string | undefined>>): AssessmentV2Mode {
  const value = env.ASSESSMENT_V2_ENABLED;
  return value === "on" || value === "off" ? value : "test-only";
}

export const assessmentV2Open = (mode: AssessmentV2Mode, marked: boolean): boolean => mode === "on" || (mode === "test-only" && marked);

export const V2_START_PATH = "/start/test";
