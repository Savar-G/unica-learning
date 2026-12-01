import { expect, it } from "vitest";
import { exactAmount, exactNumber } from "./contract";

it("reads strict thousands groups: one comma or one space between groups of three digits", () => {
  for (const wholeOnly of [true, false]) {
    expect(exactNumber("2,520", wholeOnly)).toBe(2520);
    expect(exactNumber("2 520", wholeOnly)).toBe(2520);
    expect(exactNumber("12,345,678", wholeOnly)).toBe(12345678);
    expect(exactNumber("12 345 678", wholeOnly)).toBe(12345678);
    expect(exactNumber("100,000", wholeOnly)).toBe(100000);
    expect(exactNumber("2520", wholeOnly)).toBe(2520);
  }
  expect(exactNumber("-1,200", false)).toBe(-1200);
  expect(exactNumber("-1,200", true)).toBeNull();
});

it("still refuses anything that is not one number in strict groups", () => {
  for (const text of ["12 13", "1,23", "1,2345", "12 or 13", "1,5", "1,234.5", "1 234.5", "0,123", "012,345", "1,234 567", "1 234,567",
    "1, 234", "1  234", ",123", "123,", "1,,234", "1.234,5", "1 2 3"]) {
    expect(exactNumber(text, false)).toBeNull();
    expect(exactNumber(text, true)).toBeNull();
  }
  expect(exactNumber("3.5", false)).toBe(3.5);
  expect(exactNumber("3.5", true)).toBeNull();
});

it("reads a whole number with leading zeros, and leaves a decimal or a number past the safe limit unread", () => {
  expect(exactNumber("073", true)).toBe(73);
  expect(exactNumber("000", true)).toBe(0);
  expect(exactNumber("12.0", true)).toBeNull();
  expect(exactNumber(String(Number.MAX_SAFE_INTEGER), true)).toBe(Number.MAX_SAFE_INTEGER);
  // Past the limit: one that a double cannot hold, and two that it holds exactly.
  for (const text of ["9007199254740993", "9007199254740994", "18014398509481984", "9,007,199,254,740,994"]) expect([text, exactNumber(text, true)]).toEqual([text, null]);
});

it("reads an amount: a whole number with its printed unit in any case, or with no unit", () => {
  const rows: [string, string, number | null][] = [
    ["24", "muffins", 24], ["24 muffins", "muffins", 24], ["24muffins", "muffins", 24], ["24 MUFFINS", "muffins", 24], ["24 Muffins", "Muffins", 24],
    ["1,024 muffins", "muffins", 1024], ["1 024 muffins", "muffins", 1024], ["024 muffins", "muffins", 24], ["3 moon rocks", "moon rocks", 3],
    ["24  muffins", "muffins", null], [" 24 muffins", "muffins", null], ["24 muffins ", "muffins", null], ["24 muffin", "muffins", null],
    ["24 cups", "muffins", null], ["24 big muffins", "muffins", null], ["muffins", "muffins", null], [" muffins", "muffins", null],
    ["24.5 muffins", "muffins", null], ["-24 muffins", "muffins", null], ["24 muffins muffins", "muffins", null], ["24 moon  rocks", "moon rocks", null],
    ["24 R1", "muffins", null], ["", "muffins", null],
    // A valid bare number is read first, so a unit is never cut out of a number.
    ["24", "4", 24], ["14", "4", 14], ["2 4", "4", 2], ["1,000", "000", 1000],
  ];
  for (const [text, unit, value] of rows) expect([text, unit, exactAmount(text, unit)]).toEqual([text, unit, value]);
});
