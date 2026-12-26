import type { Province, StartState } from "@/lib/assessment";
import { normalizeTimeZone } from "@/lib/supported-time-zones";
export { normalizeTimeZone } from "@/lib/supported-time-zones";

import { PACIFIC_ZONE, PROVINCE_ZONES, postalZone, regionZone, type FamilyZone } from "@/lib/canada-postal-zones";
export { PACIFIC_ZONE, regionZone, zoneFor, type FamilyZone } from "@/lib/canada-postal-zones";

export function validTimeZone(tz: unknown): tz is string {
  return normalizeTimeZone(tz) !== null;
}

export interface FamilyLocation {
  timeZone?: string | null;
  postal?: string | null;
  country?: string | null;
  subdivision?: string | null;
  province?: string | null;
}

export interface FamilyRegionFallback {
  province: string | null;
  country: string | null;
  subdivision: string | null;
}

type FallbackChild = { id: string; created_at?: string; province?: string | null; country?: string | null; subdivision?: string | null };
const oldestChild = <T extends FallbackChild>(children: readonly T[]): T | undefined =>
  [...children].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id))[0];

export function familyProvince(children: readonly FallbackChild[]): string | null {
  return oldestChild(children)?.province ?? null;
}

export const childRegionFallback = (child: Omit<FallbackChild, "id"> | undefined): FamilyRegionFallback =>
  ({ province: child?.province ?? null, country: child?.country ?? null, subdivision: child?.subdivision ?? null });

export const oldestChildRegion = (children: readonly FallbackChild[]): FamilyRegionFallback => childRegionFallback(oldestChild(children));

export function familyZone({ timeZone, postal, country, subdivision, province }: FamilyLocation): FamilyZone {
  const canonical = normalizeTimeZone(timeZone);
  if (canonical) return canonical;
  return postalZone(postal)
    ?? regionZone(country, subdivision)
    ?? (province && Object.hasOwn(PROVINCE_ZONES, province) ? PROVINCE_ZONES[province] : undefined)
    ?? PACIFIC_ZONE;
}

export const zoneForProvince = (province: Province): FamilyZone => familyZone({ province });

const OVERRIDES = [
  // External (IANA tzdata 2026b/2026c / BC & East Kootenay law): statutory permanent UTC-7/UTC-6 overrides when host or browser tzdata lags.
  { zones: [PACIFIC_ZONE], from: Date.parse("2026-03-08T10:00:00Z"), zone: "Etc/GMT+7", expected: "2026b" },
  { zones: ["America/Edmonton"], from: Date.parse("2026-11-01T08:00:00Z"), zone: "Etc/GMT+6", expected: "2026c" },
  { zones: ["America/Yellowknife", "America/Inuvik"], from: Date.parse("2026-11-01T08:00:00Z"), zone: "Etc/GMT+6", expected: "NWT regulation (2026-08-21)" },
  { zones: ["America/Winnipeg"], from: Date.parse("2026-11-01T07:00:00Z"), zone: "Etc/GMT+5", expected: "Manitoba / Ontario regulations (2026-11-01)" },
] as const;

export function effectiveZone(at: number, zone: FamilyZone): string {
  if (typeof zone !== "string") return normalizeTimeZone(zone.zone) ?? effectiveZone(at, PACIFIC_ZONE);
  const canonical = normalizeTimeZone(zone) ?? PACIFIC_ZONE;
  return OVERRIDES.find((rule) => at >= rule.from && rule.zones.some((name) => name === canonical))?.zone ?? canonical;
}

type FormatOptions = Omit<Intl.DateTimeFormatOptions, "timeZone">;
type Instant = number | string | Date;
const instant = (at: Instant) => typeof at === "number" ? at : new Date(at).getTime();
const formatter = (at: number, zone: FamilyZone, options: FormatOptions) =>
  new Intl.DateTimeFormat("en-CA", { ...options, timeZone: effectiveZone(at, zone) });

export function formatInZone(at: Instant, zone: FamilyZone, options: FormatOptions): string {
  const ms = instant(at);
  return formatter(ms, zone, options).format(ms);
}

const parts = (format: Intl.DateTimeFormat, ms: number): Record<string, string> =>
  Object.fromEntries(format.formatToParts(ms).map((p) => [p.type, p.value]));

export function partsInZone(at: Instant, zone: FamilyZone, options: FormatOptions): Record<string, string> {
  const ms = instant(at);
  return parts(formatter(ms, zone, options), ms);
}

export function createPacificPartsFormatter(options: FormatOptions) {
  const formats = new Map<string, Intl.DateTimeFormat>();
  return (at: Instant) => {
    const ms = instant(at);
    const timeZone = effectiveZone(ms, PACIFIC_ZONE);
    let format = formats.get(timeZone);
    if (!format) {
      format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone });
      formats.set(timeZone, format);
    }
    return parts(format, ms);
  };
}

function lastZoneFormatter(options: FormatOptions) {
  let last: { timeZone: string; format: Intl.DateTimeFormat } | undefined;
  return (at: number, zone: FamilyZone) => {
    const timeZone = effectiveZone(at, zone);
    if (last?.timeZone !== timeZone) {
      last = { timeZone, format: new Intl.DateTimeFormat("en-CA", { ...options, timeZone }) };
    }
    return last.format;
  };
}

const dayFormatter = lastZoneFormatter({ year: "numeric", month: "2-digit", day: "2-digit" });
const clockFormatter = lastZoneFormatter({
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
});

export function localDay(at: Instant, zone: FamilyZone): string {
  const ms = instant(at);
  return dayFormatter(ms, zone).format(ms);
}

