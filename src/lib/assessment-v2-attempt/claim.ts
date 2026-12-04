// Claim of a finished Assessment v2 attempt by a parent with a verified email (UNI-318). Before the claim an attempt
// holds no name and no email (D-348); the child's first name, region (Canada or the United States, and the province or
// state) and the three goal answers arrive only here. Every check runs before any write. The link to the parent is
// guarded on `parent_id is null`: a second parent with the token is refused and learns nothing of the first, and the
// same parent claiming again gets the same answer. The result never holds the team-only flags.
import { MAX_CHILDREN } from "@/lib/account";
import { cleanGoals, type ChildGoals } from "@/lib/child-goals";
import type { ClaimChildProfile, ClaimV2Store } from "./claim-store";
import { isAttemptId as isUuid } from "./http";
import { cleanRegion, legacyProvinceForRegion, type Region } from "./regions";
import { verifyAttemptToken } from "./token";
import { V2_MAX_GRADE, V2_MIN_GRADE } from "./types";

export const CLAIM_FIRST_NAME_MAX = 40;

const STATUS = {
  bad_request: 400, signed_out: 401, unconfirmed: 403, not_found: 404, child_not_found: 404,
  not_completed: 409, already_claimed: 409, too_many_children: 409, expired: 410,
} as const;
export type ClaimV2ErrorCode = keyof typeof STATUS;
export interface ClaimV2Error { ok: false; code: ClaimV2ErrorCode; status: number; message: string }
export interface ClaimedV2 { ok: true; attemptId: string; childId: string; alreadyClaimed: boolean; reportOnly: boolean; reportPath: string }

const refuse = (code: ClaimV2ErrorCode, message: string): ClaimV2Error => ({ ok: false, code, status: STATUS[code], message });
export const reportPathOf = (attemptId: string) => `/account/report/${attemptId}`;

/** Who the child is: one of the parent's children, or a new child by first name. */
export type ClaimChild = { existingChildId: string } | { firstName: string };
export interface ClaimBody { child: ClaimChild; region: Region; goals: ChildGoals }

const BODY_KEYS = new Set(["existingChildId", "firstName", "region", "goals"]);

/** The claim body, checked: exactly one of `existingChildId` or `firstName`, a known region, and all three goal answers. */
export function parseClaimBody(body: Record<string, unknown>): ClaimBody | ClaimV2Error {
  const extra = Object.keys(body).filter((key) => !BODY_KEYS.has(key));
  if (extra.length > 0) return refuse("bad_request", `Unknown field: ${extra.join(", ")}.`);
  const { existingChildId, firstName } = body;
  if ((existingChildId === undefined) === (firstName === undefined)) return refuse("bad_request", "Choose one of your children or give a first name.");
  let child: ClaimChild;
  if (existingChildId !== undefined) {
    if (typeof existingChildId !== "string" || !isUuid(existingChildId)) return refuse("child_not_found", "No child was found.");
    child = { existingChildId: existingChildId.toLowerCase() };
  } else {
    const name = typeof firstName === "string" ? firstName.trim() : "";
    if (name.length < 1 || name.length > CLAIM_FIRST_NAME_MAX) return refuse("bad_request", `The first name must be 1 to ${CLAIM_FIRST_NAME_MAX} characters.`);
    child = { firstName: name };
  }
  const region = cleanRegion(body.region);
  if (!region) return refuse("bad_request", "Choose Canada or the United States, and the province or state.");
  const goals = cleanGoals(body.goals);
  if (!goals) return refuse("bad_request", "Answer all three questions about your child.");
  return { child, region, goals };
}

export interface ClaimV2Input {
  attemptId: string;
  token: string | null;
  /** The signed-in parent, or null. */
  parentId: string | null;
  emailVerified: boolean;
  body: Record<string, unknown>;
  store: ClaimV2Store;
  now: () => number;
}

const isError = (value: object): value is ClaimV2Error => (value as { ok?: unknown }).ok === false;

export async function claimAttemptV2(input: ClaimV2Input): Promise<ClaimedV2 | ClaimV2Error> {
  const { attemptId, token, parentId, store } = input;
  if (!parentId) return refuse("signed_out", "Sign in to save this test.");
  if (!input.emailVerified) return refuse("unconfirmed", "Confirm your email first, then save this test.");
  const attempt = isUuid(attemptId) && token ? await store.readAttempt(attemptId) : null;
  if (!attempt || !verifyAttemptToken(token ?? "", attempt.accessTokenHash)) return refuse("not_found", "No test was found.");
  if (attempt.status === "in_progress" && input.now() > Date.parse(attempt.resumeUntil)) {
    await store.expireAttempt(attempt.id);
    return refuse("expired", "This test has expired. Start a new one.");
  }
  if (attempt.status === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (attempt.status !== "completed") return refuse("not_completed", "Finish the test before you save it.");
  if (attempt.grade < V2_MIN_GRADE || attempt.grade > V2_MAX_GRADE) return refuse("bad_request", `The test is for grades ${V2_MIN_GRADE} to ${V2_MAX_GRADE}.`);
  const body = parseClaimBody(input.body);
  if (isError(body)) return body;

  const claimed = (childId: string, alreadyClaimed: boolean, reportOnly: boolean): ClaimedV2 =>
    ({ ok: true, attemptId: attempt.id, childId, alreadyClaimed, reportOnly, reportPath: reportPathOf(attempt.id) });
  /** The answer when a parent already holds the attempt: the same answer for its owner, a refusal for anyone else. */
  const held = (row: { parentId: string | null; childId: string | null; reportOnly: boolean }) =>
    row.parentId === parentId && row.childId ? claimed(row.childId, true, row.reportOnly) : refuse("already_claimed", "This test is already saved to another account.");
  if (attempt.parentId !== null) return held(attempt);

  const profile: ClaimChildProfile = { province: legacyProvinceForRegion(body.region), country: body.region.country, subdivision: body.region.subdivision, goals: body.goals };
  let childId: string;
  let reportOnly = false;
  const created = "firstName" in body.child;
  if ("existingChildId" in body.child) {
    childId = body.child.existingChildId;
    if (!await store.ownsChild(parentId, childId)) return refuse("child_not_found", "No child was found.");
    reportOnly = await store.hasV2Book(parentId, childId);
    await store.updateChild(parentId, childId, profile);
  } else {
    if (await store.countChildren(parentId) >= MAX_CHILDREN) return refuse("too_many_children", `An account can have up to ${MAX_CHILDREN} children.`);
    childId = await store.insertChild(parentId, { firstName: body.child.firstName, grade: attempt.grade, ...profile });
  }

  if (await store.linkAttempt(attempt.id, { parentId, childId, claimedAt: new Date(input.now()).toISOString(), reportOnly })) return claimed(childId, false, reportOnly);
  // Another claim won the race: remove the child made only for this one, then answer as for a held attempt.
  if (created) await store.deleteChild(parentId, childId);
  const again = await store.readAttempt(attempt.id);
  return again ? held(again) : refuse("not_found", "No test was found.");
}
