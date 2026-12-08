import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { familyProvince, familyTime, familyZone, normalizeTimeZone, oldestChildRegion, validTimeZone, weekOf } from "@/lib/family-time";
import { PROVINCE_ZONES, US_STATE_ZONES, regionZone } from "@/lib/canada-postal-zones";
import { CA_SUBDIVISIONS, US_SUBDIVISIONS } from "@/lib/assessment-v2-attempt/regions";
import { SUPPORTED_TIME_ZONES } from "@/lib/supported-time-zones";

afterEach(() => vi.restoreAllMocks());

describe("the supported family zone contract", () => {
  it.each([
    ["Canada/East-Saskatchewan", "America/Regina"],
    ["Canada/Saskatchewan", "America/Regina"],
    ["Canada/Pacific", "America/Vancouver"],
    ["America/Rainy_River", "America/Winnipeg"],
    ["America/Thunder_Bay", "America/Toronto"],
    ["America/Nipigon", "America/Toronto"],
    ["America/Montreal", "America/Toronto"],
    ["US/Pacific-New", "America/Los_Angeles"],
    ["SystemV/EST5EDT", "SystemV/EST5EDT"],
    ["SystemV/EST5", "Etc/GMT+5"],
  ])("supports the saved legacy ID %s", (name, canonical) => {
    expect(normalizeTimeZone(name)).toBe(canonical);
    expect(familyZone({ timeZone: name, province: "BC" })).toBe(canonical);
  });

  it("uses the same canonical value for every listed ID and its case variants", () => {
    for (const [id, canonical] of Object.entries(SUPPORTED_TIME_ZONES)) {
      expect(normalizeTimeZone(id)).toBe(canonical);
      expect(normalizeTimeZone(id.toUpperCase())).toBe(canonical);
      expect(normalizeTimeZone(canonical)).toBe(canonical);
      expect(validTimeZone(id)).toBe(true);
    }
  });

  it("ignores a new runtime-accepted ID until the list explicitly supports it", () => {
    const Native = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
      return new Native(locales, { ...options, timeZone: options?.timeZone === "Future/Accepted" ? "America/Regina" : options?.timeZone });
    });
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Future/Accepted" }).resolvedOptions().timeZone).toBe("America/Regina");
    expect(validTimeZone("Future/Accepted")).toBe(false);
    expect(familyZone({ timeZone: "Future/Accepted", postal: "P9N 1A1", province: "BC" })).toBe("America/Winnipeg");
    const province = familyProvince([{ id: "b", created_at: "2020-01-01", province: "BC" }, { id: "a", created_at: "2020-01-01", province: "ON" }]);
    expect(familyZone({ timeZone: "Future/Accepted", province })).toBe("America/Toronto");
    expect(familyZone({ timeZone: "Future/Accepted" })).toBe("America/Vancouver");
    const at = Date.parse("2026-11-09T12:00:00Z");
    expect(familyTime(at, "Future/Accepted")).toBe("5:00 a.m.");
    expect(familyTime(at, { zone: "Future/Accepted", override: false })).toBe("5:00 a.m.");
  });

  it.each([null, undefined, 1, {}, "", "constructor", "__proto__", "toString", " America/Regina", "America/Regina ", "İtc/UTC"])("treats unsupported input %s as missing", value => {
    expect(normalizeTimeZone(value)).toBeNull();
    expect(validTimeZone(value)).toBe(false);
  });

  it("has the exact TypeScript allow-list in the generated SQL", () => {
    const sql = readFileSync("supabase/migrations/20261102172026_supported_family_zones.sql", "utf8");
    const json = sql.match(/'(\{\n[\s\S]*?\})'::jsonb ->> lower/);
    expect(json).not.toBeNull();
    expect(JSON.parse(json![1])).toEqual(SUPPORTED_TIME_ZONES);
    expect(() => execFileSync(process.execPath, ["scripts/generate-family-zones.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("UNI-361 the child's country and subdivision before the v1 province", () => {
  const canonical = (zone: string) => Object.values(SUPPORTED_TIME_ZONES).includes(zone) && normalizeTimeZone(zone) === zone;
  const sqlJson = (sql: string, name: string) => {
    const match = new RegExp(`${name} constant jsonb := '([^']*)'::jsonb;`).exec(sql);
    expect(match, name).not.toBeNull();
    return JSON.parse(match![1]) as Record<string, string>;
  };

  it("maps every Canadian province and territory and every US state and DC to a supported zone", () => {
    expect(Object.keys(PROVINCE_ZONES).sort()).toEqual(Object.keys(CA_SUBDIVISIONS).sort());
    expect(Object.keys(US_STATE_ZONES).sort()).toEqual(Object.keys(US_SUBDIVISIONS).sort());
    for (const code of Object.keys(CA_SUBDIVISIONS)) {
      // The existing Canadian table keeps America/Yellowknife, a supported alias with the same NWT rule as Edmonton.
      expect(normalizeTimeZone(PROVINCE_ZONES[code]), code).not.toBeNull();
      expect(canonical(PROVINCE_ZONES[code]) || PROVINCE_ZONES[code] === "America/Yellowknife", code).toBe(true);
      expect(regionZone("CA", code)).toBe(PROVINCE_ZONES[code]);
    }
    for (const code of Object.keys(US_SUBDIVISIONS)) {
      expect(canonical(US_STATE_ZONES[code]), code).toBe(true);
      expect(regionZone("US", code)).toBe(US_STATE_ZONES[code]);
    }
  });

  it("has the exact TypeScript region tables in the Maya window SQL", () => {
    const sql = readFileSync("supabase/migrations/20261207030000_maya_family_window_subdivision.sql", "utf8");
    const previous = readFileSync("supabase/migrations/20261102164821_maya_window_zones.sql", "utf8");
    expect(sqlJson(sql, "v_province_zones")).toEqual(PROVINCE_ZONES);
    expect(sqlJson(sql, "v_us_state_zones")).toEqual(US_STATE_ZONES);
    expect(sqlJson(sql, "v_postal_zones")).toEqual(sqlJson(previous, "v_postal_zones"));
    expect(sql).toMatch(/select upper\(trim\(c\.country\)\), upper\(trim\(c\.subdivision\)\), c\.province[\s\S]*order by c\.created_at, c\.id\s+limit 1\s+for share;/);
  });

  it("uses the saved zone, then postal code, then country and subdivision, then the v1 province, then Pacific", () => {
    const hawaii = { country: "US", subdivision: "HI" };
    expect(familyZone({ timeZone: "America/Halifax", postal: "M5V 2T6", ...hawaii, province: "BC" })).toBe("America/Halifax");
    expect(familyZone({ timeZone: "Future/Accepted", postal: "M5V 2T6", ...hawaii, province: "BC" })).toBe("America/Toronto");
    expect(familyZone({ postal: "not a code", ...hawaii, province: "BC" })).toBe("Pacific/Honolulu");
    expect(familyZone({ country: "US", subdivision: "ZZ", province: "AB" })).toBe("America/Edmonton");
    expect(familyZone({ country: "CA", subdivision: "NY", province: "MB" })).toBe("America/Winnipeg");
    expect(familyZone({ country: null, subdivision: "QC", province: "other" })).toBe("America/Vancouver");
    expect(familyZone({ country: "MX", subdivision: "QC", province: "ON" })).toBe("America/Toronto");
    expect(familyZone({ province: "other" })).toBe("America/Vancouver");
    expect(familyZone({ country: "US", subdivision: "constructor", province: "constructor" })).toBe("America/Vancouver");
    expect(familyZone({ country: " us ", subdivision: " tx ", province: "other" })).toBe("America/Chicago");
  });

  it("resets a Quebec family's week at its own midnight, not Pacific midnight", () => {
    const quebec = familyZone({ country: "CA", subdivision: "QC", province: "other" });
    expect(quebec).toBe("America/Toronto");
    // Sunday 9:30 p.m. Pacific is Monday 12:30 a.m. in Quebec: the new week has already started there.
    const at = Date.parse("2026-11-09T05:30:00Z");
    expect(weekOf(at, quebec)).toEqual({ start: "2026-11-09", resetsAt: Date.parse("2026-11-16T05:00:00Z") });
    expect(weekOf(at, familyZone({ province: "other" })).start).toBe("2026-11-02");
  });

  it.each([
    ["NY", "America/New_York"], ["TX", "America/Chicago"], ["AZ", "America/Phoenix"], ["CA", "America/Los_Angeles"],
    ["AK", "America/Anchorage"], ["HI", "Pacific/Honolulu"], ["DC", "America/New_York"], ["CO", "America/Denver"],
  ])("puts a US child in %s on %s", (state, zone) => {
    expect(familyZone({ country: "US", subdivision: state, province: "other" })).toBe(zone);
  });

  it("keeps California on seasonal Pacific time, unlike British Columbia's permanent UTC-7", () => {
    const california = familyZone({ country: "US", subdivision: "CA", province: "other" });
    const bc = familyZone({ country: "CA", subdivision: "BC", province: "BC" });
    expect([california, bc]).toEqual(["America/Los_Angeles", "America/Vancouver"]);
    expect(regionZone("CA", "CA")).toBeUndefined();
    const winter = Date.parse("2027-01-15T20:00:00Z"), summer = Date.parse("2027-07-15T20:00:00Z");
    expect([familyTime(winter, california), familyTime(summer, california)]).toEqual(["12:00 p.m.", "1:00 p.m."]);
    expect([familyTime(winter, bc), familyTime(summer, bc)]).toEqual(["1:00 p.m.", "1:00 p.m."]);
  });

  it("takes the region from the oldest child, by creation time and then child ID", () => {
    const kids = [
      { id: "z", created_at: "2021-01-01", province: "BC", country: "CA", subdivision: "BC" },
      { id: "b", created_at: "2020-01-01", province: "other", country: "US", subdivision: "NY" },
      { id: "a", created_at: "2020-01-01", province: "other", country: "CA", subdivision: "QC" },
    ];
    expect(oldestChildRegion(kids)).toEqual({ province: "other", country: "CA", subdivision: "QC" });
    expect(oldestChildRegion([...kids].reverse())).toEqual({ province: "other", country: "CA", subdivision: "QC" });
    expect(oldestChildRegion(kids.slice(0, 2))).toEqual({ province: "other", country: "US", subdivision: "NY" });
    expect(oldestChildRegion([{ id: "x", province: "ON" }])).toEqual({ province: "ON", country: null, subdivision: null });
    expect(oldestChildRegion([])).toEqual({ province: null, country: null, subdivision: null });
    expect(familyZone({ ...oldestChildRegion(kids) })).toBe("America/Toronto");
  });
});
