import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SCAN_LAYOUT_VERSION, SCAN_LAYOUT_VERSIONS } from "@/lib/workbook-v2/contract";
import { readTimeLogCapture, TIME_LOG_MINUTES, type TimeLogCapture } from "@/lib/scan-marking-time-log";

const unclear = (start: string | null, finish: string | null) => ({ state: "unclear" as const, start, finish, startMinutes: null, endMinutes: null, minutes: null });

describe("readTimeLogCapture", () => {
  it("resolves times written without am or pm so the end is after the start across noon", () => {
    expect(readTimeLogCapture({ start: "11:50", finish: "12:10" })).toEqual({
      state: "read", start: "11:50", finish: "12:10", startMinutes: 710, endMinutes: 730, minutes: 20,
    });
  });

  it("gives each reading state from invented captures", () => {
    const rows: { capture: TimeLogCapture; want: ReturnType<typeof readTimeLogCapture> }[] = [
      { capture: { start: "9:05", finish: "9:23" }, want: { state: "read", start: "9:05", finish: "9:23", startMinutes: 545, endMinutes: 563, minutes: 18 } },
      { capture: { start: "9:05 AM", finish: "9:23 a.m." }, want: { state: "read", start: "9:05 AM", finish: "9:23 a.m.", startMinutes: 545, endMinutes: 563, minutes: 18 } },
      // Across noon: no meridiem, one meridiem, and a 24-hour end.
      { capture: { start: "11:50", finish: "1:10" }, want: { state: "read", start: "11:50", finish: "1:10", startMinutes: 710, endMinutes: 790, minutes: 80 } },
      { capture: { start: "11:50 am", finish: "12:10" }, want: { state: "read", start: "11:50 am", finish: "12:10", startMinutes: 710, endMinutes: 730, minutes: 20 } },
      { capture: { start: "12:40", finish: "13:05" }, want: { state: "read", start: "12:40", finish: "13:05", startMinutes: 760, endMinutes: 785, minutes: 25 } },
      { capture: { start: "3:15", finish: "3:45" }, want: { state: "read", start: "3:15", finish: "3:45", startMinutes: 915, endMinutes: 945, minutes: 30 } },
      // Across midnight with written meridiems.
      { capture: { start: "11:50 pm", finish: "12:10 am" }, want: { state: "read", start: "11:50 pm", finish: "12:10 am", startMinutes: 1430, endMinutes: 10, minutes: 20 } },
      { capture: { start: "", finish: "" }, want: { state: "blank", start: null, finish: null, startMinutes: null, endMinutes: null, minutes: null } },
      { capture: { start: "  ", finish: "" }, want: unclear(null, null) },
      { capture: { start: "", finish: "9:23" }, want: unclear(null, "9:23") },
      { capture: { start: null, finish: "9:23" }, want: unclear(null, "9:23") },
      { capture: { start: null, finish: null }, want: unclear(null, null) },
      // A box that does not parse keeps its text as read.
      { capture: { start: "9:0S", finish: "9:23" }, want: unclear("9:0S", "9:23") },
      { capture: { start: "9:5", finish: " 9:23 " }, want: unclear("9:5", " 9:23 ") },
      { capture: { start: "13:05 pm", finish: "14:00" }, want: unclear("13:05 pm", "14:00") },
      { capture: { start: "24:00", finish: "9:23" }, want: unclear("24:00", "9:23") },
      // An end before the start, the same time, and minutes outside the plausible range.
      { capture: { start: "9:23", finish: "9:05" }, want: unclear("9:23", "9:05") },
      { capture: { start: "9:23 am", finish: "9:05 am" }, want: unclear("9:23 am", "9:05 am") },
      { capture: { start: "9:05", finish: "9:05" }, want: unclear("9:05", "9:05") },
      { capture: { start: "9:00 am", finish: "1:30 pm" }, want: unclear("9:00 am", "1:30 pm") },
    ];
    for (const { capture, want } of rows) expect(readTimeLogCapture(capture), JSON.stringify(capture)).toEqual(want);
  });

  it("uses the configured plausible range at both ends", () => {
    expect(TIME_LOG_MINUTES).toEqual({ min: 1, max: 90 });
    expect(readTimeLogCapture({ start: "9:00", finish: "10:30" }).minutes).toBe(90);
    expect(readTimeLogCapture({ start: "9:00", finish: "10:31" }).state).toBe("unclear");
    expect(readTimeLogCapture({ start: "9:00", finish: "9:04" }, { min: 5, max: 60 }).state).toBe("unclear");
    expect(readTimeLogCapture({ start: "9:00", finish: "9:05" }, { min: 5, max: 60 }).minutes).toBe(5);
    // A range that starts at zero still needs the end after the start.
    expect(readTimeLogCapture({ start: "9:05 am", finish: "9:05 am" }, { min: 0, max: 60 }).state).toBe("unclear");
  });

  it.each([":905", ":9.0.5"])("reads %s despite the extra printed punctuation", start => {
    expect(readTimeLogCapture({ start, finish: "9:23" })).toMatchObject({
      state: "read", start, startMinutes: 545, endMinutes: 563, minutes: 18,
    });
  });

  it.each(["7.45.", "7:45."])("reads %s with a trailing period", start => {
    expect(readTimeLogCapture({ start, finish: "8:00" })).toMatchObject({ state: "read", minutes: 15 });
  });

  const clock = (minuteOfDay: number, style: "meridiem" | "twelve" | "twentyFour") => {
    const h = Math.floor(minuteOfDay / 60), m = String(minuteOfDay % 60).padStart(2, "0");
    if (style === "twentyFour") return `${h}:${m}`;
    const twelve = h % 12 === 0 ? 12 : h % 12;
    return style === "twelve" ? `${twelve}:${m}` : `${twelve}:${m} ${h < 12 ? "am" : "pm"}`;
  };
  const style = fc.constantFrom("meridiem" as const, "twelve" as const, "twentyFour" as const);

  it("reads a session of plausible length as its minutes in any clock style", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), fc.integer({ min: TIME_LOG_MINUTES.min, max: TIME_LOG_MINUTES.max }), style, style, (at, length, a, b) => {
      const reading = readTimeLogCapture({ start: clock(at, a), finish: clock((at + length) % 1440, b) });
      expect(reading.state).toBe("read");
      expect(reading.minutes).toBe(length);
    }));
  });

  it("gives unclear when the end is written before the start", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), fc.integer({ min: 1, max: TIME_LOG_MINUTES.max }), style, style, (at, length, a, b) => {
      expect(readTimeLogCapture({ start: clock((at + length) % 1440, a), finish: clock(at, b) }).state).toBe("unclear");
    }));
  });

  it("keeps whole minutes and a read state inside the range with the end after the start", () => {
    const text = fc.oneof(fc.constant(""), fc.constant(null), fc.string({ maxLength: 10 }),
      fc.tuple(fc.integer({ min: 0, max: 25 }), fc.integer({ min: 0, max: 59 }), fc.constantFrom("", " am", " pm", "pm"))
        .map(([h, m, x]) => `${h}:${String(m).padStart(2, "0")}${x}`));
    fc.assert(fc.property(text, text, (start, finish) => {
      const r = readTimeLogCapture({ start, finish });
      if (r.minutes !== null) expect(Number.isInteger(r.minutes)).toBe(true);
      if (r.state === "read") {
        expect(r.minutes).toBeGreaterThanOrEqual(TIME_LOG_MINUTES.min);
        expect(r.minutes).toBeLessThanOrEqual(TIME_LOG_MINUTES.max);
        expect((((r.endMinutes! - r.startMinutes!) % 1440) + 1440) % 1440).toBe(r.minutes);
      } else {
        expect([r.minutes, r.startMinutes, r.endMinutes]).toEqual([null, null, null]);
      }
      expect(r.state === "blank").toBe(start === "" && finish === "");
      // Each box keeps its text as read; an empty or unread box has none.
      if (r.state !== "blank") expect([r.start, r.finish]).toEqual([start?.trim() ? start : null, finish?.trim() ? finish : null]);
    }));
  });
});