export const formatCalendarDate = (day: string, options: FormatOptions): string =>
  formatInZone(`${day}T12:00:00Z`, "UTC", options);

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekStartFor(day: string): string {
  return addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
}

export function localDateTime(day: string, zone: FamilyZone, hour = 0, minute = 0, second = 0): number {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError("Hour must be between 0 and 23");
  if (!Number.isInteger(minute) || minute < 0 || minute > 59 || !Number.isInteger(second) || second < 0 || second > 59) throw new RangeError("Invalid minute or second");
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCHours(hour, minute, second);
  const wall = date.getTime();
  const represented = (at: number) => {
    const f = parts(clockFormatter(at, zone), at);
    return Date.UTC(+f.year, +f.month - 1, +f.day, +f.hour, +f.minute, +f.second);
  };
  const candidates = [...new Set([-2, 0, 2].map((days) => {
    const at = wall + days * 86_400_000;
    return wall - (represented(at) - at);
  }))].sort((a, b) => a - b);
  const exact = candidates.find((at) => represented(at) === wall);
  if (exact !== undefined) return exact;
  let low = candidates[0];
  let high = candidates[candidates.length - 1];
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2000) * 1000;
    if (represented(middle) >= wall) high = middle;
    else low = middle;
  }
  return high;
}

export function localWeekStart(at: number, zone: FamilyZone, hour = 0): number {
  const monday = weekStartFor(localDay(at, zone));
  const start = localDateTime(monday, zone, hour);
  return at < start ? localDateTime(addDays(monday, -7), zone, hour) : start;
}

export interface Period {
  start: string;
  resetsAt: number;
}

export function weekOf(at: number, zone: FamilyZone): Period {
  const start = weekStartFor(localDay(at, zone));
  return { start, resetsAt: localDateTime(addDays(start, 7), zone) };
}

export function dayOf(at: number, zone: FamilyZone): Period {
  const start = localDay(at, zone);
  return { start, resetsAt: localDateTime(addDays(start, 1), zone) };
}

export const localMonth = (at: Instant, zone: FamilyZone): string => localDay(at, zone).slice(0, 7);

export function addMonths(month: string, months: number): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m || !Number.isInteger(months)) throw new RangeError("Month must be YYYY-MM");
  const index = Number(m[1]) * 12 + Number(m[2]) - 1 + months;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function monthOf(at: number, zone: FamilyZone): Period {
  const month = localMonth(at, zone);
  return { start: `${month}-01`, resetsAt: localDateTime(`${addMonths(month, 1)}-01`, zone) };
}

export function warnIfTimeZoneDataIsOld(warn: (message: string) => void = console.warn): void {
  const probe = Date.parse("2026-11-18T12:00:00Z");
  for (const rule of OVERRIDES) {
    for (const zone of rule.zones) {
      const options: Intl.DateTimeFormatOptions = { hour: "2-digit", hourCycle: "h23" };
      const native = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: zone }).format(probe);
      const expected = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: rule.zone }).format(probe);
      if (native !== expected) warn(`[family-time] Runtime time-zone data is older than ${rule.expected} for ${zone}. The confirmed override is active. Update the runtime tz data.`);
    }
  }
}

// External (Browser ICU / React): format on the server because browser and Node ICU tzdata can diverge after DST updates.
export const familyTime = (at: number, timeZone: FamilyZone): string =>
  formatInZone(at, timeZone, { hour: "numeric", minute: "2-digit" });

export function familyZoneName(zone: FamilyZone): string {
  const name = typeof zone === "string" ? zone : zone.zone;
  const canonical = normalizeTimeZone(name) ?? PACIFIC_ZONE;
  const fixed = /^(?:Etc\/)?(?:GMT|UTC)([+-]\d+)?$/.exec(canonical);
  if (fixed) {
    const hours = fixed[1] ? -Number(fixed[1]) : 0;
    return hours ? `UTC${hours > 0 ? "+" : ""}${hours} time` : "Coordinated Universal Time";
  }
  return `${canonical.split("/").at(-1)!.replaceAll("_", " ")} time`;
}

export const familyMoment = (at: Instant, timeZone: FamilyZone): string =>
  formatInZone(at, timeZone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function familyWhen(at: number, timeZone: FamilyZone): string {
  const day = formatInZone(at, timeZone, { weekday: "long", month: "long", day: "numeric" });
  return `${familyTime(at, timeZone)} on ${day}`;
}

export const startWhen = (state: StartState, timeZone: FamilyZone): string =>
  state.kind === "wait" ? familyWhen(state.opensAt, timeZone)
    : state.kind === "resume" ? familyWhen(state.resumeUntil, timeZone) : "";

export interface RetryTime {
  retryWhen?: string;
  retryTime?: string;
}

const STRICT_ISO_TS_RE = /^\s*(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}(?::?\d{2})?)\s*$/i;

export function parseIsoTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = STRICT_ISO_TS_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const fracMs = match[7] ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const zone = match[8];
  let offsetMs = 0;
  if (zone !== "Z" && zone !== "z") {
    const sign = zone[0] === "-" ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    const tzH = Number(digits.slice(0, 2));
    const tzM = digits.length === 4 ? Number(digits.slice(2, 4)) : 0;
    if (tzH > 23 || tzM > 59) return null;
    offsetMs = sign * (tzH * 60 + tzM) * 60_000;
  }
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(hour, minute, second, fracMs);
  const ms = utc.getTime() - offsetMs;
  return Number.isFinite(ms) ? ms : null;
}
