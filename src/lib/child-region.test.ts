import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cleanAddedChild } from "@/lib/account";
import { CA_SUBDIVISIONS, legacyProvinceForRegion, US_SUBDIVISIONS, type Region } from "@/lib/assessment-v2-attempt/regions";
import { purchaseCurrency } from "@/lib/assessment-v2-report/purchase";
import { childRegion, familyRegion, type ChildRegionFacts } from "./child-region";

const legacy = (province: string): ChildRegionFacts => ({ country: null, subdivision: null, province });
const stored = (country: string, subdivision: string, province = "other"): ChildRegionFacts => ({ country, subdivision, province });

const regions: Region[] = [
  ...Object.keys(CA_SUBDIVISIONS).map((subdivision) => ({ country: "CA" as const, subdivision })),
  ...Object.keys(US_SUBDIVISIONS).map((subdivision) => ({ country: "US" as const, subdivision })),
];
const aRegion = fc.constantFrom(...regions);

describe("a child's region", () => {
  it("is the stored country and subdivision, else a named v1 province in Canada, else none", () => {
    expect(childRegion(stored("US", "NY"))).toEqual({ country: "US", subdivision: "NY" });
    expect(childRegion(stored("CA", "QC", "other"))).toEqual({ country: "CA", subdivision: "QC" });
    expect(childRegion(legacy("ON"))).toEqual({ country: "CA", subdivision: "ON" });
    expect(childRegion(legacy("other"))).toBeNull();
    // A US child's v1 province never makes it Canadian.
    expect(childRegion({ country: "US", subdivision: null, province: "BC" })).toBeNull();
  });
});

describe("the family's region for Add child", () => {
  it("is the newest sibling's stored country and subdivision, ahead of a newer legacy sibling", () => {
    expect(familyRegion([stored("US", "WA"), stored("CA", "NS"), legacy("BC")])).toEqual({ country: "CA", subdivision: "NS" });
  });

  it("falls back to the newest named v1 province, and is none for a family with only 'other' children", () => {
    expect(familyRegion([legacy("AB"), legacy("other")])).toEqual({ country: "CA", subdivision: "AB" });
    expect(familyRegion([legacy("other")])).toBeNull();
    expect(familyRegion([])).toBeNull();
  });
});

describe("Add child's body", () => {
  const body = { firstName: "Mia", grade: 4 };

  it("stores any listed region with the v1 province of that region, and gives it the purchase currency of its country", () => {
    fc.assert(fc.property(aRegion, fc.constantFrom("BC", "other", undefined), (region, province) => {
      const child = cleanAddedChild({ ...body, province, region });
      expect(child).toMatchObject({ region, province: legacyProvinceForRegion(region) });
      expect(purchaseCurrency({ country: child!.region!.country, province: child!.province })).toBe(region.country === "CA" ? "CAD" : "USD");
      // What Add child stores reads back as the same region.
      expect(childRegion({ country: region.country, subdivision: region.subdivision, province: child!.province })).toEqual(region);
    }));
  });

  it("keeps a legacy body with no region as v1 alone; an 'other' child then has no region and no currency", () => {
    const child = cleanAddedChild({ ...body, province: "other" });
    expect(child).toMatchObject({ province: "other", region: null });
    expect(purchaseCurrency({ country: null, province: child!.province })).toBeNull();
    expect(cleanAddedChild({ ...body, province: "BC" })).toMatchObject({ province: "BC", region: null });
  });

  it("refuses a region that is not on the list, and a body with neither region nor province", () => {
    expect(cleanAddedChild({ ...body, province: "BC", region: { country: "CA", subdivision: "WA" } })).toBeNull();
    expect(cleanAddedChild({ ...body, region: null })).toBeNull();
    expect(cleanAddedChild(body)).toBeNull();
  });
});
