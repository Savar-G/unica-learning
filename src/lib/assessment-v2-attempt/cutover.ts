// The cut-over to the Assessment v2 test (UNI-333, D-351). Only an exact `on` (switch.ts) sends new tests to v2: a
// signed-out visitor's /start opens the v2 test (/start/test) instead of the v1 signup, and a signed-in parent's
// "Start test" (/account/test/<child>) starts or resumes the child's own v2 attempt. Unset, `test-only` and `off` change
// nothing here: every family stays on the v1 test, and test families and admins reach v2 only at its own pages
// (/start/test, /start/resume) and routes. With `on`, these still stay on v1: a v1 test already open for the child (it
// finishes on the v1 engine), the 30-day wait after a completed v1 test, a child outside Grades 3 to 12, and anyone the
// v2 gate closes (access-server.ts: during a signup pause, a guest or a family created after the cutoff). Old v1
// reports (/account/report/<id>) are never routed here.
import type { StartState } from "@/lib/assessment";
import type { AssessmentV2Access } from "./access-server";
import { startParentAttemptV2, type ParentStartV2Deps } from "./parent-start";
import { isV2Grade } from "./service";
import { assessmentV2Mode, V2_START_PATH } from "./switch";
import { attemptPath } from "./test-client";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Where a signed-out visitor's /start goes: the v2 test, with the visit's query (UTM tags, a referral code) carried
 * along, or null to keep the v1 signup. The gate is read only when the switch is exactly `on`.
 */
export async function publicStartTarget(
  env: Env,
  query: Readonly<Record<string, string | string[] | undefined>>,
  gate: () => Promise<AssessmentV2Access>,
): Promise<string | null> {
  if (assessmentV2Mode(env) !== "on") return null;
  if (!(await gate()).open) return null;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of typeof value === "string" ? [value] : value ?? []) search.append(key, item);
  }
  const qs = search.toString();
  return qs ? `${V2_START_PATH}?${qs}` : V2_START_PATH;
}

/** A v1 start state that would open a new v1 test: a first test, a retake, or "Start again" after one ran out of time. */
const opensNewTest = (state: StartState): boolean => state.kind === "start" || state.kind === "expired";

export interface ParentTestInput {
  env: Env;
  parentId: string;
  childId: string;
  grade: number;
  /** The child's v1 state (test-attempt.ts): an open v1 test or the 30-day wait keeps the v1 page. */
  v1State: StartState;
  gate: () => Promise<AssessmentV2Access>;
  deps: () => ParentStartV2Deps | null;
  start?: typeof startParentAttemptV2;
}

/**
 * Where a signed-in parent's "Start test" goes: null keeps the v1 test page; a path opens the child's v2 attempt, started
 * or resumed (startParentAttemptV2 never duplicates an open one). When v2 should open but cannot start, it throws: a
 * cut-over start never falls back to a new v1 test without anyone knowing.
 */
export async function parentTestTarget(input: ParentTestInput): Promise<string | null> {
  if (assessmentV2Mode(input.env) !== "on" || !opensNewTest(input.v1State) || !isV2Grade(input.grade)) return null;
  if (!(await input.gate()).open) return null;
  const deps = input.deps();
  if (!deps) throw new Error("assessment v2 cut-over: the secret key is not set");
  const started = await (input.start ?? startParentAttemptV2)({ parentId: input.parentId, childId: input.childId, ...deps });
  if (!started.ok) throw new Error(`assessment v2 cut-over: ${started.code}`);
  return attemptPath(started.attemptId);
}
