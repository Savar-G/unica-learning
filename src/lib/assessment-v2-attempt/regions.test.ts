import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CURRICULA } from "@/lib/signup";
import { CA_SUBDIVISIONS, cleanRegion, legacyProvinceForRegion, regionLabel, REGION_SUBDIVISIONS, US_SUBDIVISIONS } from "./regions";

const regions = fc.oneof(
  fc.constantFrom(...Object.keys(CA_SUBDIVISIONS)).map((subdivision) => ({ country: "CA" as const, subdivision })),
  fc.constantFrom(...Object.keys(US_SUBDIVISIONS)).map((subdivision) => ({ country: "US" as const, subdivision })),
);

describe("regions", () => {
  it("lists the 13 provinces and territories and the 50 states and DC, each with a label", () => {
    expect(Object.keys(CA_SUBDIVISIONS).sort()).toEqual(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);
    expect(Object.keys(US_SUBDIVISIONS)).toHaveLength(51);
    expect(Object.keys(US_SUBDIVISIONS)).toContain("DC");
    for (const list of Object.values(REGION_SUBDIVISIONS)) for (const label of Object.values(list)) expect(label.length).toBeGreaterThan(3);
    expect(regionLabel({ country: "CA", subdivision: "BC" })).toBe("British Columbia, Canada");
  });

  it("accepts every listed region in any case and refuses an unknown or mismatched one", () => {
    fc.assert(fc.property(regions, fc.boolean(), (region, lower) => {
      const raw = lower ? { country: region.country.toLowerCase(), subdivision: ` ${region.subdivision.toLowerCase()} ` } : region;
      expect(cleanRegion(raw)).toEqual(region);
    }));
    for (const raw of [
      { country: "CA", subdivision: "TX" }, { country: "US", subdivision: "BC" }, { country: "CA", subdivision: "CA" },
      { country: "MX", subdivision: "BC" }, { country: "CA" }, { subdivision: "BC" }, { country: "CA", subdivision: "toString" },
      null, "CA-BC", ["CA", "BC"], { country: 1, subdivision: 2 },
    ]) expect(cleanRegion(raw)).toBeNull();
    expect(cleanRegion({ country: "US", subdivision: "CA" })).toEqual({ country: "US", subdivision: "CA" });
  });

  it("keeps children.province valid: the five v1 curricula by code, every other region as other", () => {
    fc.assert(fc.property(regions, (region) => {
      const province = legacyProvinceForRegion(region);
      expect(Object.keys(CURRICULA)).toContain(province);
      const v1 = region.country === "CA" && ["BC", "AB", "SK", "MB", "ON"].includes(region.subdivision);
      expect(province).toBe(v1 ? region.subdivision : "other");
    }));
  });
});
