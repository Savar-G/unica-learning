import { expect, it, vi } from "vitest";
import { activeSignupPromoCode, savedSignupPromoCode } from "./signup-promo";

it("accepts only the normalized booth code through December 31, 2026 Pacific time", () => {
  const lastMoment = Date.parse("2027-01-01T07:59:59.999Z");
  expect(activeSignupPromoCode(" stMatthews ", lastMoment)).toBe("STMATTHEWS");
  expect(activeSignupPromoCode("STMATTHEWS", lastMoment + 1)).toBeNull();
  expect(activeSignupPromoCode("STMATTHEWS2", lastMoment)).toBeNull();
  expect(activeSignupPromoCode(null, lastMoment)).toBeNull();
});

it("keeps a saved code readable for January checkout after signup intake closes", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-31T20:00:00Z"));
  try {
    expect(activeSignupPromoCode("STMATTHEWS")).toBeNull();
    expect(savedSignupPromoCode({ signup_promo_code: "STMATTHEWS", utm_source: "flyer" })).toBe("STMATTHEWS");
    expect(savedSignupPromoCode({ utm_campaign: "STMATTHEWS" })).toBeNull();
    expect(savedSignupPromoCode({ signup_promo_code: "invalid" })).toBeNull();
  } finally {
    clock.mockRestore();
  }
});
