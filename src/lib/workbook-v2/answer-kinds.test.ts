import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { acceptedAnswerForms, ANSWER_RULES, answerPartProblem, canonicalPartOrder, itemResult, matchAnswer, storedAnswerValue, type PartResult } from "./answer-kinds";
import type { AnswerPart } from "./contract";

const part = (name: string, kind: AnswerPart["kind"], value: string, unit?: string): AnswerPart => ({ name, kind, value, ...(unit ? { unit } : {}) });
const read = (text: string, p: AnswerPart) => matchAnswer(text, p);

describe("matchAnswer", () => {
  const right = (value: string) => ({ value, result: "right" });
  const wrong = (value: string) => ({ value, result: "wrong" });
  it.each([
    // whole numbers: groups and leading zeros read as the plain number; anything else stays unread
    [part("answer", "whole-number", "1000"), [["1000", right("1000")], ["1,000", right("1000")], ["1 000", right("1000")], ["01000", right("1000")],
      ["999", wrong("999")], ["12.0", null], ["1000.0", null], ["1,00", null], ["10 00", null], ["-1000", null], ["+1000", null], ["1000 R0", null],
      ["9007199254740993", null], ["9007199254740994", null], ["one thousand", null], ["", null]]],
    [part("answer", "whole-number", "73"), [["073", right("73")], ["0073", right("73")], ["73", right("73")], ["37", wrong("37")]]],
    [part("answer", "whole-number", "0"), [["0", right("0")], ["00", right("0")], ["O", null]]],
    [part("answer", "decimal", "0.3"), [[".30", right("0.3")], ["00.300", right("0.3")],
      ["0.30000000000000001", wrong("0.30000000000000001")], ["3/10", null], ["0,3", null], ["3e-1", null]]],
    [part("answer", "place-name", "hundredths"), [["Hundredths", right("hundredths")], ["tenths", wrong("tenths")], ["?", null]]],
    // a quotient takes a number only
    [part("quotient", "whole-number", "4"), [["4", right("4")], ["04", right("4")], ["5", wrong("5")], ["R4", null], ["4 R1", null], ["4R1", null]]],
    // a remainder may carry the R of the page
    [part("remainder", "whole-number", "1"), [["1", right("1")], ["R1", right("1")], ["R 1", right("1")], ["r1", right("1")], ["r 1", right("1")],
      ["R2", wrong("2")], ["2", wrong("2")], ["R  1", null], ["RR1", null], ["R", null], ["R-1", null], ["x1", null], ["1R", null], ["R1.0", null]]],
    [part("remainder", "whole-number", "0"), [["0", right("0")], ["R0", right("0")], ["r 0", right("0")], ["R1", wrong("1")]]],
    // the parts of a sequence are whole numbers
    [part("blank-2", "whole-number", "15"), [["15", right("15")], ["015", right("15")], ["16", wrong("16")], ["R15", null]]],
    // a place takes one digit; a leading zero reads as the digit and a larger number stays unread
    [part("tens", "digit", "7"), [["7", right("7")], ["07", right("7")], ["3", wrong("3")], ["0", wrong("0")], ["10", null], ["7.0", null], ["seven", null], ["R7", null]]],
    // a quantity is a whole number with its printed unit or with none
    [part("answer", "quantity", "24", "muffins"), [["24", right("24")], ["24 muffins", right("24")], ["24muffins", right("24")], ["24 Muffins", right("24")],
      ["24 MUFFINS", right("24")], ["024 muffins", right("24")], ["25 muffins", wrong("25")], ["24  muffins", null], ["24 cups", null], ["24 muffin", null],
      ["muffins", null], ["24 muffins left", null], ["about 24", null], ["24.0 muffins", null], [" muffins", null]]],
    [part("answer", "quantity", "1200", "moon rocks"), [["1,200 moon rocks", right("1200")], ["1 200 Moon Rocks", right("1200")], ["1200 moon  rocks", null], ["1200 rocks", null]]],
  ] as const)("reads each written form of %o", (p, rows) => {
    for (const [text, expected] of rows) expect([text, read(text, p)]).toEqual([text, expected]);
  });

  it("marks a fraction-keyed equation solution by exact value", () => {
    const key = part("x", "fraction", "-1 1/2");
    expect(read("−1.500", key)).toEqual(right(key.value));
    expect(read("x = −1.5", key)).toEqual(right(key.value));
    expect(read("x = -3/2", key)).toEqual({ ...right("-3/2"), note: "mixed" });
    expect(read("1.5", key)).toEqual(wrong("1.5"));
    expect(read("x = -1.50000000000000001", key)).toEqual(wrong("-1.50000000000000001"));
    expect(read("0.3333333333333333", part("x", "fraction", "1/3"))).toEqual(wrong("0.3333333333333333"));
    expect(read("0.0", part("x", "fraction", "0"))).toEqual(right("0"));
    for (const unfinished of ["2x = -3", "x = -1 - 1/2", "x = 3/-2", "y = -1.5"]) expect(read(unfinished, key)).toBeNull();
  });

  it("keeps fraction and conversion answers in the form their question asks for", () => {
    expect(read("1.5", part("answer", "fraction", "1 1/2"))).toBeNull();
    expect(read("x = 1.5", part("answer", "fraction", "1 1/2"))).toBeNull();
    expect(read("1.5", part("answer", "improper-fraction", "3/2"))).toBeNull();
    expect(read("3/2", part("answer", "decimal", "1.5"))).toBeNull();
  });

  it("marks the square and both roots together", () => {
    const key = part("answer", "square-and-roots", "64, ±8");
    expect(read("64, ±8", key)).toEqual(right(key.value));
    expect(read("64 and +8, −8", key)).toEqual(right(key.value));
    expect(read("64; -8 or 8", key)).toEqual(right(key.value));
    expect(read("65, ±8", key)).toEqual(wrong("65, ±8"));
    expect(read("64, 8", key)).toBeNull();
    expect(read("64, -8, 7", key)).toBeNull();
  });

  it("reads a bare number before it cuts off a unit", () => {
    expect(read("24", part("answer", "quantity", "2", "4"))).toEqual({ value: "24", result: "wrong" });
    expect(read("14", part("answer", "quantity", "14", "4"))).toEqual({ value: "14", result: "right" });
  });

  it("refuses a quantity unit that holds a digit", () => {
    for (const unit of ["4", "cm2", "2 cups"]) expect([unit, answerPartProblem(part("answer", "quantity", "2", unit), "quantity")]).toEqual([unit, expect.stringMatching(/unit/)]);
    expect(answerPartProblem(part("answer", "quantity", "2", "cups"), "quantity")).toBeNull();
  });

  it("marks every accepted form of each kind and part as right", () => {
    for (const p of [part("answer", "whole-number", "40"), part("quotient", "whole-number", "9"), part("remainder", "whole-number", "3"),
      part("blank-1", "whole-number", "12"), part("ones", "digit", "0"), part("answer", "quantity", "18", "stickers")]) {
      const forms = ANSWER_RULES[p.kind].acceptedForms(p);
      expect(forms[0]).toBe(p.value);
      for (const form of forms) expect([form, read(form, p)]).toEqual([form, { value: p.value, result: "right" }]);
    }
    expect(ANSWER_RULES["whole-number"].acceptedForms(part("remainder", "whole-number", "3"))).toEqual(["3", "R3", "R 3", "r3", "r 3"]);
    expect(ANSWER_RULES["whole-number"].acceptedForms(part("quotient", "whole-number", "9"))).toEqual(["9"]);
  });

  it("keeps the stored answer of a quotient and a remainder one line", () => {
    const parts = [part("quotient", "whole-number", "9"), part("remainder", "whole-number", "1")];
    expect(storedAnswerValue(parts)).toBe("9 R1");
    expect(acceptedAnswerForms(parts)).toEqual(["9 R1"]);
  });
});

