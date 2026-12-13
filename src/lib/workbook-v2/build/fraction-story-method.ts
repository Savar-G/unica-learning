import { writtenFraction } from "../contract";
import { lcm } from "../shapes/fraction";

const denominators = ["", "", "halves", "thirds", "fourths", "fifths", "sixths", "sevenths",
  "eighths", "ninths", "tenths", "elevenths", "twelfths"];

export function fractionAdditionMethod(addends: readonly string[], steps: readonly string[]): string | undefined {
  const bottoms = addends.flatMap(term => writtenFraction(term)?.fraction?.bottom ?? []);
  if (bottoms.length !== addends.length || !bottoms.length) return undefined;
  const bottom = bottoms.reduce(lcm, 1);
  const rewrites = addends.filter((_, index) => bottoms[index] !== bottom);
  const target = denominators[bottom];
  const start = rewrites.length === 0 ? "The bottom numbers are the same."
    : rewrites.length === 1 && target ? `Rewrite ${rewrites[0]} as ${target}.`
    : `Use ${bottom} as the common bottom number.`;
  const reduce = steps.some(step => {
    const [left, right] = step.split(" = ");
    if (!right) return false;
    const from = writtenFraction(left)?.fraction?.bottom;
    const result = writtenFraction(right);
    return from !== undefined && result !== null && (result.fraction?.bottom ?? 1) < from;
  });
  const add = rewrites.length ? "Then add the top numbers" : "Add the top numbers";
  return start + " " + add + (reduce ? " and simplify." : ".");
}
