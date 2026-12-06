import type { Notation } from "../contract";

export type Powers = readonly (readonly [letter: string, exponent: number])[];
export interface Monomial { coefficient: number; powers: Powers }

export function readMonomial(text: string): Monomial | null {
  const found = /^(-?)([1-9][0-9]?)?((?:[a-z](?:\^[2-8])?)+)$/.exec(text);
  if (!found || found[2] === "1") return null;
  const [, sign, magnitude, variables] = found;
  const powers = [...variables.matchAll(/([a-z])(?:\^([2-8]))?/g)].map(([, letter, exponent]) =>
    [letter, Number(exponent ?? 1)] as const);
  if (powers.length > 3 || new Set(powers.map(([letter]) => letter)).size !== powers.length) return null;
  return { coefficient: (sign === "-" ? -1 : 1) * Number(magnitude ?? 1), powers };
}

export function writtenMonomial({ coefficient, powers }: Monomial): string {
  const magnitude = Math.abs(coefficient);
  const leading = (coefficient < 0 ? "-" : "") + (magnitude === 1 && powers.length > 0 ? "" : String(magnitude));
  return leading + powers.map(([letter, exponent]) => exponent === 1 ? letter : `${letter}^${exponent}`).join("");
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
export function monomialNotation({ coefficient, powers }: Monomial): Notation {
  const magnitude = Math.abs(coefficient);
  const letters = powers.map(([name, exponent]): Notation => {
    const base: Notation = { kind: "var", name };
    return exponent === 1 ? base : { kind: "power", base, exponent: number(exponent) };
  });
  const items: Notation[] = [
    ...(coefficient < 0 ? [{ kind: "sign" as const, sign: "−" as const }] : []),
    ...(magnitude === 1 && powers.length > 0 ? [] : [number(magnitude)]),
    ...letters,
  ];
  return items.length === 1 ? items[0] : { kind: "row", items };
}
