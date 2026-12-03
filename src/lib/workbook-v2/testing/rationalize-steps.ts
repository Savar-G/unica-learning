import type { Answer, Step } from "../contract";

// Every factor in these rationalization steps is positive. Equal squares therefore
// prove equal values, including answers written with a rational denominator.
function squared(term: string): [number, number] | null {
  const m = /^(?:(\d{1,3})?sqrt\(([1-9]\d?)\)|(\d{1,3}))(?:\/([1-9]\d?))?$/.exec(
    term.replace(/√(\d+)/, "sqrt($1)"),
  );
  if (!m) return null;
  return [Number(m[3] ?? m[1] ?? 1) ** 2 * Number(m[2] ?? 1), Number(m[4] ?? 1) ** 2];
}
export function rationalizeSteps(steps: readonly Step[], answer: Answer): string | null {
  const first = /^sqrt\(([2357])\) × sqrt\(\1\) = \1$/.exec(steps[0]?.text ?? "");
  const second = /^(\S+) × sqrt\(([2357])\) \/ (\d{1,2}) = (\S+)$/.exec(steps[1]?.text ?? "");
  if (
    !first ||
    !second ||
    steps.length !== 3 ||
    steps.some((s) => s.marks.length) ||
    first[1] !== second[2] ||
    second[4] !== answer.parts[0]?.value
  )
    return "show how the root leaves the denominator";
  const numerator = squared(second[1]),
    result = squared(second[4]);
  if (!numerator || !result || Number(second[3]) === 0) return "unreadable radical quotient";
  return numerator[0] * Number(second[2]) * result[1] === numerator[1] * Number(second[3]) ** 2 * result[0]
    ? null
    : "rationalization changed the value";
}
