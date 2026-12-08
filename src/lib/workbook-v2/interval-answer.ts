// Read the solution to a pair of integer-bound linear inequalities.
interface Bound {
  value: number;
  inclusive: boolean;
}
type Direction = "lower" | "upper";
interface Constraint {
  direction: Direction;
  bound: Bound;
}
const opposite = (direction: Direction): Direction => (direction === "lower" ? "upper" : "lower");
function constraint(text: string): Constraint | null {
  const direct = /^x\s*([<>]=?)\s*([+-]?\d{1,9})$/.exec(text);
  const reverse = /^([+-]?\d{1,9})\s*([<>]=?)\s*x$/.exec(text);
  if (!direct && !reverse) return null;
  const sign = direct?.[1] ?? reverse![2],
    value = Number(direct?.[2] ?? reverse![1]);
  const toward: Direction = sign[0] === ">" ? "lower" : "upper";
  return { direction: direct ? toward : opposite(toward), bound: { value, inclusive: sign.length === 2 } };
}
function compose(constraints: Constraint[]) {
  const bounds: Partial<Record<Direction, Bound>> = {};
  for (const { direction, bound } of constraints) {
    const prior = bounds[direction];
    if (!prior || (direction === "lower" ? bound.value > prior.value : bound.value < prior.value))
      bounds[direction] = bound;
    else if (prior.value === bound.value) prior.inclusive &&= bound.inclusive;
  }
  const { lower, upper } = bounds;
  const mark = (b: Bound) => (b.inclusive ? "<=" : "<");
  if (!upper && lower) return `x>${lower.inclusive ? "=" : ""}${lower.value}`;
  if (!lower && upper) return `x${mark(upper)}${upper.value}`;
  if (!lower || !upper) return null;
  if (lower.value > upper.value || (lower.value === upper.value && (!lower.inclusive || !upper.inclusive)))
    return "empty set";
  if (lower.value === upper.value) return `x=${lower.value}`;
  return `${lower.value}${mark(lower)}x${mark(upper)}${upper.value}`;
}
export function compoundInequality(text: string): string | null {
  const single = /^x\s*=\s*([+-]?\d{1,9})$/.exec(text);
  if (single) return `x=${Number(single[1])}`;
  if (/^(?:empty set|no solution|∅|\{\s*\})$/i.test(text)) return "empty set";
  const chained = /^([+-]?\d{1,9})\s*([<>]=?)\s*x\s*([<>]=?)\s*([+-]?\d{1,9})$/.exec(text);
  const parts = chained
    ? [`${chained[1]}${chained[2]}x`, `x${chained[3]}${chained[4]}`]
    : text.split(/\s+and\s+/i);
  if (parts.length !== 2 || (chained && chained[2][0] !== chained[3][0])) return null;
  const first = constraint(parts[0]),
    second = constraint(parts[1]);
  return first && second ? compose([first, second]) : null;
}
