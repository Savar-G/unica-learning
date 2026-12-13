import type { AuthoredExample } from "../bank/authored-example";
import type { BracketFace } from "../contract";
import { placesOf } from "../shapes/division";

const digitWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export function bracketSolution(face: BracketFace): AuthoredExample {
  const { inside: dividend, outside: divisor } = face;
  const places = placesOf(Number(dividend), Number(divisor));
  const last = places.at(-1)!;
  const quotient = places.map(({ times }) => times).join("");
  const result = face.above.length > 1 ? quotient + " R" + last.rest : quotient;
  const lines = places.map(({ part, times, rest, next }) => {
    const fit = times === 0 ? "Write zero in the quotient." : `${divisor} goes into ${part} ${digitWords[times]} times.`;
    const subtract = times === 0 ? "" : ` ${part} − ${Number(divisor) * times} leaves ${rest}.`;
    const bringDown = next === null ? "" : ` Bring down ${next}.`;
    return fit + subtract + bringDown;
  });
  const remainder = `The remainder is ${last.rest}.`;
  if (lines.length < 3) lines.push(remainder);
  else lines[lines.length - 1] += " " + remainder;
  return {
    equation: `${dividend} ÷ ${divisor} = ${result}`,
    explanation: lines.join(" "),
    bracketDivision: { dividend, divisor, result, lines },
  };
}
