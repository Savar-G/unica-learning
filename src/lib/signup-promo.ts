const SIGNUP_PROMO_END = Date.parse("2027-01-01T08:00:00Z");
export const ST_MATTHEWS_PROMO_CODE = "STMATTHEWS";
export const ASSESSMENT_WAITLIST_PROMO_CODES = [ST_MATTHEWS_PROMO_CODE] as const;
export type SignupPromoCode = typeof ST_MATTHEWS_PROMO_CODE;

export const SIGNUP_PROMO_SOURCE_KEY = "signup_promo_code";

export function activeSignupPromoCode(raw: unknown, at = Date.now()): SignupPromoCode | null {
  return at < SIGNUP_PROMO_END && typeof raw === "string" && raw.trim().toUpperCase() === ST_MATTHEWS_PROMO_CODE
    ? ST_MATTHEWS_PROMO_CODE
    : null;
}

export type PromoCodeProblem = "unknown" | "expired";

export function promoCodeProblem(raw: string, at = Date.now()): PromoCodeProblem | null {
  const code = raw.trim().toUpperCase();
  if (code === "" || activeSignupPromoCode(code, at)) return null;
  return code === ST_MATTHEWS_PROMO_CODE ? "expired" : "unknown";
}

export function savedSignupPromoCode(source: Record<string, string> | null | undefined): SignupPromoCode | null {
  return source?.[SIGNUP_PROMO_SOURCE_KEY] === ST_MATTHEWS_PROMO_CODE ? ST_MATTHEWS_PROMO_CODE : null;
}
