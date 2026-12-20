export const MIXTURE_TOTAL_FORMS = ["combined", "comparison", "copies"] as const;
export type MixtureTotalForm = typeof MIXTURE_TOTAL_FORMS[number];
type Mix = "B" | "C";

const mass = "([1-9][0-9]{0,2})";
const massFits = (value: number) => Number.isInteger(value) && value > 0 && value <= 999;

export function describeMixtureTotal(form: MixtureTotalForm, mix: Mix, first: number, other: number): string | null {
  if (form === "combined") {
    const total = first + other;
    return massFits(total) ? `${mix === "B" ? "Mixes " : ""}A and ${mix} together weigh ${total} g.` : null;
  }
  if (form === "copies") {
    const total = 2 * other;
    return massFits(total) ? `Two copies of ${mix === "B" ? "mix B" : "C"} weigh ${total} g${mix === "B" ? " altogether" : ""}.` : null;
  }
  const change = other - first;
  const direction = change > 0 ? "more" : "less";
  return massFits(Math.abs(change))
    ? `${mix === "B" ? "Mix B" : "C"} weighs ${Math.abs(change)} g ${direction} than ${mix === "B" ? "mix A" : "A"}.`
    : null;
}

export function recoverMixtureTotal(text: string, mix: Mix, first: number): { form: MixtureTotalForm; weight: number } | null {
  const combined = new RegExp(String.raw`^(?:Mixes )?A and ${mix} together weigh ${mass} g\.$`).exec(text);
  const copies = new RegExp(String.raw`^Two copies of (?:mix )?${mix} weigh ${mass} g(?: altogether)?\.$`).exec(text);
  const compared = new RegExp(String.raw`^(?:Mix )?${mix} weighs ${mass} g (more|less) than (?:mix )?A\.$`).exec(text);
  const weight = combined ? Number(combined[1]) - first
    : copies ? Number(copies[1]) / 2
    : compared ? first + Number(compared[1]) * (compared[2] === "more" ? 1 : -1) : 0;
  return massFits(weight) ? { form: combined ? "combined" : copies ? "copies" : "comparison", weight } : null;
}

type MixtureRow = [first: number, second: number, weight: number];
const name = String.raw`([a-z]+(?: [a-z]+){0,2})`;
const opening = String.raw`^Mix A has ([2-9]) ${name} and ([1-9]) (?:of the )?${name}\. It weighs ${mass} g\. Mix B has `;
const task = String.raw`\. (.+?) (?:Write an equation for each mix\. )?Find the weight of each kind in grams\.$`;
const printedPair = new RegExp(opening + String.raw`([1-9]) of the \2 and ([1-9]) of the \4` + task);
const printedPairOrdered = new RegExp(opening + String.raw`([1-9]) and ([1-9]) respectively` + task);

export function readPairedMixtures(prompt: string): { names: [string, string]; rows: [MixtureRow, MixtureRow] } | null {
  const printed = printedPair.exec(prompt) ?? printedPairOrdered.exec(prompt);
  if (!printed) return null;
  const [, a, first, b, second, massA, c, d, tail] = printed;
  const initial = Number(massA);
  const recover = recoverMixtureTotal(tail, "B", initial);
  if (!recover || first === second || a === c || b === d || Number(a) * Number(d) === Number(b) * Number(c)) return null;
  if (recover.form === "copies" && Math.max(Number(c), Number(d)) > 6) return null;
  return { names: [first, second], rows: [[Number(a), Number(b), initial], [Number(c), Number(d), recover.weight]] };
}
