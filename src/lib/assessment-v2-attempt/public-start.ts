import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import type { AssessmentV2Access } from "./access-server";
import { assessmentV2Mode, V2_START_PATH } from "./switch";

export async function publicStartTarget(
  env: Readonly<Record<string, string | undefined>>,
  query: Readonly<Record<string, string | string[] | undefined>>,
  gate: () => Promise<AssessmentV2Access>,
): Promise<string | null> {
  if (assessmentStartsPaused(env) || assessmentV2Mode(env) !== "on") return null;
  if (!(await gate()).open) return null;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of typeof value === "string" ? [value] : value ?? []) search.append(key, item);
  }
  const qs = search.toString();
  return qs ? `${V2_START_PATH}?${qs}` : V2_START_PATH;
}
