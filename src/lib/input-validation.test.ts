import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findUnknownKeysDeep, isValidEmail, type AllowedKeyShape } from "./input-validation";

describe("isValidEmail", () => {
  it("accepts standard addresses and trims surrounding whitespace", () => {
    expect(isValidEmail("parent@example.com")).toBe(true);
    expect(isValidEmail("  first.last+tag@sub.example.ca  ")).toBe(true);
    expect(isValidEmail("a@b.co")).toBe(true);
  });

  it("rejects malformed addresses including consecutive dots and hyphen edges", () => {
    for (const bad of [
      "",
      "   ",
      "parent@example..com",
      ".parent@example.com",
      "parent.@example.com",
      "parent..name@example.com",
      "parent@-example.com",
      "parent@example-.com",
      "parent@localhost",
      "parent name@example.com",
      `${"a".repeat(245)}@example.com`,
    ]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
  });

  it("never accepts strings containing consecutive dots or internal whitespace", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const trimmed = s.trim();
        if (trimmed.includes("..") || /\s/.test(trimmed) || trimmed.length > 254) {
          expect(isValidEmail(s)).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("findUnknownKeysDeep", () => {
  const SHAPE: AllowedKeyShape = {
    firstName: true,
    region: { country: true, subdivision: true },
    goals: { goal: true, feeling: true, help: true },
  };

  it("returns empty for valid nested payloads and non-objects", () => {
    expect(findUnknownKeysDeep({ firstName: "Maya", region: { country: "CA", subdivision: "BC" }, goals: { goal: "a" } }, SHAPE)).toEqual([]);
    expect(findUnknownKeysDeep(null, SHAPE)).toEqual([]);
    expect(findUnknownKeysDeep([], SHAPE)).toEqual([]);
  });

  it("flags unknown top-level and nested keys with sorted dotted paths", () => {
    expect(
      findUnknownKeysDeep(
        {
          extra: 1,
          region: { country: "CA", firstName: "Maya" },
          goals: { goal: "a", note: "nope" },
        },
        SHAPE,
      ),
    ).toEqual(["extra", "goals.note", "region.firstName"]);
  });

  it("catches any injected unknown nested key", () => {
    const knownNested = new Set(["country", "subdivision"]);
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 16 }).filter((k) => !knownNested.has(k) && k !== "__proto__"),
        (badKey) => {
          const payload = { region: { country: "CA", [badKey]: "x" } };
          expect(findUnknownKeysDeep(payload, SHAPE)).toContain(`region.${badKey}`);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("rejects plain objects and nested keys on primitive leaf rules while allowing scalars and arrays", () => {
    const SCALAR_SHAPE: AllowedKeyShape = {
      parent: "primitive",
      weeks: "primitive",
      opaque: true,
    };
    expect(findUnknownKeysDeep({ parent: "p1", weeks: 2, opaque: { any: 1 } }, SCALAR_SHAPE)).toEqual([]);
    expect(findUnknownKeysDeep({ parent: "p1", weeks: null }, SCALAR_SHAPE)).toEqual([]);
    expect(findUnknownKeysDeep({ parent: "p1", weeks: [1, 2] }, SCALAR_SHAPE)).toEqual([]);
    expect(findUnknownKeysDeep({ parent: "p1", weeks: { extra: 1 } }, SCALAR_SHAPE)).toEqual(["weeks.extra"]);
    expect(findUnknownKeysDeep({ parent: "p1", weeks: {} }, SCALAR_SHAPE)).toEqual(["weeks"]);
    expect(findUnknownKeysDeep({ parent: "p1", weeks: [{ extra: 1 }, {}] }, SCALAR_SHAPE)).toEqual(["weeks[0].extra", "weeks[1]"]);

    const wide: Record<string, number> = {};
    for (let i = 0; i < 20_000; i++) wide[`k${i}`] = i;
    expect(findUnknownKeysDeep({ parent: "p1", weeks: wide }, SCALAR_SHAPE)).toHaveLength(20_000);

    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 16 }).filter((k) => k !== "__proto__"),
        (badKey) => {
          expect(findUnknownKeysDeep({ parent: "p1", weeks: { [badKey]: 1 } }, SCALAR_SHAPE)).toEqual([`weeks.${badKey}`]);
        },
      ),
      { numRuns: 150 },
    );
  });
});
