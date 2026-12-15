// Claim of a finished Assessment v2 attempt by a parent with a verified email (UNI-318). Before the claim an attempt
// holds no name and no email (D-348); the child's first name, region (Canada or the United States, and the province or
// state) and the three goal answers arrive only here. Every check runs before any write, and the write is one atomic
// claim (assessment_v2_claim_attempt): a second parent with the token is refused and learns nothing of the first, the
// same parent claiming again gets the same answer, and a losing claim changes no child. The result never holds the flags.
import { ACCOUNT_FULL, FAMILY_ACCOUNT_ONLY } from "./claim-copy";
import { MAX_CHILDREN } from "@/lib/account";
import { cleanGoals, type ChildGoals } from "@/lib/child-goals";
import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import type { ClaimChildProfile, ClaimV2Result, ClaimV2Store } from "./claim-store";
import { hasNul, isAttemptId as isUuid } from "./http";
import { cleanRegion, regionColumns, type Region } from "./regions";
import { reportPathOf } from "./test-client";
import { settleClaimedStart, type AttemptStartDeps } from "./start";
import { verifyAttemptToken } from "./token";
import { V2_MAX_GRADE, V2_MIN_GRADE, type AssessmentV2Store, type ClaimChildChoice } from "./types";

export const CLAIM_FIRST_NAME_MAX = 40;

const STATUS = {
  bad_request: 400, family_only: 403, signed_out: 401, unconfirmed: 403, not_found: 404, child_not_found: 404,
  not_completed: 409, already_claimed: 409, too_many_children: 409, expired: 410,
  choose_child: 409, parent_name_required: 409, session_changed: 409, unavailable: 409, busy: 503,
  child_unavailable: 409, saved_for_other_child: 409, saved_child_unavailable: 409,
} as const;
export type ClaimV2ErrorCode = keyof typeof STATUS;
export interface ClaimV2Error { ok: false; code: ClaimV2ErrorCode; status: number; message: string; children?: ClaimChildChoice[]; savedChildName?: string }
export interface ClaimedV2 { ok: true; attemptId: string; childId: string; alreadyClaimed: boolean; reportOnly: boolean; reportPath: string }

const refuse = (code: ClaimV2ErrorCode, message: string): ClaimV2Error => ({ ok: false, code, status: STATUS[code], message });
const childNotFound = () => refuse("child_not_found", "We could not find that child in your account. Choose another child or add a new one.");

/** Who the child is: one of the parent's children, or a new child by first name. */
export type ClaimChild = { existingChildId: string } | { firstName: string };
export interface ClaimBody { child: ClaimChild; region: Region; goals: ChildGoals }

const BODY_KEYS = new Set(["existingChildId", "firstName", "region", "goals"]);
/** The keys allowed inside the nested objects, as strict as the preview route: anything else is refused, never dropped. */
const NESTED_KEYS = { region: new Set(["country", "subdivision"]), goals: new Set(["goal", "feeling", "help"]) } as const;

const nestedExtra = (body: Record<string, unknown>) => (Object.keys(NESTED_KEYS) as (keyof typeof NESTED_KEYS)[]).flatMap((name) => {
  const nested = body[name];
  if (!nested || typeof nested !== "object" || Array.isArray(nested)) return [];
  return Object.keys(nested).filter((key) => !NESTED_KEYS[name].has(key)).map((key) => `${name}.${key}`);
});

/** The claim body, checked: exactly one of `existingChildId` or `firstName`, a known region, and a main goal. */
export function parseClaimBody(body: Record<string, unknown>): ClaimBody | ClaimV2Error {
  const extra = [...Object.keys(body).filter((key) => !BODY_KEYS.has(key)), ...nestedExtra(body)];
  if (extra.length > 0) return refuse("bad_request", `Unknown field: ${extra.join(", ")}.`);
  const { existingChildId, firstName } = body;
  if ((existingChildId === undefined) === (firstName === undefined)) return refuse("bad_request", "Choose one of your children or give a first name.");
  let child: ClaimChild;
  if (existingChildId !== undefined) {
    if (typeof existingChildId !== "string" || !isUuid(existingChildId)) return childNotFound();
    child = { existingChildId: existingChildId.toLowerCase() };
  } else {
    const name = typeof firstName === "string" ? firstName.trim() : "";
    if (hasNul(name)) return refuse("bad_request", "The first name has a character we cannot save.");
    if (name.length < 1 || name.length > CLAIM_FIRST_NAME_MAX) return refuse("bad_request", `The first name must be 1 to ${CLAIM_FIRST_NAME_MAX} characters.`);
    child = { firstName: name };
  }
  const region = cleanRegion(body.region);
  if (!region) return refuse("bad_request", "Choose Canada or the United States, and the province or state.");
  const goals = cleanGoals(body.goals);
  if (!goals) return refuse("bad_request", "Choose your main math goal for your child.");
  return { child, region, goals };
}

/** Where Workbook 1 starts is decided when a finished test is claimed (UNI-364), from the whole stored attempt. */
export type ClaimStartDeps = AttemptStartDeps & { attempts: Pick<AssessmentV2Store, "readAttempt"> };

