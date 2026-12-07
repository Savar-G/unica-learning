import type { StepFeatures } from "@/lib/reference-method/types";

// A step of the method records in plain words, for the founders.
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number): string => NUMBER_WORDS[n] ?? String(n);
const digits = (n: number | null): string => (n === null ? "a missing" : `a ${word(n)}-digit`);
const OPS = { add: "addition", sub: "subtraction", mul: "multiplication", div: "division" } as const;
const FORMS = { horizontal: "on one line", vertical: "in columns", bracket: "in a division bracket" } as const;
const PLACES: Readonly<Record<string, string>> = {
  ones_to_tens: "into the tens",
  tens_to_hundreds: "into the hundreds",
  hundreds_to_thousands: "into the thousands",
  higher_place_carry: "out of the highest place",
  tens_to_ones: "from the tens",
  hundreds_to_tens: "from the hundreds",
  thousands_to_hundreds: "from the thousands",
  higher_place_borrow: "from a higher place",
  borrow_across_zero: "across a zero",
};

function list(parts: readonly string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

const digitWords = (n: number): string => `${word(n)} digit${n === 1 ? "" : "s"}`;

function numbersOf(step: StepFeatures): string {
  const shown = step.operand_digits ?? [];
  const sizes = [...new Set(shown)];
  if (shown.length > 2 && sizes.length === 1 && sizes[0] !== null) return `${word(shown.length)} ${word(sizes[0])}-digit numbers`;
  return list(shown.map((d) => `${digits(d)} number`));
}

export function describeStep(step: StepFeatures): string {
  if (step.parts) return `a linked pair: ${describeStep(step.parts[0])}, then ${describeStep(step.parts[1])}`;
  if (step.chain_step !== undefined) return `a number chain that counts on by ${word(step.chain_step)}, ${FORMS[step.form]}`;
  const op = step.operation ? OPS[step.operation] : "a question";
  const extras = [
    step.carries?.length ? `a carry ${list(step.carries.map((c) => PLACES[c] ?? c))}` : "",
    step.borrows?.length ? `a borrow ${list(step.borrows.map((b) => PLACES[b] ?? b))}` : "",
    step.remainder === undefined ? "" : step.remainder ? "a remainder" : "no remainder",
  ].filter(Boolean);
  const missing = step.expr_kind === "missing" ? ` (the printed result has ${step.result_digits === null || step.result_digits === undefined ? "no digits" : digitWords(step.result_digits)})` : "";
  const base = `${op} of ${numbersOf(step)} ${FORMS[step.form]}${missing}${extras.length > 0 ? `, with ${list(extras)}` : ""}`;
  return step.expr_kind === "word" ? `a word problem: ${base}` : base;
}

// What the founders look at first in a step.
export function highlightsOf(step: StepFeatures): string[] {
  const parts = step.parts ? [step, ...step.parts] : [step];
  const out = new Set<string>();
  for (const p of parts) {
    if (p.carries?.length) out.add("carrying");
    if (p.borrows?.length) out.add("borrowing");
    if (p.remainder) out.add("remainder");
    if (p.operation === "div" && p.form === "bracket") out.add("long_division");
    if (p.expr_kind === "missing") out.add("missing_number");
    if (p.expr_kind === "word") out.add("word_problem");
    if (p.chain_step !== undefined) out.add("chain");
  }
  if (step.parts) out.add("linked_pair");
  return [...out];
}
