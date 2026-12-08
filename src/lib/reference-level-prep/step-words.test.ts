import { describe, expect, it } from "vitest";
import type { StepFeatures } from "@/lib/reference-method/types";
import { describeStep, highlightsOf } from "./step-words";

const mul: StepFeatures = { expr_kind: "arith", form: "vertical", operation: "mul", operand_digits: [2, 1], carries: ["ones_to_tens", "tens_to_hundreds"] };

describe("describeStep and highlightsOf", () => {
  it.each<[StepFeatures, string, string[]]>([
    [mul, "multiplication of a two-digit number and a one-digit number in columns, with a carry into the tens and into the hundreds", ["carrying"]],
    [{ expr_kind: "arith", form: "bracket", operation: "div", operand_digits: [3, 1], remainder: true }, "division of a three-digit number and a one-digit number in a division bracket, with a remainder", ["remainder", "long_division"]],
    [{ expr_kind: "arith", form: "horizontal", operation: "add", operand_digits: [1, 1, 1, 1, 1] }, "addition of five one-digit numbers on one line", []],
    [{ expr_kind: "arith", form: "vertical", operation: "sub", operand_digits: [3, 2], borrows: ["hundreds_to_tens"] }, "subtraction of a three-digit number and a two-digit number in columns, with a borrow from the hundreds", ["borrowing"]],
    [{ expr_kind: "missing", form: "horizontal", operation: "mul", operand_digits: [1, null], result_digits: 2 }, "multiplication of a one-digit number and a missing number on one line (the printed result has two digits)", ["missing_number"]],
    [{ expr_kind: "chain", form: "horizontal", chain_step: 6 }, "a number chain that counts on by six, on one line", ["chain"]],
    [{ ...mul, expr_kind: "word", form: "horizontal" }, "a word problem: multiplication of a two-digit number and a one-digit number on one line, with a carry into the tens and into the hundreds", ["carrying", "word_problem"]],
    [{ expr_kind: "linked", form: "horizontal", parts: [{ expr_kind: "missing", form: "horizontal", operation: "mul", operand_digits: [1, null], result_digits: 1 }, { expr_kind: "arith", form: "horizontal", operation: "div", operand_digits: [1, 1], remainder: false }] }, "a linked pair: multiplication of a one-digit number and a missing number on one line (the printed result has one digit), then division of a one-digit number and a one-digit number on one line, with no remainder", ["missing_number", "linked_pair"]],
  ])("describes %j", (step, words, highlights) => {
    expect(describeStep(step)).toBe(words);
    expect(highlightsOf(step)).toEqual(highlights);
  });
});
