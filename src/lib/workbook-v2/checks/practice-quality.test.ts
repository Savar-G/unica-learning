import { describe, expect, it, test } from "vitest";
import { planBook } from "../build/build-book";
import { expressionFace } from "../shapes/fraction";
import { practiceProblems, similarPracticePrompts, type PracticeRule } from "./practice-quality";

describe("authored practice rules", () => {
  it.each<{ rule: PracticeRule; good: [string, string]; bad: [string, string] }>([
    { rule: "bounded-denominators", good: ["1/5 + 1/8", "13/40"], bad: ["1/11 + 1/12 - 1/12", "1/11"] },
    { rule: "bounded-denominators", good: ["0.5 × (-1/6)", "-1/12"], bad: ["0.3 × (-1/9)", "-1/30"] },
    { rule: "bounded-denominators", good: ["3/4 ÷ 2/3", "1 1/8"], bad: ["1/9 ÷ 1 3/10", "10/117"] },
    { rule: "negative-addends", good: ["(-5) + (-7)", "-12"], bad: ["5 + 7", "12"] },
    { rule: "nonzero-result", good: ["(-5) + 7", "2"], bad: ["(-5) + 5", "0"] },
    { rule: "fractional-result", good: ["3/4 + 1/2", "1 1/4"], bad: ["3/4 + 1/4", "1"] },
    { rule: "nontrivial-arithmetic", good: ["3/4 ÷ 1/8", "6"], bad: ["3/4 ÷ 3/4", "1"] },
    { rule: "nontrivial-arithmetic", good: ["(-2) × 3", "-6"], bad: ["(-1) × 3", "-3"] },
    { rule: "nontrivial-arithmetic", good: ["5 - (-1/3 + 2/3 - 2/5)", "5 1/15"], bad: ["5 - (-1/3 + 1/3 - 2/5)", "5 2/5"] },
    { rule: "nontrivial-arithmetic", good: ["3/4 - (-1/3 + 3/6 - 1/5)", "47/60"], bad: ["1/2 - (-1/3 + 3/6 - 1/2)", "5/6"] },
    { rule: "different-fraction-parts", good: ["3/4 - 2 1/4", "-1 1/2"], bad: ["3/4 - 2 3/4", "-2"] },
    { rule: "distinct-answer", good: ["(-5) + 9", "4"], bad: ["(-4) - (-2)", "-2"] },
    { rule: "distinct-answer", good: ["1/2 × 2/3", "1/3"], bad: ["0.5 × 1", "1/2"] },
  ])("accepts a compliant exercise and refuses a seeded violation of $rule", ({ rule, good, bad }) => {
    const problems = ([expression, value]: [string, string]) =>
      practiceProblems(expressionFace(expression), { parts: [{ name: "answer", kind: "fraction", value }] }, [rule]);
    expect(problems(good)).toEqual([]);
    expect(problems(bad)).toHaveLength(1);
  });

  it("refuses an over-cap authored pool and chooses a compliant question when available", () => {
    const check = (expressions: string[], practiceRules?: PracticeRule[]) => {
      const side = (id: string, values: string[]) => ({
        template: "book-working-math-6", instruction: "Add the fractions.",
        rows: [{ id, shape: "frac.expression", items: 1, limits: { expressions: values }, ...(practiceRules && { practiceRules }) }],
      });
      return planBook({
        snapshot: {
          format: 1, id: "practice", level: { id: "sample", name: "7" },
          topics: [{ id: "addition", code: "7-1", title: "Addition", sheets: ["lesson"] }],
          sheets: [{ id: "lesson", firstPage: 3, front: side("practice", expressions), back: side("review", ["1/5 + 1/9"]) }],
        },
        book: { bookId: "sample-book", childId: "sample-child", sheets: [{ sheetId: "lesson", attempt: 1, qr: { front: "front", back: "back" } }] },
      });
    };
    const stopped = check(["1/11 + 1/12"], ["bounded-denominators"]);
    expect(stopped.ok ? [] : stopped.problems).toEqual([expect.stringContaining("no enumerable questions meet the practice rules")]);
    const filtered = check(["1/11 + 1/12", "1/5 + 1/8"], ["bounded-denominators"]);
    if (!filtered.ok) throw new Error(filtered.problems.join("\n"));
    expect(filtered.items[0].answer.parts[0].value).toBe("13/40");
  });
});

