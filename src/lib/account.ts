// Parent accounts for the online assessment (#62, D-082). Shared by the account forms (client) and /api/account (server).
import { parseInterests, type Interest } from "@/lib/learning-style";
import { PUBLIC_GRADES } from "@/lib/assessment/grades";
import { CURRICULA, clip, cleanSource, type CurriculumId } from "@/lib/signup";
import { cleanRegion, regionColumns, type Region } from "@/lib/assessment-v2-attempt/regions";

export const SIGNUP_PAUSE_PATH = "/signup/thanks";

export const PASSWORD_MIN = 8;
/** Stops a script from adding children without end. No family needs more. */
export const MAX_CHILDREN = 8;
export { PUBLIC_GRADES };

/**
 * The test reads questions aloud for existing Kindergarten children.
 */
export function gradeTestNote(grade: number): string | null {
  if (grade === 0) return "The test reads each question aloud.";
  return null;
}

export interface ChildInput {
  interests?: Interest[];
  firstName: string;
  /** School grade for a newly added child, from Grade 3 to Grade 12. */
  grade: number;
  /** The curriculum the child is measured against; "other" scores against BC (D-083). */
  province: CurriculumId;
}

/**
 * What /api/account/finish takes. The parent proved their email first: with the email code (password signup, #82) or
 * with Google. The id and the email come from that session, never from this body.
 */
export interface FinishPayload {
  name: string;
  phone: string;
  child: ChildInput;
  /** Referrer and UTM tags, so we know which channel brought each parent. */
  source: Record<string, string>;
  /**
   * The parent's own password: from the signup form, or from /account/finish for a parent without Google. The route first
   * replaces any earlier password with one that nobody knows, then sets this one (#82). Google parents send none.
   */
  password?: string;
}

export type AccountError =
  | "bad_json" | "invalid" | "weak_password" | "too_many" | "signed_out" | "busy" | "store_failed" | "send_failed"
  /** Auth requires an old password that signup cannot supply. */
  | "password_change_blocked"
  /** The session's email is not confirmed: no family rows for an address nobody proved (#82). */
  | "unconfirmed"
  /** The family is being deleted (#78), so the same sign-in cannot make it again. */
  | "unavailable"
  /** A password sign-in alone cannot make a family: the email must be proved first (email code, emailed link or Google, #82). */
  | "unproved"
  /**
   * Add child from a page opened before UNI-346: its creation id already made a child with other fields. That page shows
   * its default error text for a code it does not know, and keeps the form open.
   */
  | "already_added";

/**
 * What /api/account/* answers. `linkSent`: finishing on a phone emailed the sign-in link (#63). `existing`: the parent
 * already had an account, so nothing changed: no new child, and the password stays the same (#82). On Add child, the
 * creation id was already this parent's child, so nothing changed (UNI-346).
 */
export interface AccountResult {
  ok: boolean;
  error?: AccountError;
  linkSent?: boolean;
  paused?: boolean;
  existing?: boolean;
}

export const fail = (error: AccountError, status: number) => Response.json({ ok: false, error } satisfies AccountResult, { status });

export interface Child {
  id: string;
  first_name: string;
  grade: number;
  province: CurriculumId;
}

/** A child's first name from untrusted input, or null. One rule for signup, adding a child and changing a name (#555). */
export const cleanFirstName = (raw: unknown): string | null => clip(raw, 60) || null;

/** What /api/account/children/<id> answers when a parent changes a child's first name (#555). */
export type ChildNameError = "bad_json" | "too_large" | "forbidden" | "signed_out" | "invalid" | "not_found" | "book_in_progress" | "too_many_names" | "unavailable" | "store_failed";
export type ChildNameResult = { ok: true } | { ok: false; error: ChildNameError };

/** A valid child from untrusted input, or null. */
export function cleanChild(raw: unknown): ChildInput | null {
  const c = (raw ?? {}) as Partial<Record<keyof ChildInput, unknown>>;
  const firstName = cleanFirstName(c.firstName);
  const requestedGrade = typeof c.grade === "number" ? c.grade : typeof c.grade === "string" && c.grade.trim() !== "" ? Number(c.grade) : NaN;
  const grade = PUBLIC_GRADES.find((g) => g === requestedGrade);
  const province = typeof c.province === "string" && Object.hasOwn(CURRICULA, c.province) ? (c.province as CurriculumId) : null;
  if (!firstName || grade === undefined || !province) return null;
  const interests = parseInterests(c.interests);
  if (!interests) return null;
  return { firstName, grade, province, ...(interests.length > 0 && { interests }) };
}

/** What Add child stores: the v1 child and, from a body with a region, its country and subdivision (UNI-346). */
export type AddedChild = ChildInput & { region: Region | null };

/**
 * Add child's body, or null. A body with `region` (country and subdivision from the regions list) gets the v1 province
 * of that region (regionColumns), whatever `province` it sends; a region that is not on the list is invalid. A
 * body with no region (a page opened before UNI-346) keeps its v1 province and stores no country.
 */
export function cleanAddedChild(raw: unknown): AddedChild | null {
  const body = (raw ?? {}) as { region?: unknown };
  if (body.region === undefined) {
    const child = cleanChild(raw);
    return child && { ...child, region: null };
  }
  const region = cleanRegion(body.region);
  const child = region && cleanChild({ ...body, province: regionColumns(region).province });
  return child && { ...child, region };
}

/** Name and source, cleaned, or null when the name is not valid. Google gives the email, so this is all a Google parent sends. */
export function cleanDetails(raw: Partial<FinishPayload>) {
  const details = { name: clip(raw.name, 120), source: cleanSource(raw.source) };
  return details.name.length >= 2 ? details : null;
}

/** Supabase Auth hashes at most 72 bytes of a password. */
export const PASSWORD_MAX = 72;

/** True for a password the signup form accepts: at least PASSWORD_MIN and at most PASSWORD_MAX characters. */
export const validPassword = (raw: unknown): raw is string =>
  typeof raw === "string" && raw.length >= PASSWORD_MIN && raw.length <= PASSWORD_MAX;

/**
 * Why a password sign-in failed, in the words the sign-in form can explain. Supabase gives the same answer for an
 * unknown email and a wrong password, so "no_match" covers both.
 */
export type SignInFailure = "no_match" | "too_many" | "unavailable";

export function signInFailure(error: { status?: number; code?: string }): SignInFailure {
  if (error.status === 429 || error.code === "over_request_rate_limit") return "too_many";
  if (error.code === "invalid_credentials" || error.status === 400) return "no_match";
  return "unavailable";
}
