import fc from "fast-check";
import { NAMED_FUNCTIONS, SIGNS, type Notation } from "../notation";

const num = (text: string) => ({ kind: "num", text }) as const;
const x = { kind: "var", name: "x" } as const;

/**
 * Notation of every kind that the reader takes, nested to `depth`: a sign, a function or any other node can stand in an
 * exponent, an index, a numerator or under a root. The reader refuses some (a fraction as the base of a power).
 */
export const nested = (depth: number): fc.Arbitrary<Notation> => {
  const leaf: fc.Arbitrary<Notation> = fc.oneof(
    fc.stringMatching(/^\d{1,3}(\.\d)?$/).map(num),
    fc.constantFrom("x", "y", "f", "g", "A", "θ", "π").map((name): Notation => ({ kind: "var", name })),
    fc.constantFrom(...SIGNS).map((sign): Notation => ({ kind: "sign", sign })),
  );
  if (depth === 0) return leaf;
  const sub = nested(depth - 1);
  const digits = fc.stringMatching(/^\d{1,2}$/).map(num);
  const unit: fc.Arbitrary<Notation> = fc.oneof(leaf, sub.map((body): Notation => ({ kind: "group", body })), sub.map((body): Notation => ({ kind: "abs", body })), sub.map((radicand): Notation => ({ kind: "root", radicand, index: null })), fc.tuple(fc.constantFrom(...NAMED_FUNCTIONS, "f"), sub).map(([name, arg]): Notation => ({ kind: "apply", name, args: [arg] })));
  return fc.oneof(
    leaf,
    fc.array(sub, { minLength: 2, maxLength: 3 }).map((items): Notation => ({ kind: "row", items })),
    sub.map((body): Notation => ({ kind: "group", body })),
    { weight: 2, arbitrary: fc.tuple(sub, sub).map(([n, d]): Notation => ({ kind: "frac", form: "stacked", num: n, den: d })) },
    fc.tuple(unit, unit).map(([n, d]): Notation => ({ kind: "frac", form: "inline", num: n, den: d })),
    fc.tuple(digits, digits, digits).map(([whole, n, d]): Notation => ({ kind: "mixed", whole, num: n, den: d })),
    { weight: 3, arbitrary: fc.tuple(unit, sub).map(([base, exponent]): Notation => ({ kind: "power", base, exponent })) },
    sub.map((radicand): Notation => ({ kind: "root", radicand, index: null })),
    { weight: 3, arbitrary: fc.tuple(sub, sub).map(([radicand, index]): Notation => ({ kind: "root", radicand, index })) },
    sub.map((body): Notation => ({ kind: "abs", body })),
    fc.tuple(fc.constantFrom(...NAMED_FUNCTIONS, "f", "g"), fc.array(sub, { minLength: 1, maxLength: 2 })).map(([name, args]): Notation => ({ kind: "apply", name, args })),
    fc.tuple(sub, sub).map(([to, body]): Notation => ({ kind: "limit", variable: x, to, body })),
    fc.tuple(fc.option(fc.tuple(sub, sub), { nil: null }), sub).map(([bounds, body]): Notation => ({ kind: "integral", lower: bounds && bounds[0], upper: bounds && bounds[1], body, variable: { kind: "var", name: "t" } })),
  );
};
