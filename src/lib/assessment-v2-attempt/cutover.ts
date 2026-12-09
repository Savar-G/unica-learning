// The cut-over to the Assessment v2 test (UNI-333, D-352). Only an exact `on` (switch.ts) sends new tests to v2: a
// signed-out visitor's /start opens the v2 test (/start/test) instead of the v1 signup, and a signed-in parent's
// "Start test" (/account/test/<child>) starts or resumes the child's own v2 attempt. Unset, `test-only` and `off` change
// nothing here: every family stays on the v1 test, and test families and admins reach v2 only at its own pages
// (/start/test, /start/resume) and routes. With `on`, these still stay on v1: a v1 test already open for the child (it
// finishes on the v1 engine), the 30-day wait after a completed v1 test, a child outside Grades 3 to 12, and anyone the
// v2 gate closes (access-server.ts: during a signup pause, a guest or a family created after the cutoff). Old v1
// reports (/account/report/<id>) are never routed here. Whatever the switch, "Start test" first sends the parent to the
// child's own v2 attempt (account-state.ts): the open one, or the report of a test completed in the last 30 days, so it
// never opens a second attempt. The v1 start request refuses a new v1 test while v2 is the child's test (newV1Refused).
import type { StartState } from "@/lib/assessment";
import type { AssessmentV2Access } from "./access-server";
import { hasOpenV2, withV2Attempts, type V2ChildAttempt } from "./account-state";
import { startParentAttemptV2, type ParentStartV2Deps } from "./parent-start";
import { assessmentWaitlistPath, gradeIsLive, placementLiveLevels } from "./live-levels";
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

/**
 * Where /start/test and /start/resume send a visitor the v2 gate closes: with `on`, a signup pause (not the switch)
 * closed it, so the visitor goes to /start, which shows the pause, instead of a 404. Null keeps the 404.
 */
export function pausedV2Redirect(env: Env, access: AssessmentV2Access): string | null {
  return !access.open && access.paused && assessmentV2Mode(env) === "on" ? "/start" : null;
}

/** A v1 start state that would open a new v1 test: a first test, a retake, or "Start again" after one ran out of time. */
const opensNewTest = (state: StartState): boolean => state.kind === "start" || state.kind === "expired";

export interface ParentTestInput {
  env: Env;
  parentId: string;
  childId: string;
  grade: number;
  /**
   * The child's v1 state (test-attempt.ts): an open v1 test or the 30-day wait keeps the v1 page. Null when the v1 tests
   * could not be read: the cut-over then starts nothing (it throws), since it cannot tell an open v1 test from none.
   */
  v1State: StartState | null;
  /** The family's own v2 attempts of the child (account-state-server.ts); throws when they cannot be read. */
  v2Attempts: () => Promise<V2ChildAttempt[]>;
  gate: () => Promise<AssessmentV2Access>;
  deps: () => ParentStartV2Deps | null | Promise<ParentStartV2Deps | null>;
  start?: typeof startParentAttemptV2;
  now?: number;
}

/**
 * Where a signed-in parent's "Start test" goes: null keeps the v1 test page; a path opens the child's v2 attempt. First
 * the child's own v2 attempts, under any switch: an open one (when the gate lets it be answered) resumes, and a test
 * completed in the last 30 days opens its report, so a return to "Start test" never starts a second attempt. Then, only
 * with `on`, a new test for a child in Grades 3 to 12 starts on v2 (startParentAttemptV2 never duplicates an open one).
 * When v2 should open but cannot start, or the v1 or v2 tests cannot be read, it throws: a cut-over start never falls
 * back to a new v1 test, or starts over an open v1 test, without anyone knowing.
 */
export async function parentTestTarget(input: ParentTestInput): Promise<string | null> {
  const { v1State } = input;
  // An open v1 test finishes on the v1 engine.
  if (v1State && (v1State.kind === "resume" || v1State.kind === "finish")) return null;
  const cutOver = assessmentV2Mode(input.env) === "on" && isV2Grade(input.grade);
  let attempts: V2ChildAttempt[];
  try {
    attempts = (await input.v2Attempts()).filter((a) => a.childId === input.childId);
  } catch (e) {
    // Only a cut-over start needs them to be sure; the v1 page itself never depended on them.
    if (cutOver) throw e;
    console.error("[test] v2 attempts read failed", e instanceof Error ? e.message : e);
    attempts = [];
  }
  const now = input.now ?? Date.now();
  let open: boolean | undefined;
  const gateOpen = async () => (open ??= (await input.gate()).open);
  const resumable = hasOpenV2(attempts, now) && await gateOpen();
  // Without a readable v1 state, only a v2 route that writes nothing (a resume, a report) is taken here.
  const merged = withV2Attempts(v1State ?? { kind: "start", retake: false }, attempts, input.childId, now, { resumable });
  if (merged?.route) return merged.route.path;

  if (!cutOver) return null;
  if (v1State && !opensNewTest(merged?.state ?? v1State)) return null;
  if (!(await gateOpen())) return null;
  if (!v1State) throw new Error("assessment v2 cut-over: the child's v1 tests cannot be read");
  const range = placementLiveLevels(input.env.ASSESSMENT_V2_LIVE_LEVELS);
  if (range && !gradeIsLive(input.grade, range)) return assessmentWaitlistPath(input.grade);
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
  /** Whether the child has an open v2 attempt inside its window; throws when it cannot be read. */
  openV2: () => Promise<boolean>;
}

/**
 * Whether the v1 start request must refuse a brand-new v1 test (UNI-333): a v1 intro tab opened before the cut-over (or
 * a test family's v1 tab beside an open v2 attempt) must not open a v1 test once v2 is the child's test. Asked only for
 * a new test: resuming or finishing an open v1 test is never refused. Never for a child outside Grades 3 to 12, nor when
 * the v2 gate is closed (a family created after a signup pause's cutoff stays on v1). With `on`, every other new v1
 * test is refused; otherwise only one beside an open v2 attempt. A failed read throws, so the start fails closed.
 */
export async function newV1Refused(input: NewV1Input): Promise<boolean> {
  const mode = assessmentV2Mode(input.env);
  if (mode === "off" || !isV2Grade(input.grade)) return false;
  if (!(await input.gate()).open) return false;
  return mode === "on" || await input.openV2();
}
