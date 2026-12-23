import { numbersIn } from "@/lib/maya-live-board";

export interface Asked { a: number; b: number; sign: string }
interface Written { kind: "carry" | "regroup" | "write"; n: number[]; places: number[]; again: boolean }

const VERB = /\b(carr(?:y|ied|ying)|regroup(?:ed|ing)?|wrote|write|writing|moved?(?=[^.,;]*\b(?:ones|tens|hundreds)\b)|put(?![^.,;]*\b(?:together|with)\b))\b/gi;
const CLAUSE_END = /[.,;!?]|\b(?:then|so|because|but|and(?! (?:up|over|down|across|back|right|into|onto|to|in)\b))\b/i;
const ON_TOP = /\b(?:on top|above|over|up)\b/i;
const FROM_ONES = /\bfrom (?:the )?ones\b/i;
const PLACE = /\b(?:(ten|hundred|thousand)s|(ten|hundred|thousand)(?:'s)? (?:place|column)|ones|units?|one(?:'s)? (?:place|column))\b/gi;
const WORTH: Record<string, number> = { ten: 10, hundred: 100, thousand: 1000 };

export function writings(text: string): Written[] {
  const verbs = [...text.matchAll(VERB)];
  const all: Written[] = [];
  verbs.forEach((x, i) => {
    const said = text.slice(x.index + x[0].length, verbs[i + 1]?.index).split(CLAUSE_END)[0];
    const kind = /^c/i.test(x[1]) || (/^[wp]/i.test(x[1]) && ON_TOP.test(said)) ? "carry" : /^[rm]/i.test(x[1]) ? "regroup" : "write";
    const places = [...(kind === "write" ? said : said.replace(FROM_ONES, "")).matchAll(PLACE)].map((y) => WORTH[(y[1] ?? y[2])?.toLowerCase()] ?? 1);
    const before = /^\s*(?:it|that)\b/i.test(said) ? all.at(-1) : undefined;
    all.push({ kind: before?.kind ?? kind, n: before?.n ?? numbersIn(said), places, again: !!before });
  });
  return all;
}

export function writtenTrue(all: readonly Written[], { a, b, sign }: Asked, answer: number): boolean {
  const ones = sign === "+" ? (a % 10) + (b % 10) : sign === "*" ? (a % 10) * (b % 10) : 0;
  const carries = (place: number) => (sign === "+" ? place > 1 && (a % place) + (b % place) >= place : place === 10 && ones >= 10);
  let digits = 0;
  return all.every(({ kind, n: [n, ...more], places }) => {
    if (more.length) return false;
    if (kind === "write") {
      const digit = (place: number) => answer >= place && Math.floor(answer / place) % 10 === n;
      return n === undefined || (places.length ? places.every(digit) : digit(10 ** digits++) || [answer, a, b].includes(n));
    }
    if (kind === "regroup" && sign === "-") return a % 10 < b % 10 && (n === undefined || (n === 1 && places.every((x) => x < 100)) || (n === 10 && places.every((x) => x === 1)));
    if (!(places.length ? places.every(carries) : [10, 100, 1000].some(carries))) return false;
    return n === undefined || n === (sign === "+" ? 1 : Math.floor(ones / 10)) || (n === 10 && !places.length && sign === "+" && carries(10));
  });
}