it("detects adjacent identical and single-final-digit variants", () => {
  expect(similarPracticePrompts("(-8) + 11", "(-8) + 12")).toBe(true);
  expect(similarPracticePrompts("(-8) + 11", "(-8) + 11")).toBe(true);
  expect(similarPracticePrompts("(-8) + 11", "(-7) + 12")).toBe(false);
  expect(similarPracticePrompts("0.24", "0.54")).toBe(false);
});

test("Level 7 denominator limits include 60 and reject 61", () => {
  const prompt = (pieces: string) => ({ kind: "story" as const, tokens: [{ kind: "math" as const, pieces: [pieces] }], blank: "answer" });
  const answer = (value: string) => ({ parts: [{ name: "answer", kind: "fraction" as const, value }] });
  const rules = ["bounded-denominators", "level-seven-answer"] as const;
  expect(practiceProblems(prompt("1/12 + 1/15"), answer("3/20"), rules)).toEqual([]);
  expect(practiceProblems(prompt("1/60"), answer("1/60"), rules)).toEqual([]);
  expect(practiceProblems(prompt("1/61"), answer("1/60"), rules)).toHaveLength(1);
  expect(practiceProblems(prompt("1/60"), answer("1/61"), rules)).toHaveLength(1);
  expect(practiceProblems(prompt("(x + 4)/61"), answer("x/2"), rules)).toHaveLength(1);
  expect(practiceProblems(prompt("x/12 + x/25"), answer("x/3"), rules)).toHaveLength(1);
  expect(practiceProblems(prompt("1/12 + 1/15"), answer("9/60"), rules)).toHaveLength(1);
  expect(practiceProblems(prompt("0.125"), answer("1/8"), rules)).toEqual([]);
  expect(practiceProblems(prompt("0.1250"), answer("1/8"), rules)).toHaveLength(2);
});

test("mixed linear equations include reduced decimal coefficients in the common denominator", () => {
  const answer = { parts: [{ name: "x", kind: "fraction" as const, value: "2" }] };
  const problems = (equation: string) => practiceProblems(expressionFace(equation), answer, ["bounded-denominators"]);
  expect(problems("0.1x - x/9 = 1")).toHaveLength(1);
  expect(problems("0.3x - x/7 = 8")).toHaveLength(1);
  expect(problems("0.6x - x/12 = 8")).toEqual([]);
  expect(problems("0.5x + x/3 = 2")).toEqual([]);
  expect(problems("0.25x + 0.125 = 1")).toEqual([]);
});

test("positive coefficient practice permits an implicit one and filters negative or zero coefficients", () => {
  const check = (value: string) => practiceProblems(expressionFace("8x - 7x"),
    { parts: [{ name: "answer", kind: "simplified-expression", value }] }, ["positive-coefficient-result"]);
  expect(check("x")).toEqual([]);
  expect(check("7x")).toEqual([]);
  expect(check("-x")).toHaveLength(1);
  expect(check("0")).toHaveLength(1);
  expect(check("2x+1")).toHaveLength(1);
});

test("an exact mixed divisor is different from dividing by one", () => {
  const answer = { parts: [{ name: "answer", kind: "fraction" as const, value: "2" }] };
  expect(practiceProblems(expressionFace("2 ÷ 1"), answer, ["nontrivial-division"])).toEqual(["divide by a non-unit value"]);
  expect(practiceProblems(expressionFace("3 ÷ 1 1/2"), answer, ["nontrivial-division"])).toEqual([]);
});
