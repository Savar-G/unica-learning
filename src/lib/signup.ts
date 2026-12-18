import { SOURCE_KEYS } from "@/lib/visit-source";

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

const SOURCE_FIELDS = new Set<string>([...SOURCE_KEYS, "referrer", "visit_id"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const cleanSource = (source: Record<string, string> | undefined) =>
  Object.fromEntries(
    Object.entries(source && typeof source === "object" ? source : {}).flatMap(([k, v]) => {
      if (!SOURCE_FIELDS.has(k)) return [];
      const value = clip(v, 300);
      if (!value || (k === "visit_id" && !UUID.test(value))) return [];
      return [[k, k === "visit_id" ? value.toLowerCase() : value]];
    }),
  );

export type SignupStatus = "reserved" | "waitlist";

export const CURRICULA = {
  BC: "British Columbia",
  AB: "Alberta",
  SK: "Saskatchewan",
  MB: "Manitoba",
  ON: "Ontario",
  other: "Another province, or not sure",
} as const;

export type CurriculumId = keyof typeof CURRICULA;

export const curriculumOf = (value: string | null): CurriculumId => (value !== null && Object.hasOwn(CURRICULA, value) ? (value as CurriculumId) : "other");

export const OPEN_CURRICULA: readonly CurriculumId[] = ["BC"];
export const statusFor = (c: CurriculumId): SignupStatus => (OPEN_CURRICULA.includes(c) ? "reserved" : "waitlist");
