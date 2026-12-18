import { parseInterests, type Interest } from "@/lib/learning-style";
import { PUBLIC_GRADES } from "@/lib/assessment/grades";
import { CURRICULA, clip, cleanSource, type CurriculumId } from "@/lib/signup";
import { cleanRegion, regionColumns, type Region } from "@/lib/assessment-v2-attempt/regions";


export const PASSWORD_MIN = 8;
export const MAX_CHILDREN = 8;
export { PUBLIC_GRADES };

export function gradeTestNote(grade: number): string | null {
  if (grade === 0) return "The test reads each question aloud.";
  return null;
}

export interface ChildInput {
  interests?: Interest[];
  firstName: string;
  grade: number;
  province: CurriculumId;
}

export interface FinishPayload {
  name: string;
  phone: string;
  child: ChildInput;
  source: Record<string, string>;
  promoCode?: string;
  password?: string;
}

export type AccountError =
  | "bad_json" | "invalid" | "weak_password" | "too_many" | "signed_out" | "busy" | "store_failed" | "send_failed"
  | "password_change_blocked"
  | "unconfirmed"
  | "unavailable"
  | "unproved"
  | "already_added";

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

export const cleanFirstName = (raw: unknown): string | null => clip(raw, 60) || null;

export type ChildNameError = "bad_json" | "too_large" | "forbidden" | "signed_out" | "invalid" | "not_found" | "book_in_progress" | "too_many_names" | "unavailable" | "store_failed";
export type ChildNameResult = { ok: true } | { ok: false; error: ChildNameError };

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

export type AddedChild = ChildInput & { region: Region | null };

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

export function cleanDetails(raw: Partial<FinishPayload>) {
  const details = { name: clip(raw.name, 120), source: cleanSource(raw.source) };
  return details.name.length >= 2 ? details : null;
}

// External (Supabase Auth / bcrypt): password hashing truncates at bcrypt's 72-byte limit.
export const PASSWORD_MAX = 72;

export const validPassword = (raw: unknown): raw is string =>
  typeof raw === "string" && raw.length >= PASSWORD_MIN && raw.length <= PASSWORD_MAX;

// External (Supabase Auth): returns the same error for an unknown email and a wrong password to prevent enumeration.
export type SignInFailure = "no_match" | "too_many" | "unavailable";

export function signInFailure(error: { status?: number; code?: string }): SignInFailure {
  if (error.status === 429 || error.code === "over_request_rate_limit") return "too_many";
  if (error.code === "invalid_credentials" || error.status === 400) return "no_match";
  return "unavailable";
}
