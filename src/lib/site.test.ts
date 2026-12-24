import { describe, expect, it } from "vitest";
import { TRIAL_DAYS, cad, priceWithOffer } from "@/lib/site";

describe("the price and the billing trial", () => {
  it("keeps the 30-day trial that billing uses", () => {
    expect(TRIAL_DAYS).toBe(30);
  });
  it("writes whole dollars without cents and other amounts with two decimals", () => {
    expect(cad(50)).toBe("50");
    expect(cad(79.99)).toBe("79.99");
    expect(cad(69.3)).toBe("69.30");
  });
  it("states the price for alerts and Stripe, with no free month (2026-12-12)", () => {
    expect(priceWithOffer(79.99)).toBe("CAD 79.99/month, cancel anytime");
  });
});
