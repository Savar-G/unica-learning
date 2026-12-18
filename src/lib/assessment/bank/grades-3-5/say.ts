// External (Web SpeechSynthesis): mispronounces fractions as dates, times, math symbols, and isolated 'A' as 'uh', so spell out read-aloud text.
import type { Template } from "../../types";
import { draw, wrong } from "../kit";
import type { MisconceptionId } from "../../misconceptions";
import type { Rng } from "../../rng";
import type { CodedWrong } from "../../types";

export const fmt = (n: number) => n.toLocaleString("en-CA");

export const dec = (units: number, places: number) => (units / 10 ** places).toFixed(places);

export const plain = (value: number) => String(Number(value.toFixed(6)));

const DENOMINATORS: Record<number, [string, string]> = {
  2: ["half", "halves"], 3: ["third", "thirds"], 4: ["fourth", "fourths"], 5: ["fifth", "fifths"], 6: ["sixth", "sixths"],
  7: ["seventh", "sevenths"], 8: ["eighth", "eighths"], 9: ["ninth", "ninths"], 10: ["tenth", "tenths"], 12: ["twelfth", "twelfths"],
  100: ["hundredth", "hundredths"], 1000: ["thousandth", "thousandths"],
};

export const frac = (n: number, d: number) => `${n}/${d}`;

export function sayFrac(n: number, d: number): string {
  const word = DENOMINATORS[d];
  if (!word) return `${n} out of ${d}`;
  return `${n} ${n === 1 ? word[0] : word[1]}`;
}

export const parts = (d: number) => DENOMINATORS[d]?.[1] ?? `parts out of ${d}`;

export const mixed = (whole: number, n: number, d: number) => `${whole} ${n}/${d}`;
export const sayMixed = (whole: number, n: number, d: number) => `${whole} and ${sayFrac(n, d)}`;

export const money = (cents: number) => `$${fmt(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
export const moneyAnswer = (cents: number) => (cents / 100).toFixed(2);
export function sayMoney(cents: number): string {
  const d = Math.floor(cents / 100), c = cents % 100;
  const dollars = `${fmt(d)} ${d === 1 ? "dollar" : "dollars"}`;
  if (c === 0) return dollars;
  const cs = `${c} ${c === 1 ? "cent" : "cents"}`;
  return d === 0 ? cs : `${dollars} and ${cs}`;
}

export const time = (h: number, m: number, half?: "a.m." | "p.m.") => `${h}:${String(m).padStart(2, "0")}${half ? ` ${half}` : ""}`;
export function sayTime(h: number, m: number, half?: "a.m." | "p.m."): string {
  const spoken = m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`;
  return half ? `${spoken} ${half === "a.m." ? "a m" : "p m"}` : spoken;
}

export function pickWrong(answer: string, candidates: readonly CodedWrong[], count = 3): CodedWrong[] | null {
  const seen = new Set([answer]);
  const out: CodedWrong[] = [];
  for (const c of candidates) {
    if (seen.has(c.value)) continue;
    seen.add(c.value);
    out.push(c);
    if (out.length === count) return out;
  }
  return null;
}

export function drawChoices<T>(
  rng: Rng,
  make: (rng: Rng) => T,
  build: (v: T) => { answer: string; candidates: CodedWrong[] },
  count = 3,
): { v: T; answer: string; wrong: CodedWrong[] } {
  const v = draw(rng, make, (x) => {
    const b = build(x);
    return pickWrong(b.answer, b.candidates, count) !== null;
  });
  const b = build(v);
  return { v, answer: b.answer, wrong: pickWrong(b.answer, b.candidates, count)! };
}

export function typedWrong(answer: number, candidates: readonly [number, MisconceptionId][]): CodedWrong[] {
  const seen = new Set([plain(answer)]);
  const out: CodedWrong[] = [];
  for (const [v, m] of candidates) {
    const key = plain(v);
    if (v < 0 || !Number.isFinite(v) || seen.has(key)) continue;
    seen.add(key);
    out.push(wrong(key, m));
  }
  return out;
}

const keepTogether = (text: string) => text.replace(/ ([+−×÷=]) /g, " $1 ");

function speakChoice(text: string): string {
  if (/^\d[\d,]*(?:, \d[\d,]*)+$/.test(text)) return text.split(", ").join(" then ");
  return text.replace(/ /g, " ")
    .replace(/\$(\d[\d,]*)\.(\d{1,2})\b/g, (_, d, c) => sayMoney(Number(d.replace(/,/g, "")) * 100 + Number(c.padEnd(2, "0"))))
    .replace(/\$(\d[\d,]*)\b/g, (_, d) => sayMoney(Number(d.replace(/,/g, "")) * 100))
    .replace(/\b(\d+):(\d{2})(?: (a\.m\.|p\.m\.))?/g, (_, h, m, half) => sayTime(Number(h), Number(m), half))
    .replace(/\b(\d+) (\d+)\/(\d+)\b/g, (_, w, n, d) => sayMixed(Number(w), Number(n), Number(d)))
    .replace(/\b(\d+)\/(\d+)\b/g, (_, n, d) => sayFrac(Number(n), Number(d)))
    .replace(/×/g, "times").replace(/÷/g, "divided by").replace(/\+/g, "plus")
    .replace(/−/g, "minus").replace(/=/g, "is the same as").replace(/\?/g, "the missing number")
    .replace(/%/g, " percent").replace(/\bcm\b/g, "centimetres").replace(/\bmL\b/g, "millilitres");
}

const choiceIdentity = (shown: string) => {
  const text = shown.replaceAll(",", "").replaceAll(" ", " ").trim();
  const f = text.match(/^(?:(\d+) )?(\d+)\/(\d+)$/);
  const number = f && Number(f[3]) > 0 ? Number(f[1] ?? 0) + Number(f[2]) / Number(f[3])
    : /^\$?\d+(?:\.\d+)?$/.test(text) ? Number(text.replace(/^\$/, "")) : NaN;
  return Number.isFinite(number) ? `number:${number.toPrecision(12)}` : `text:${shown}`;
};

export function keepOnOneLine<T extends Template>(template: T): T {
  return {
    ...template,
    fill(rng) {
      const f = template.fill(rng);
      const seen = new Set([choiceIdentity(f.answer)]);
      const wrong = template.format === "choice" ? f.wrong.filter((w) => {
        const key = choiceIdentity(w.value);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }) : f.wrong;
      const choices = [f.answer, ...wrong.map((w) => w.value)];
      return {
        ...f,
        prompt: keepTogether(f.prompt),
        answer: keepTogether(f.answer),
        wrong: wrong.map((w) => ({ ...w, value: keepTogether(w.value) })),
        ...(template.format === "choice" ? { say: Object.fromEntries(choices.map((c) => [keepTogether(c), f.say?.[c] ?? speakChoice(c)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) } : {}),
      };
    },
  };
}
