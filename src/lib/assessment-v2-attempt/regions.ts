import type { CurriculumId } from "@/lib/signup";
import { REGION_COUNTRIES, type RegionCountry } from "./types";

export const COUNTRY_LABELS: Readonly<Record<RegionCountry, string>> = { CA: "Canada", US: "United States" };

export const CA_SUBDIVISIONS = {
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador",
  NS: "Nova Scotia", NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island",
  QC: "Quebec", SK: "Saskatchewan", YT: "Yukon",
} as const;

export const US_SUBDIVISIONS = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
} as const;

export const REGION_SUBDIVISIONS: Readonly<Record<RegionCountry, Readonly<Record<string, string>>>> = { CA: CA_SUBDIVISIONS, US: US_SUBDIVISIONS };

export interface Region { country: RegionCountry; subdivision: string }

const code = (value: unknown): string | null => (typeof value === "string" ? value.trim().toUpperCase() : null);
const isCountry = (value: string | null): value is RegionCountry => REGION_COUNTRIES.some((c) => c === value);

export function cleanRegion(raw: unknown): Region | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const country = code(body.country);
  const subdivision = code(body.subdivision);
  if (!isCountry(country) || !subdivision || !Object.hasOwn(REGION_SUBDIVISIONS[country], subdivision)) return null;
  return { country, subdivision };
}

export function regionSubdivisionLabel(country: unknown, subdivision: unknown): string | null {
  const region = cleanRegion({ country, subdivision });
  return region ? REGION_SUBDIVISIONS[region.country][region.subdivision] : null;
}

export const regionLabel = (region: Region): string => `${REGION_SUBDIVISIONS[region.country][region.subdivision]}, ${COUNTRY_LABELS[region.country]}`;

export const LEGACY_PROVINCES: readonly CurriculumId[] = ["BC", "AB", "SK", "MB", "ON"];

export function legacyProvinceForRegion(region: Region): CurriculumId {
  if (region.country !== "CA") return "other";
  return LEGACY_PROVINCES.find((p) => p === region.subdivision) ?? "other";
}

export interface RegionColumns { country: RegionCountry; subdivision: string; province: CurriculumId }

export const regionColumns = (region: Region): RegionColumns =>
  ({ country: region.country, subdivision: region.subdivision, province: legacyProvinceForRegion(region) });
