import type { StartState } from "@/lib/assessment";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import type { AssessmentV2Access } from "./access-server";
import { hasOpenV2, withV2Attempts, type V2ChildAttempt } from "./account-state";
import { startParentAttemptV2, type ParentStartV2Deps } from "./parent-start";
import { assessmentWaitlistPath, gradeIsLive, placementLiveGrades } from "./live-levels";
import { isV2Grade } from "./service";
import { assessmentV2Mode, V2_START_PATH } from "./switch";
import { attemptPath } from "./test-client";

type Env = Readonly<Record<string, string | undefined>>;

export async function publicStartTarget(
  env: Env,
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

const opensNewTest = (state: StartState): boolean => state.kind === "start" || state.kind === "expired";

export interface ParentTestInput {
  env: Env;
  parentId: string;
  childId: string;
  grade: number;
  v1State: StartState | null;
  v2Attempts: () => Promise<V2ChildAttempt[]>;
  gate: () => Promise<AssessmentV2Access>;
  deps: () => ParentStartV2Deps | null | Promise<ParentStartV2Deps | null>;
  start?: typeof startParentAttemptV2;
  now?: number;
}

export async function parentTestTarget(input: ParentTestInput): Promise<string | null> {
  const { v1State } = input;
  if (v1State && (v1State.kind === "resume" || v1State.kind === "finish")) return null;
  const cutOver = assessmentV2Mode(input.env) === "on" && isV2Grade(input.grade);
  let attempts: V2ChildAttempt[];
  try {
    attempts = (await input.v2Attempts()).filter((a) => a.childId === input.childId);
  } catch (e) {
    if (cutOver) throw e;
    console.error("[test] v2 attempts read failed", e instanceof Error ? e.message : e);
    attempts = [];
  }
  const now = input.now ?? Date.now();
  let open: boolean | undefined;
  const gateOpen = async () => (open ??= (await input.gate()).open);
  const resumable = hasOpenV2(attempts, now) && await gateOpen();
  const merged = withV2Attempts(v1State ?? { kind: "start", retake: false }, attempts, input.childId, now, { resumable });
  if (merged?.route) return merged.route.path;
  if (assessmentStartsPaused(input.env) && (!v1State || opensNewTest(merged?.state ?? v1State))) return "/account";

  if (!cutOver) return null;
  if (v1State && !opensNewTest(merged?.state ?? v1State)) return null;
  if (!(await gateOpen())) return null;
  if (!v1State) throw new Error("assessment v2 cut-over: the child's v1 tests cannot be read");
  const grades = placementLiveGrades(input.env);
  if (!grades) throw new Error("assessment v2 cut-over: invalid admission range");
  if (!gradeIsLive(input.grade, grades)) return assessmentWaitlistPath(input.grade);
  const deps = await input.deps();
  if (!deps) throw new Error("assessment v2 cut-over: the secret key is not set");
  const started = await (input.start ?? startParentAttemptV2)({ parentId: input.parentId, childId: input.childId, ...deps });
  if (!started.ok) throw new Error(`assessment v2 cut-over: ${started.code}`);
  return attemptPath(started.attemptId);
}

export interface NewV1Input {
  env: Env;
  grade: number;
  gate: () => Promise<AssessmentV2Access>;
  openV2: () => Promise<boolean>;
}

export async function newV1Refused(input: NewV1Input): Promise<boolean> {
  const mode = assessmentV2Mode(input.env);
  if (mode === "off" || !isV2Grade(input.grade)) return false;
  if (!(await input.gate()).open) return false;
  return mode === "on" || await input.openV2();
}