export interface ClaimV2Input {
  attemptId: string;
  token: string | null;
  /** The signed-in parent, or null. */
  parentId: string | null;
  emailVerified: boolean;
  restricted?: boolean;
  email?: string;
  parentName?: string;
  createNewChild?: boolean;
  body: Record<string, unknown>;
  store: ClaimV2Store;
  now: () => number;
  start?: ClaimStartDeps;
}

const isError = (value: object): value is ClaimV2Error => (value as { ok?: unknown }).ok === false;

/** The answer to each refusal of the atomic claim. */
const CLAIM_REFUSED: Record<Exclude<ClaimV2Result, { childId: string }>["status"], () => ClaimV2Error> = {
  family_only: () => refuse("family_only", FAMILY_ACCOUNT_ONLY),
  parent_name_required: () => refuse("parent_name_required", "Enter your name to finish saving the report."),
  session_changed: () => refuse("session_changed", "Sign in again to save this report."),
  unavailable: () => refuse("unavailable", "This account cannot save the report right now."),
  busy: () => refuse("busy", "We cannot set up your account right now. Try again in a few minutes."),
  parent_not_found: () => refuse("signed_out", "Sign in to save this test."),
  not_found: () => refuse("not_found", "No test was found."),
  expired: () => refuse("expired", "This test has expired. Start a new one."),
  not_completed: () => refuse("not_completed", "Finish the test before you save it."),
  already_claimed: () => refuse("already_claimed", "This test is already saved to another account."),
  // The save screen always asks for a new child, so this answers only an older client or a direct call.
  choose_child: () => refuse("choose_child", "Which child is this report for?"),
  child_not_found: childNotFound,
  child_unavailable: () => refuse("child_unavailable", "This child is being removed from your account. Choose another child or add a new one."),
  saved_child_unavailable: () => refuse("saved_child_unavailable", "This report was saved for a child who is being removed from your account, so it cannot be opened."),
  too_many_children: () => refuse("too_many_children", ACCOUNT_FULL),
};

export async function claimAttemptV2(input: ClaimV2Input): Promise<ClaimedV2 | ClaimV2Error> {
  const { attemptId, token, parentId, store } = input;
  if (input.restricted) return CLAIM_REFUSED.family_only();
  if (!parentId) return refuse("signed_out", "Sign in to save this test.");
  if (!input.emailVerified) return refuse("unconfirmed", "Confirm your email first, then save this test.");
  let attempt = isUuid(attemptId) && token ? await store.readAttempt(attemptId) : null;
  if (!attempt || !verifyAttemptToken(token ?? "", attempt.accessTokenHash)) return CLAIM_REFUSED.not_found();
  const now = new Date(input.now()).toISOString();
  // Read-only answers first, so a closed test says why whatever the body holds. The expiry is conditional: when an answer
  // moved the window meanwhile, the row is read again instead.
  if (attempt.status === "in_progress" && Date.parse(now) > Date.parse(attempt.resumeUntil)) {
    if (await store.expireAttempt(attempt.id, now)) return CLAIM_REFUSED.expired();
    attempt = await store.readAttempt(attempt.id);
    if (!attempt) return CLAIM_REFUSED.not_found();
  }
  if (attempt.status === "expired") return CLAIM_REFUSED.expired();
  if (attempt.status !== "completed") return CLAIM_REFUSED.not_completed();
  // A pre-cutoff guest can save the test they started. A newer unclaimed attempt must not bypass account-first signup.
  if (!attempt.parentId && signupPauseAt(signupPauseCutoff(), attempt.startedAt) !== "open") return CLAIM_REFUSED.not_found();
  if (attempt.grade < V2_MIN_GRADE || attempt.grade > V2_MAX_GRADE) return refuse("bad_request", `The test is for grades ${V2_MIN_GRADE} to ${V2_MAX_GRADE}.`);
  const body = parseClaimBody(input.body);
  if (isError(body)) return body;

  // One atomic step: it checks the attempt again under its lock, so a held attempt changes no child.
  const profile: ClaimChildProfile = { ...regionColumns(body.region), goals: body.goals };
  const result = await store.claimAttempt({ attemptId: attempt.id, parentId, email: input.email, parentName: input.parentName, createNewChild: input.createNewChild, now, maxChildren: MAX_CHILDREN, child: body.child, profile });
  if (result.status === "claimed" || result.status === "already_claimed_by_self") {
    // A claim again (a retry) reads the decision the first claim made.
    const { start } = input;
    if (start) await settleClaimedStart(start, () => start.attempts.readAttempt(attempt.id));
    return { ok: true, attemptId: attempt.id, childId: result.childId, alreadyClaimed: result.status === "already_claimed_by_self", reportOnly: result.reportOnly, reportPath: reportPathOf(attempt.id) };
  }
  if (result.status === "saved_for_other_child") {
    // The other tab's save stands; this tab says so instead of opening that child's report as if its own choice won.
    const name = result.firstName.trim() || "another child";
    return { ...refuse("saved_for_other_child", `This report was already saved for ${name}.`), savedChildName: name };
  }
  const refusal = CLAIM_REFUSED[result.status]();
  return "children" in result && result.children ? { ...refusal, children: result.children } : refusal;
}
