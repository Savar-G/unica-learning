// The booth offer closes at the end of December 31, 2026 in Pacific time.
const SIGNUP_PROMO_END = Date.parse("2027-01-01T08:00:00Z");
export const ST_MATTHEWS_PROMO_CODE = "STMATTHEWS";
export const ASSESSMENT_WAITLIST_PROMO_CODES = [ST_MATTHEWS_PROMO_CODE] as const;
export type SignupPromoCode = typeof ST_MATTHEWS_PROMO_CODE;

// Written only by the signup server, after the browser's acquisition tags have been cleaned.
export const SIGNUP_PROMO_SOURCE_KEY = "signup_promo_code";

export function activeSignupPromoCode(raw: unknown, at = Date.now()): SignupPromoCode | null {
  return at < SIGNUP_PROMO_END && typeof raw === "string" && raw.trim().toUpperCase() === ST_MATTHEWS_PROMO_CODE
    ? ST_MATTHEWS_PROMO_CODE
    : null;
}

/** An accepted signup keeps its discount after the signup deadline. */
export function savedSignupPromoCode(source: Record<string, string> | null | undefined): SignupPromoCode | null {
  return source?.[SIGNUP_PROMO_SOURCE_KEY] === ST_MATTHEWS_PROMO_CODE ? ST_MATTHEWS_PROMO_CODE : null;
}
