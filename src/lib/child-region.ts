import { cleanRegion, LEGACY_PROVINCES, type Region } from "@/lib/assessment-v2-attempt/regions";

export type ChildRegionError = "bad_json" | "too_large" | "forbidden" | "signed_out" | "invalid" | "not_found" | "unavailable" | "store_failed";
export type ChildRegionResult = { ok: true; region: Region } | { ok: false; error: ChildRegionError };

export interface ChildRegionFacts { country: string | null; subdivision: string | null; province: string | null }

export function childRegion(child: ChildRegionFacts): Region | null {
  const stored = cleanRegion({ country: child.country, subdivision: child.subdivision });
  if (stored) return stored;
  const province = LEGACY_PROVINCES.find((p) => p === child.province);
  return child.country === null && province ? { country: "CA", subdivision: province } : null;
}

export function familyRegion(children: readonly ChildRegionFacts[]): Region | null {
  const newestFirst = [...children].reverse();
  for (const child of newestFirst) {
    const stored = cleanRegion({ country: child.country, subdivision: child.subdivision });
    if (stored) return stored;
  }
  for (const child of newestFirst) {
    const region = childRegion(child);
    if (region) return region;
  }
  return null;
}
