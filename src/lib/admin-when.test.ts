import { afterEach, expect, it, vi } from "vitest";
import { when } from "@/lib/admin-when";

afterEach(() => vi.restoreAllMocks());

it("creates one formatter per effective Pacific zone as timestamps cross the BC change", () => {
  const Native = Intl.DateTimeFormat;
  const construct = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
    return new Native(locale, options);
  });
  expect(when(null)).toBe("-");
  expect(when("")).toBe("-");
  expect(construct).not.toHaveBeenCalled();

  expect(when("2026-03-08T09:59:59.999Z")).toBe("2026-03-08 01:59");
  expect(when("2026-03-08T10:00:00Z")).toBe("2026-03-08 03:00");
  expect(() => when("invalid")).toThrow(RangeError);
  expect(when("2025-12-01T07:05:00Z")).toBe("2025-11-30 23:05");
  expect(when("2026-12-01T07:05:00Z")).toBe("2026-12-01 00:05");
  expect(construct.mock.calls.map(([, options]) => options?.timeZone)).toEqual(["America/Vancouver", "Etc/GMT+7"]);
});
