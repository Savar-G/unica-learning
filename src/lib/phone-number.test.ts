import full from "libphonenumber-js/metadata.max.json";
import { describe, expect, it } from "vitest";
import metadata from "@/lib/phone-metadata.json";
import { normalizePhone } from "@/lib/phone-number";

describe("phone numbers", () => {
  it.each([["(604) 555-0123", "+16045550123"], ["+1 212 555 0123", "+12125550123"]])("normalizes %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
  it.each(["604", "1234567890", "+44 20 7946 0958", "+1 876 555 0123", "604 555 0123 ext 4", "+1 604 555 0123 x4", "call 6045550123", ""]) ("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
  it("uses the installed library's rules for every +1 country (if not, run npm run generate:phone-metadata)", () => {
    const codes: string[] = full.country_calling_codes["1"];
    expect(metadata).toEqual({
      version: full.version,
      country_calling_codes: { 1: codes },
      countries: Object.fromEntries(Object.entries(full.countries).filter(([code]) => codes.includes(code))),
      nonGeographic: {},
    });
  });
});
