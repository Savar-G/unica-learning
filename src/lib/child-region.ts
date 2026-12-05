// A child's region on the parent's account (UNI-346): Canada or the United States, and the province, territory or state,
// from the regions list of the v2 claim (src/lib/assessment-v2-attempt/regions.ts). Add child stores it on
// children.country and children.subdivision, and keeps children.province for v1. Pure: no database, no clock.
import { cleanRegion, LEGACY_PROVINCES, type Region } from "@/lib/assessment-v2-attempt/regions";

/** What /api/account/children/<id>/region answers. */
export type ChildRegionError = "bad_json" | "too_large" | "forbidden" | "signed_out" | "invalid" | "not_found" | "unavailable" | "store_failed";
/** `region`: what the child's row holds after the save. */
export type ChildRegionResult = { ok: true; region: Region } | { ok: false; error: ChildRegionError };

/** The region columns of a children row. */
export interface ChildRegionFacts { country: string | null; subdivision: string | null; province: string | null }

/**
 * The child's region: its stored country and subdivision; else, for a child with no country, one of the five named
 * Canadian provinces it has in children.province; else null ("other", or nothing the regions list knows).
 */
export function childRegion(child: ChildRegionFacts): Region | null {
  const stored = cleanRegion({ country: child.country, subdivision: child.subdivision });
  if (stored) return stored;
  const province = LEGACY_PROVINCES.find((p) => p === child.province);
  return child.country === null && province ? { country: "CA", subdivision: province } : null;
}

/**
 * The region Add child starts with, from the family's children (oldest first): the newest child with a stored country
 * and subdivision; else the newest child with one of the five named provinces; else null, and the parent chooses.
 */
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