describe("whole numbers as written", () => {
  const whole = fc.oneof(fc.nat({ max: 999 }), fc.nat({ max: 999_999 }), fc.maxSafeNat());
  const grouped = (n: number, separator: string) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  const places = [part("answer", "whole-number", "0"), part("quotient", "whole-number", "0"), part("remainder", "whole-number", "0"),
    part("blank-3", "whole-number", "0"), part("answer", "quantity", "0", "cups")];

  it("reads any whole number written plain, in groups or with leading zeros as that number", () => {
    fc.assert(fc.property(whole, fc.constantFrom("", ",", " "), fc.nat({ max: 3 }), fc.constantFrom(...places), (n, separator, zeros, p) => {
      const text = zeros > 0 ? "0".repeat(zeros) + n : grouped(n, separator);
      expect(read(text, p)?.value).toBe(String(n));
    }));
  });

  it("never reads text with a letter or a decimal part as a whole number or a digit", () => {
    const strict = [part("answer", "whole-number", "5"), part("quotient", "whole-number", "5"), part("blank-1", "whole-number", "5"), part("ones", "digit", "5")];
    const letter = fc.tuple(fc.string({ maxLength: 4 }), fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"), fc.string({ maxLength: 4 })).map((t) => t.join(""));
    // A comma with three digits after it is a group, so a decimal comma has one or two.
    const decimal = fc.oneof(fc.tuple(whole, fc.stringMatching(/^[0-9]{1,3}$/)).map(([n, d]) => `${n}.${d}`),
      fc.tuple(whole, fc.stringMatching(/^[0-9]{1,2}$/)).map(([n, d]) => `${n},${d}`));
    fc.assert(fc.property(fc.oneof(letter, decimal), fc.constantFrom(...strict), (text, p) => {
      expect(read(text, p)).toBeNull();
    }));
  });
});

describe("fractions as written", () => {
  const right = (value: string, note?: string) => ({ value, result: "right", ...(note && { note }) });
  const wrong = (value: string) => ({ value, result: "wrong" });

  it.each([
    // the simplest form is right with no note; the same value in another form is right with the note of what to change
    [part("answer", "fraction", "3/4"), [["3/4", right("3/4")], ["3 / 4", right("3/4")], ["3⁄4", right("3/4")], ["6/8", right("6/8", "reduce")],
      ["1/4", wrong("1/4")], ["4/3", wrong("4/3")], ["0.75", null], ["3/0", null], ["03/4", null], ["-3/4", null], ["3/4 cups", null], ["", null]]],
    [part("answer", "fraction", "2 1/2"), [["2 1/2", right("2 1/2")], ["2  1/2", right("2 1/2")], ["5/2", right("5/2", "mixed")], ["10/4", right("10/4", "mixed")],
      ["2 2/4", right("2 2/4", "reduce")], ["1 3/2", right("1 3/2", "mixed")], ["2", wrong("2")], ["2 1/3", wrong("2 1/3")], ["21/2", wrong("21/2")], ["0 5/2", null]]],
    [part("answer", "fraction", "3"), [["3", right("3")], ["6/2", right("6/2", "whole")], ["2 2/2", right("2 2/2", "whole")], ["3/1", right("3/1", "whole")], ["03", null], ["3.0", null]]],
    [part("answer", "fraction", "0"), [["0", right("0")], ["0/5", right("0/5", "whole")], ["1/5", wrong("1/5")]]],
    // a question that teaches the improper form wants it: a mixed or a whole number of the same value is wrong
    [part("answer", "improper-fraction", "11/4"), [["11/4", right("11/4")], ["22/8", right("22/8", "reduce")], ["2 3/4", wrong("2 3/4")], ["11/5", wrong("11/5")], ["eleven/4", null]]],
    [part("answer", "improper-fraction", "7/2"), [["7/2", right("7/2")], ["3 1/2", wrong("3 1/2")], ["3.5", null]]],
    // a signed number: any minus sign, a space after it and one pair of brackets do not count; the sign itself does
    [part("answer", "signed-number", "-7"), [["-7", right("-7")], ["−7", right("-7")], ["– 7", right("-7")], ["(−7)", right("-7")], ["( -7 )", right("-7")],
      ["7", wrong("7")], ["+7", wrong("7")], ["-8", wrong("-8")], ["-7.0", null], ["--7", null], ["-7/1", null], ["((-7))", null], ["-", null], ["", null]]],
    [part("answer", "signed-number", "12"), [["12", right("12")], ["+12", right("12")], ["(+12)", right("12")], ["-12", wrong("-12")], ["012", right("12")]]],
    [part("answer", "signed-number", "0"), [["0", right("0")], ["-0", right("0")], ["+0", right("0")]]],
    [part("answer", "signed-number", "-1200"), [["-1,200", right("-1200")], ["−1 200", right("-1200")], ["-1200", right("-1200")]]],
  ] as const)("reads each written form of %o", (p, rows) => {
    for (const [text, expected] of rows) expect([text, read(text, p)]).toEqual([text, expected]);
  });

  it("stores a fraction and an improper fraction only in its one canonical form", () => {
    const valid = (kind: AnswerPart["kind"], value: string) => answerPartProblem(part("answer", kind, value), kind) === null;
    for (const value of ["3/4", "2 1/3", "7", "0", "12 5/12"]) expect([value, valid("fraction", value)]).toEqual([value, true]);
    for (const value of ["6/8", "5/2", "2 2/4", "1 3/2", "3/1", "0/4", "0 1/2", "2 0/3", " 3/4", "3 /4", "1/0"]) expect([value, valid("fraction", value)]).toEqual([value, false]);
    for (const value of ["11/4", "7/2"]) expect([value, valid("improper-fraction", value)]).toEqual([value, true]);
    for (const value of ["22/8", "3/4", "2 3/4", "4/4", "4/1", "4"]) expect([value, valid("improper-fraction", value)]).toEqual([value, false]);
    for (const value of ["-7", "0", "7", "-120"]) expect([value, valid("signed-number", value)]).toEqual([value, true]);
    for (const value of ["+7", "-0", "07", "−7", "- 7", "(-7)", "-7.0", "-3/4", "99999999999999999"]) expect([value, valid("signed-number", value)]).toEqual([value, false]);
  });

  it("marks a signed number right in each way a child writes its sign, and wrong with the other sign", () => {
    fc.assert(fc.property(fc.integer({ min: -100_000, max: 100_000 }).filter((n) => n !== 0), fc.constantFrom("-", "−", "–", "- ", "− "), fc.boolean(), (n, minus, brackets) => {
      const key = part("answer", "signed-number", String(n));
      const written = n < 0 ? `${minus}${-n}` : String(n);
      expect(read(brackets ? `(${written})` : written, key)).toEqual({ value: String(n), result: "right" });
      expect(read(String(-n), key)).toEqual({ value: String(-n), result: "wrong" });
    }));
  });

  it("marks every accepted form of a fraction and an improper fraction as right with no note", () => {
    for (const p of [part("answer", "fraction", "2 1/3"), part("answer", "improper-fraction", "7/3")]) {
      for (const form of ANSWER_RULES[p.kind].acceptedForms(p)) expect([form, read(form, p)]).toEqual([form, { value: p.value, result: "right" }]);
    }
  });

  it("marks a fraction of the same value right and of another value wrong, and a right one in another form always has a note", () => {
    const fraction = fc.record({ top: fc.integer({ min: 0, max: 200 }), bottom: fc.integer({ min: 1, max: 60 }) });
    const simplest = ({ top, bottom }: { top: number; bottom: number }) => {
      const g = gcd(top, bottom), [t, b] = [top / g, bottom / g];
      const whole = Math.floor(t / b), rest = t % b;
      return rest === 0 ? String(whole) : whole === 0 ? `${rest}/${b}` : `${whole} ${rest}/${b}`;
    };
    fc.assert(fc.property(fraction, fraction, fc.boolean(), (key, written, mixed) => {
      const k = part("answer", "fraction", simplest(key));
      const whole = Math.floor(written.top / written.bottom);
      const text = mixed && whole > 0 ? `${whole} ${written.top - whole * written.bottom}/${written.bottom}` : `${written.top}/${written.bottom}`;
      const found = read(text, k);
      const same = key.top * written.bottom === written.top * key.bottom;
      expect(found?.result).toBe(same ? "right" : "wrong");
      if (same) expect(found?.note === undefined).toBe(text === k.value);
    }));
  });
});

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

describe("itemResult", () => {
  const division = (remainder: string) => [part("quotient", "whole-number", "4"), part("remainder", "whole-number", remainder)];
  const R: PartResult[] = ["right", "wrong", "blank", null];

  it("follows the quotient when the remainder is 0 and its area is blank", () => {
    for (const quotient of R) expect([quotient, itemResult(division("0"), [quotient, "blank"])]).toEqual([quotient, quotient]);
  });

  it.each([
    // remainder 0 written: as any other part
    [division("0"), ["right", "right"], "right"], [division("0"), ["right", "wrong"], "wrong"], [division("0"), ["wrong", "right"], "wrong"],
    [division("0"), [null, "right"], null], [division("0"), ["right", null], null],
    // a remainder other than 0 left blank is no answer
    [division("1"), ["right", "blank"], null], [division("1"), ["wrong", "blank"], "wrong"], [division("1"), ["blank", "blank"], "blank"],
    [division("1"), ["blank", "right"], null], [division("1"), ["right", "right"], "right"], [division("1"), ["right", "wrong"], "wrong"],
    [division("1"), [null, "wrong"], null],
    // a blank quotient never takes the place of a blank remainder 0 the other way round
    [division("0"), ["blank", "right"], null],
    // a chain of blanks
    [[part("blank-1", "whole-number", "3"), part("blank-2", "whole-number", "6"), part("blank-3", "whole-number", "9")], ["right", "wrong", "right"], "wrong"],
    [[part("blank-1", "whole-number", "3"), part("blank-2", "whole-number", "6"), part("blank-3", "whole-number", "0")], ["right", "right", "blank"], null],
    [[part("blank-1", "whole-number", "3"), part("blank-2", "whole-number", "6")], ["right", "right"], "right"],
    // the places of a number
    [[part("tens", "digit", "4"), part("ones", "digit", "0")], ["right", "blank"], null],
    // a length that is not the parts is no mark
    [division("0"), ["right"], null],
  ] as const)("marks %o with %o as %o", (parts, results, expected) => {
    expect(itemResult(parts, results)).toBe(expected);
  });
});

describe("canonicalPartOrder", () => {
  it.each([
    [["answer"], true], [["quotient", "remainder"], true], [["blank-1"], true], [["blank-1", "blank-2", "blank-3"], true],
    [["tens", "ones"], true], [["hundreds", "tens", "ones"], true], [["thousands", "hundreds", "tens", "ones"], true],
    [["remainder", "quotient"], false], [["quotient"], false], [["blank-2", "blank-1"], false], [["blank-1", "blank-3"], false],
    [["ones", "tens"], false], [["hundreds", "ones"], false], [["thousands", "hundreds"], false], [["answer", "answer"], false], [[], false],
  ] as const)("%o is %o", (names, expected) => expect(canonicalPartOrder(names)).toBe(expected));
});

describe("algebra answer boxes", () => {
  it("marks collected terms and monomial factors in any order", () => {
    expect(read("x × -3", part("answer", "simplified-expression", "-3x"))?.result).toBe("right");
    expect(read("2 - x × -3", part("answer", "simplified-expression", "3x+2"))?.result).toBe("right");
    const key = part("answer", "simplified-expression", "3/4xy - 2");
    expect(read("-2 + 3/4yx", key)?.result).toBe("right");
    expect(read("3yx/4 - 2", key)?.result).toBe("right");
    expect(read("y × 3/4 × x - 2", key)?.result).toBe("right");
    expect(read("y × x × 3/4 - 2", key)?.result).toBe("right");
    expect(read("y × 3 × 4x - 2", key)).toBeNull();
    expect(read("3/4yx/4 - 2", key)).toBeNull();
    expect(read("-2 + 3/4 y × x", key)?.result).toBe("right");
    expect(read("6/8yx - 2", key)).toEqual({ result: "right", value: "6/8yx - 2", note: "reduce" });
    expect(read("1/4xy + 1/2xy - 2", key)?.result).toBe("wrong");
    expect(read("3/4xy + 2", key)?.result).toBe("wrong");
    expect(read("3/0xy - 2", key)).toBeNull();
  });

  it("reads primitive bracket factors in either order and preserves their powers", () => {
    const ordered = part("answer", "simplified-expression", "x(x-3)(x+2)");
    expect(read("x (2+x) × (x-3)", ordered)?.result).toBe("right");
    expect(read("−x(3-x)(2+x)", ordered)?.result).toBe("right");
    expect(read("x^3-x^2-6x", ordered)?.result).toBe("wrong");
    expect(read("x(x-3)^2", ordered)?.result).toBe("wrong");
    const square = part("answer", "simplified-expression", "2(x+1)^2");
    expect(read("2(x+1)(1+x)", square)?.result).toBe("right");
    expect(read("(2x+2)(x+1)", square)?.result).toBe("wrong");
  });

  it.each([
    ["(x)(x-2)(x+1)", "x(x-2)(x+1)"],
    ["(x-2)x(x+1)", "x(x-2)(x+1)"],
    ["(x+1)^2·2", "2(x+1)^2"],
    ["x·x(x+1)", "x^2(x+1)"],
    ["(2x)^2(x+1)", "4x^2(x+1)"],
    ["(x-2) × -x × (x+1)", "-x(x-2)(x+1)"],
    ["x(x-2)×-(x+1)", "-x(x-2)(x+1)"],
    ["x(x-2)·+(x+1)", "x(x-2)(x+1)"],
    ["(x-1)×-(x+2)^2", "-(x-1)(x+2)^2"],
    ["(3)(x+1)", "3(x+1)"],
  ])("accepts %s for the factored key %s", (text, key) => {
    expect(read(text, part("answer", "simplified-expression", key))?.result).toBe("right");
  });

  it("marks the complete non-monic factorization with the approved fraction note", () => {
    const key = part("answer", "simplified-expression", "2(3x-y)(2x+y)");
    expect(read("(y+2x)(−y+3x) × 2", key)?.result).toBe("right");
    for (const value of [
      "2(6/2x-y)(2x+y)",
      "(4/2)(2x+y)(3x-y)",
      "4/2 × (3x-y) × (2x+y)",
      "(y+2x) × (3x-y) × 6⁄3",
    ]) {
      expect(read(value, key)).toEqual({ result: "right", value, note: "reduce" });
    }
    expect(read("2(6x²+xy-y²)", key)?.result).toBe("wrong");
    expect(read("2(3x-y)(x+x+y)", key)?.result).toBe("wrong");
    expect(read("(6x-2y)(2x+y)", key)?.result).toBe("wrong");
    expect(read("2(6/2x+y)(2x+y)", key)?.result).toBe("wrong");
    expect(read("6/2 × (3x-y) × (2x+y)", key)?.result).toBe("wrong");
    expect(read("4/0 × (3x-y) × (2x+y)", key)).toBeNull();
  });

  it("does not read addition or subtraction as factor separators", () => {
    const key = part("answer", "simplified-expression", "x(x-2)(x+1)");
    expect(read("(x-2)+x(x+1)", key)).toBeNull();
    expect(read("x(x-2)-(x+1)", key)).toBeNull();
    expect(read("x(x-2)×--(x+1)", key)).toBeNull();
  });

  it("reads fourth powers in collected polynomials", () => {
    const key = part("answer", "simplified-expression", "x^4-3x^2+2");
    expect(read("2 + x^4 - 3x²", key)?.result).toBe("right");
    expect(read("x⁴ - 3x^3 + 2", key)?.result).toBe("wrong");
  });

  it("reads powers through six in a collected identity answer", () => {
    const key = part("answer", "simplified-expression", "a^6-4b^4");
    expect(read("-4b⁴+a⁶", key)?.result).toBe("right");
    expect(read("a⁵-4b⁴", key)?.result).toBe("wrong");
  });

  it("reads exact fractional coordinates within an ordered pair", () => {
    const key = part("answer", "solution-pair", "(-1/2, 1 1/4)");
    expect(read("(-2/4, 5/4)", key)).toEqual({ result: "right", value: "(-1/2, 1 1/4)", note: "reduce" });
    expect(read("y = 5⁄4, x = −1/2", key)).toEqual({ result: "right", value: "(-1/2, 1 1/4)", note: "mixed" });
    expect(read("(5/4, -1/2)", key)?.result).toBe("wrong");
    expect(read("(-1/0, 5/4)", key)).toBeNull();
  });

  it.each([
    ["(2/4, 1)", "(1/2, 1)", "reduce"],
    ["(1/2, -6/3)", "(1/2, -2)", "whole"],
  ])("marks %s right for %s with a %s note", (text, key, note) => {
    expect(read(text, part("answer", "solution-pair", key))).toEqual({ result: "right", value: key, note });
  });

  it("compares decimal coordinates exactly", () => {
    const key = part("answer", "solution-pair", "(4/5, 2/5)");
    expect(read("(0.8, 0.4)", key)).toEqual({ result: "right", value: "(4/5, 2/5)" });
    expect(read("y = .400, x = +00.80", key)?.result).toBe("right");
    expect(read("(0.80000000000000001, 0.4)", key)?.result).toBe("wrong");
    expect(read("(0.4, 0.8)", key)?.result).toBe("wrong");
    expect(read("(8e-1, 0.4)", key)).toBeNull();
    expect(read("(− .5, 1.250)", { ...key, value: "(-1/2, 1 1/4)" })?.result).toBe("right");
    expect(read("(.5, 1.25)", { ...key, value: "(-1/2, 1 1/4)" })?.result).toBe("wrong");
    expect(read("(.5, 2/2)", { ...key, value: "(1/2, 1)" })).toMatchObject({ result: "right", note: "whole" });
  });

  it("reads a handwritten multi-digit exponent in a monomial", () => {
    const key = part("answer", "simplified-expression", "-6a^10b^9");
    expect(read("-6b⁹a¹⁰", key)?.result).toBe("right");
    expect(read("-6b⁹a¹", key)?.result).toBe("wrong");
  });

  it("keeps variable factors in the denominator of a monomial quotient", () => {
    const key = part("answer", "simplified-expression", "-3b^4/(5a^3)");
    expect(read("6b⁴/(−10a³)", key)).toMatchObject({ result: "right", note: "reduce" });
    expect(read("3b⁴/(−5a³)", key)?.result).toBe("right");
    expect(read("-3/5a^3b^4", key)?.result).toBe("wrong");
    expect(read("-3b^4x/(5a^3x)", key)?.result).toBe("wrong");
    expect(read("1÷0", key)).toBeNull();
  });

  it.each([
    ["3/a × b", "3/(ab)"],
    ["3/a * b", "3/(ab)"],
    ["1/a · b", "1/(ab)"],
  ])("does not extend the denominator across an explicit product in %s", (written, value) => {
    expect(read(written, part("answer", "simplified-expression", value))).toBeNull();
  });

  it("accepts an explicitly grouped denominator product", () => {
    const key = part("answer", "simplified-expression", "3b/(ac)");
    expect(read("3 × b/(a × c)", key)?.result).toBe("right");
    expect(read("(3b/ac)", key)?.result).toBe("right");
  });

  it("reads a fractional coefficient in brackets, as the powers of a monomial print it", () => {
    const key = part("answer", "simplified-expression", "-3/5x^2");
    for (const text of ["(-3/5)x^2", "(−3/5)x²", "-3/5x^2", "-(3/5)x^2"]) expect(read(text, key)?.result).toBe("right");
    expect(read("(3/5)x^2", key)?.result).toBe("wrong");
    expect(read("(-3/5)x^3", key)?.result).toBe("wrong");
    const sum = part("answer", "simplified-expression", "4/9a^4-3/5x^2");
    expect(read("(4/9)a^4+(-3/5)x^2", sum)?.result).toBe("right");
    expect(read("(4/9)a^4-(3/5)x^2", sum)?.result).toBe("right");
    expect(read("(4/9)a^4+(3/5)x^2", sum)?.result).toBe("wrong");
  });

  it("reads any superscript power outside a bracket in a factored product", () => {
    const key = part("answer", "simplified-expression", "3x^4(2x+3)");
    for (const text of ["3 x⁴(2x+3)", "3x⁴ × (2x+3)", "(2x+3) × 3x⁴", "3x^4(2x+3)"]) expect(read(text, key)?.result).toBe("right");
    expect(read("3x⁵(2x+3)", key)?.result).toBe("wrong");
    expect(read("3x³(2x+3)", key)?.result).toBe("wrong");
  });

  it("reads a signed, bracketed or multiplied monomial quotient", () => {
    const key = part("answer", "simplified-expression", "-3b^4/(5a^3)");
    for (const text of ["-(3b^4)/(5a^3)", "-(3b^4/(5a^3))", "-3×b^4/(5×a^3)", "(−3b⁴)/(5a³)", "-3·b^4/(5·a^3)", "3b^4/-(5a^3)"]) {
      expect(read(text, key)?.result).toBe("right");
    }
    expect(read("-3×b^4/(5×a^2)", key)?.result).toBe("wrong");
    expect(read("(3b^4/(5a^3))", key)?.result).toBe("wrong");
    expect(read("-(3b^4)/(5a^3", key)).toBeNull();
  });

  it("requires the common factor and accepts reordered factors or terms", () => {
    const key = part("answer", "simplified-expression", "4(x+3)");
    for (const text of ["4(3+x)", "(x+3) × 4", "-4(-x-3)"]) expect(read(text, key)?.result).toBe("right");
    expect(read("4(2/2x+3)", key)).toMatchObject({ result: "right", note: "reduce" });
    expect(read("2(2x+6)", key)?.result).toBe("wrong");
    expect(read("4x+12", key)?.result).toBe("wrong");
    const variable = part("answer", "simplified-expression", "3x(x+2)");
    expect(read("(2+x) × 3x", variable)?.result).toBe("right");
    expect(read("3(x^2+2x)", variable)?.result).toBe("wrong");
    const power = part("answer", "simplified-expression", "3x^4(2x+3)");
    expect(read("(3+2x) × 3x⁴", power)?.result).toBe("right");
    expect(read("-3x^4(-2x-3)", power)?.result).toBe("right");
    expect(read("3x^3(2x^2+3x)", power)?.result).toBe("wrong");
    expect(read("6x^5+9x^4", power)?.result).toBe("wrong");
  });

  it.each([
    ["(2x+3)+3x^4", "3x^4(2x+3)"],
    ["(-2x-3)-3x^4", "3x^4(2x+3)"],
    ["(x-1)-x", "x(-x+1)"],
  ])("does not treat an additive sign after a bracket as multiplication in %s", (written, value) => {
    expect(read(written, part("answer", "simplified-expression", value))).toBeNull();
  });

  it("accepts a trailing unsigned factor or an explicit signed product", () => {
    const key = part("answer", "simplified-expression", "3x^4(2x+3)");
    expect(read("(2x+3)3x^4", key)?.result).toBe("right");
    expect(read("(-2x-3) × -3x^4", key)?.result).toBe("right");
  });

  it("accepts a common numeric denominator or the equivalent distributed coefficients", () => {
    const key = part("answer", "simplified-expression", "(a-b)/3");
    for (const text of ["(a-b)⁄3", "a/3-b/3", "-(b-a)/3"]) expect(read(text, key)?.result).toBe("right");
    expect(read("(2a-2b)/6", key)).toMatchObject({ result: "right", note: "reduce" });
    expect(read("(a+b)/3", key)?.result).toBe("wrong");
    expect(read("(a-b)/0", key)).toBeNull();
    expect(read("x = (a-b)/3", { ...key, name: "x" })?.result).toBe("right");
  });

  it("reads the optional label in the box for x", () => {
    const key = part("x", "signed-number", "-3");
    expect(read("x = −3", key)).toEqual({ result: "right", value: "-3" });
    expect(read("y = -3", key)).toBeNull();
    expect(read("x=-3", { ...key, name: "answer" })).toBeNull();
  });

  it("honours coordinate order and reads named solutions in either order", () => {
    const key = part("answer", "solution-pair", "(3, -2)");
    for (const text of ["(3, −2)", "x = 3, y = -2", "y=-2, x=3"]) expect(read(text, key)?.result).toBe("right");
    expect(read("(-2, 3)", key)?.result).toBe("wrong");
    expect(read("x=3, x=-2", key)).toBeNull();
  });
});

describe("upper-level exact answers", () => {
  it("reads equivalent solution sets, including the plus-or-minus form", () => {
    const halves = part("answer", "quadratic-solutions", "-1/2, 1/2");
    expect(read("x = ±2⁄4", halves)).toMatchObject({ result: "right", note: "reduce" });
    expect(read("±1/2", halves)?.result).toBe("right");
    expect(read("x = 1/2 or x = -1/2", halves)?.result).toBe("right");
    expect(read("1/2", halves)?.result).toBe("wrong");
    expect(read("1/0", halves)).toBeNull();
    const key = part("answer", "quadratic-solutions", "-1, 5");
    for (const text of ["5, -1", "2 ± 3", "x=5 or x=-1"]) expect(read(text, key)?.result).toBe("right");
    expect(read("5", key)?.result).toBe("wrong");
    expect(read("5,, -1", key)).toBeNull();
  });
  it("marks exact conjugate roots in a single answer", () => {
    const key = part("answer", "quadratic-solutions", "(5±√33)/2");
    for (const text of ["x=(5±√33)/2", "(5+/-sqrt(33))/2", "(5+√33)/2 or (5−√33)/2", "(10±√132)/4"]) {
      expect(read(text, key)?.result).toBe("right");
    }
    for (const text of ["(5±√37)/2", "5±√33/2", "(5±√33)/3"]) expect(read(text, key)?.result).toBe("wrong");
    for (const text of ["(5+√33)/2", "(5+√33)/2,(5+√33)/2", "(5±√33)/0", "5.37,-0.37"]) {
      expect(read(text, key)).toBeNull();
    }
    const integerCenter = part("answer", "quadratic-solutions", "2±√6");
    expect(read("(4±√24)/2", integerCenter)?.result).toBe("right");
    expect(read("(5±√33)/2", part("answer", "quadratic-solutions", "-1, 5"))).toBeNull();
  });
  it("reads the real and imaginary parts in either order", () => {
    const key = part("answer", "complex-number", "2-3i");
    expect(read("-3i + 2", key)?.result).toBe("right");
    expect(read("3i + 2", key)?.result).toBe("wrong");
    expect(read("2i+3i", key)).toBeNull();
  });
  it("preserves the strictness and direction of an inequality", () => {
    const key = part("answer", "linear-inequality", "x<=-3");
    expect(read("-3 ≥ x", key)?.result).toBe("right");
    expect(read("-3 > x", key)?.result).toBe("wrong");
  });
  it("marks an inequality with a whole or fractional endpoint, in either order, and keeps the sign and strictness", () => {
    const key = part("answer", "linear-inequality", "x<=3/2");
    expect(answerPartProblem(key, key.kind)).toBeNull();
    for (const written of ["x ≤ 3/2", "x<=3/2", "3/2 ≥ x", "x ≤ 3⁄2"]) expect([written, read(written, key)]).toEqual([written, { result: "right", value: "x<=3/2" }]);
    for (const written of ["x ≥ 3/2", "x < 3/2", "3/2 ≤ x", "x ≤ 2/3", "x ≤ -3/2"]) expect([written, read(written, key)?.result]).toEqual([written, "wrong"]);
    for (const written of ["x ≤ 1.5", "x ≤ 3/0", "x ≤ 3/", "3/2", "x ≤ 1 1/"]) expect([written, read(written, key)]).toEqual([written, null]);
    expect(read("x > -7/3", part("answer", "linear-inequality", "x>-7/3"))?.result).toBe("right");
    expect(answerPartProblem(part("answer", "linear-inequality", "x<=6/4"), "linear-inequality")).not.toBeNull();
    expect(answerPartProblem(part("answer", "linear-inequality", "x<=1 1/2"), "linear-inequality")).not.toBeNull();
  });
  it("marks an endpoint in another form of the same value right, with the note that says what to change", () => {
    const fractional = part("answer", "linear-inequality", "x<=3/2");
    expect(read("x ≤ 6/4", fractional)).toEqual({ result: "right", value: "x<=3/2", note: "reduce" });
    expect(read("3/2 ≥ x", fractional)).toEqual({ result: "right", value: "x<=3/2" });
    expect(read("x ≤ 1 1/2", fractional)).toEqual({ result: "right", value: "x<=3/2", note: "mixed" });
    expect(read("x ≤ 1 2/4", fractional)).toEqual({ result: "right", value: "x<=3/2", note: "mixed" });
    expect(read("x ≤ 1 1/3", fractional)?.result).toBe("wrong");
    expect(read("1 1/2 ≥ x", fractional)).toEqual({ result: "right", value: "x<=3/2", note: "mixed" });
    const negative = part("answer", "linear-inequality", "x>-7/3");
    expect(read("x > -14/6", negative)).toEqual({ result: "right", value: "x>-7/3", note: "reduce" });
    expect(read("x > −2 1/3", negative)).toEqual({ result: "right", value: "x>-7/3", note: "mixed" });
    expect(read("x > 2 1/3", negative)?.result).toBe("wrong");
    const whole = part("answer", "linear-inequality", "x<=2");
    expect(read("x ≤ 6/3", whole)).toEqual({ result: "right", value: "x<=2", note: "whole" });
    expect(read("x ≤ 2", whole)).toEqual({ result: "right", value: "x<=2" });
  });
  it("keeps the canonical text of a whole endpoint, so stored books do not change", () => {
    const key = part("answer", "linear-inequality", "x<=0");
    for (const written of ["x ≤ 0", "x ≤ -0", "x ≤ +0", "0 ≥ x"]) expect([written, read(written, key)]).toEqual([written, { result: "right", value: "x<=0" }]);
    expect(read("x ≥ +3", part("answer", "linear-inequality", "x>=3"))).toEqual({ result: "right", value: "x>=3" });
  });
  it("reads every growth-base endpoint of the authored range, whole or fractional, with all four comparisons", () => {
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    let fractional = 0;
    for (const exponent of [2, 3, 4, 5, 6]) for (let coefficient = 1; coefficient <= 4; coefficient++) for (let constant = -4; constant <= 4; constant++) {
      const top = exponent - constant, divisor = gcd(Math.abs(top), coefficient) || 1;
      const endpoint = coefficient / divisor === 1 ? String(top / divisor) : `${top / divisor}/${coefficient / divisor}`;
      if (endpoint.includes("/")) fractional++;
      for (const [sign, flipped] of [["<", ">"], ["<=", ">="], [">", "<"], [">=", "<="]]) {
        const key = part("answer", "linear-inequality", `x${sign}${endpoint}`);
        expect(answerPartProblem(key, key.kind)).toBeNull();
        expect(read(`x ${sign} ${top}/${coefficient}`, key)?.result).toBe("right");
        expect(read(`${endpoint} ${flipped} x`, key)?.result).toBe("right");
        expect(read(`x ${flipped} ${endpoint}`, key)?.result).toBe("wrong");
      }
    }
    expect(fractional).toBeGreaterThan(0);
  });
  it("checks radical simplification when the question requires it", () => {
    const rational = part("answer", "radical", "3/2");
    expect(read("√9/2", rational)).toMatchObject({ result: "right", note: "simplify" });
    expect(read("√9/2", { ...rational, kind: "simplest-radical" })?.result).toBe("wrong");
    expect(read("3/2", { ...rational, kind: "simplest-radical" })?.result).toBe("right");
    const key = part("answer", "radical", "2sqrt(3)");
    expect(read("√12", key)).toMatchObject({ result: "right", note: "simplify" });
    expect(read("√12", { ...key, kind: "simplest-radical" })?.result).toBe("wrong");
    expect(read("2√3", key)?.result).toBe("right");
    expect(read("√13", key)?.result).toBe("wrong");
  });
});
