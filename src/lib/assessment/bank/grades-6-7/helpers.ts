// External (Web SpeechSynthesis): mispronounces fractions as dates, times, math symbols, and isolated 'A' as 'uh', so spell out read-aloud text.
import type { Rng } from "../../rng";
import type { Template } from "../../types";

export const num = (n: number) => (n < 0 ? `−${fmt(-n)}` : fmt(n));
export const sayNum = (n: number) => (n < 0 ? `negative ${fmt(-n)}` : fmt(n));

export function fmt(n: number): string {
  const clean = Number(n.toFixed(6));
  if (!Number.isInteger(clean) || Math.abs(clean) < 10_000) return String(clean);
  return clean.toLocaleString("en-US");
}

export const typed = (n: number) => String(Number(n.toFixed(6)));

export const money = (n: number) => (Number.isInteger(n) ? `$${fmt(n)}` : `$${n.toFixed(2)}`);
export function sayMoney(n: number): string {
  const dollars = Math.floor(n + 1e-9);
  const cents = Math.round((n - dollars) * 100);
  const d = dollars === 1 ? "1 dollar" : `${fmt(dollars)} dollars`;
  if (cents === 0) return d;
  const c = cents === 1 ? "1 cent" : `${cents} cents`;
  return dollars === 0 ? c : `${d} and ${c}`;
}

export const frac = (n: number, d: number) => `${n}/${d}`;
export const sayFrac = (n: number, d: number) => `${n} over ${d}`;
export const mixed = (w: number, n: number, d: number) => `${w} ${n}/${d}`;
export const sayMixed = (w: number, n: number, d: number) => `${w} and ${n} over ${d}`;

export const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
export const lcm = (a: number, b: number) => (a * b) / gcd(a, b);

export function simplest(n: number, d: number): [number, number] {
  const g = gcd(n, d);
  return [n / g, d / g];
}
export function fracText(n: number, d: number): string {
  const [a, b] = simplest(n, d);
  return b === 1 ? String(a) : frac(a, b);
}
export function sayFracText(n: number, d: number): string {
  const [a, b] = simplest(n, d);
  return b === 1 ? String(a) : sayFrac(a, b);
}

export function distinct<T>(values: readonly T[], key: (v: T) => string = String): boolean {
  return new Set(values.map(key)).size === values.length;
}

export const distinctNumbers = (values: readonly number[]) => distinct(values, (v) => v.toFixed(6));

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
export function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ""}`;
}

const keepTogether = (text: string) => text.replace(/ ([+−×÷=<>]) /g, " $1 ");

export const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
export const sup = (n: number) => [...String(n)].map((d) => SUPERSCRIPT[Number(d)]).join("");

function speakMath(text: string): string {
  const clean = text.replace(/ /g, " ");
  if (/^\d+:\d+$/.test(clean)) return clean.replace(":", " to ");
  if (/^\(−?\d+, −?\d+\)$/.test(clean)) return `point ${clean.slice(1, -1).replace(/−/g, "negative ")}`;
  return clean
    .replace(/\b(\d+) (\d+)\/(\d+)/g, "$1 and $2 over $3")
    .replace(/(\d+)\/(\d+)/g, "$1 over $2")
    .replace(/\b(\d+)([a-z])\b/g, "$1 times $2")
    .replace(/(\d+)\(/g, "$1 times (")
    .replace(/ − /g, " minus ")
    .replace(/−(?=\d)/g, "negative ")
    .replace(/−(?=[a-z])/g, "negative ")
    .replace(/\+/g, " plus ")
    .replace(/×/g, " times ")
    .replace(/÷/g, " divided by ")
    .replace(/=/g, " equals ")
    .replace(/</g, " less than ")
    .replace(/>/g, " greater than ")
    .replace(/%/g, " percent")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]{2,}|[⁰¹⁴⁵⁶⁷⁸⁹]/g, (s) => ` to the power of ${[...s].map((c) => SUPERSCRIPT.indexOf(c)).join("")}`)
    .replace(/²/g, " squared")
    .replace(/³/g, " cubed")
    .replace(/\bcm\b/g, "centimetres")
    .replace(/\(/g, " open bracket ")
    .replace(/\)/g, " close bracket ")
    .replace(/\s+/g, " ").trim();
}

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

export function speakUpperMath(text: string): string {
  const exponentDigits = (digits: string) => [...digits].map(digit => SUPERSCRIPT.indexOf(digit)).join("");
  return speakMath(text
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)ᐟ([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g,
      (_, top: string, bottom: string) => ` to the power of ${exponentDigits(top)} over ${exponentDigits(bottom)}`)
    .replace(/\((\d+\/\d+)\)ᵗ/g, "$1 to the power of t")
    .replace(/ᵗ/g, " to the power of t")
    .replace(/log([₀₁₂₃₄₅₆₇₈₉]+)\(([^()]+)\)/g,
      (_, base: string, argument: string) => `log base ${[...base].map(digit => SUBSCRIPT.indexOf(digit)).join("")} of ${argument}`)
    .replace(/([a-z\d])√/g, "$1 times √")
    .replace(/√/g, " square root of ")
    .replace(/([fh])\(([^()]+)\)/g, " $1 of ($2)")
    .replace(/(\d+) ([fh] of)/g, "$1 times $2")
    .replace(/\bsin\b/g, "sine of")
    .replace(/θ/g, "theta")
    .replace(/\)\(/g, ") times (")
    .replace(/ \/ /g, " divided by "));
}

export function keepMathTogether<T extends Template>(template: T): T {
  return {
    ...template,
    fill(rng: Rng) {
      const f = template.fill(rng);
      return {
        ...f,
        prompt: keepTogether(f.prompt),
        answer: keepTogether(f.answer),
        wrong: f.wrong.map((w) => ({ ...w, value: keepTogether(w.value) })),
        ...(template.format === "choice" ? {
          say: Object.fromEntries([f.answer, ...f.wrong.map((w) => w.value)]
            .map((value) => [keepTogether(value), f.say?.[value] ?? speakMath(value)])),
        } : {}),
      };
    },
  };
}
