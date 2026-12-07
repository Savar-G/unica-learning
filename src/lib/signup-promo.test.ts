import { expect, it } from "vitest";
import { activeSignupPromoCode, savedSignupPromoCode } from "./signup-promo";

it("accepts only the normalized booth code through January 31 Pacific time", () => {
  const lastMoment = Date.parse("2027-02-01T07:59:59.999Z");
  expect(activeSignupPromoCode(" stMatthews ", lastMoment)).toBe("STMATTHEWS");
  expect(activeSignupPromoCode("STMATTHEWS", lastMoment + 1)).toBeNull();
  expect(activeSignupPromoCode("STMATTHEWS2", lastMoment)).toBeNull();
  expect(activeSignupPromoCode(null, lastMoment)).toBeNull();
});

it("reads the saved code from the server's field, regardless of the current date", () => {
  expect(savedSignupPromoCode({ signup_promo_code: "STMATTHEWS", utm_source: "flyer" })).toBe("STMATTHEWS");
  expect(savedSignupPromoCode({ utm_campaign: "STMATTHEWS" })).toBeNull();
  expect(savedSignupPromoCode({ signup_promo_code: "invalid" })).toBeNull();
});