// The newest migration that defines recover_scan_time_log: the function that the database runs now.
function timeLogRecoverySql() {
  const dir = join(process.cwd(), "supabase/migrations");
  const file = readdirSync(dir).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort().reverse()
    .find((f) => readFileSync(join(dir, f), "utf8").includes("create or replace function public.recover_scan_time_log("));
  if (!file) throw new Error("no migration defines recover_scan_time_log");
  return readFileSync(join(dir, file), "utf8");
}

// The database stores a read outside the range as unclear. It copies TIME_LOG_MINUTES, so the two must not drift.
it("the time-log recovery in the database uses TIME_LOG_MINUTES", () => {
  const sql = timeLogRecoverySql();
  const ranges = [...sql.matchAll(/then \(reading->>'minutes'\)::integer between (\d+) and (\d+) else false end/g)];
  expect(ranges).toHaveLength(1);
  expect({ min: Number(ranges[0][1]), max: Number(ranges[0][2]) }).toEqual(TIME_LOG_MINUTES);
});

// A layout that the publisher prints and the database does not accept loses every time a child writes (UNI-181).
it("the time-log recovery in the database accepts every scan layout that a book prints", () => {
  const sql = timeLogRecoverySql();
  const accepted = [...sql.matchAll(/@\.layout\.version == (\d+)/g)].map((m) => Number(m[1]));
  expect(accepted).toContain(SCAN_LAYOUT_VERSION);
  expect([...new Set(accepted)].sort()).toEqual([...SCAN_LAYOUT_VERSIONS].sort());
});
