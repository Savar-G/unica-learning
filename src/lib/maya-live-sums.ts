import { numbersIn } from "@/lib/maya-live-board";

const UNIT_WORD = "(?:one|two|three|four|five|six|seven|eight|nine)";
const NUM = `(?:\\d[\\d,]*(?:\\.\\d+)?|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]${UNIT_WORD})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT_WORD})`;
const PART = `${NUM}(?: (?:ones?|tens?|hundreds?))?\\b`;
const SIGN = "(?:and|plus|\\+|minus|-|−|take away|times|×)";
const CHAIN = new RegExp(`(?<![\\d.,])\\b${PART}(?: ${SIGN} ${PART})+`, "gi");
const WORTH: Record<string, number> = { one: 1, ten: 10, hundred: 100 };
const SPOKEN = { "+": "plus", "-": "minus", "×": "times" } as const;

const LISTED = new RegExp(`\\b${PART},? $`, "i");
const PART_BEFORE = /(?:\b(?:plus|minus|times|take away|with)|[-+−×])(?: (?:the|a|an|your|my|that|this))? $|\b(?:carr\w+|extra|left ?over|regroup\w*|another)\b[^.?!:;]*$/i;
const PART_AFTER = /^,? (?:(?:plus|minus|times|take away|with)\b|[-+−×]|and (?:the|a|an|your|my|that|this|one|another)\b(?!(?:'s)? (?:is|makes|gives|equals)\b))|^[^.?!:;]{0,40}\b(?:carr\w+|extra|left ?over|regroup\w*|another)\b/i;

interface Part { n: number; unit: string | null }
const saidAs = ({ n, unit }: Part) => `${Number(n.toFixed(9))}${unit ? ` ${unit}${n === 1 ? "" : "s"}` : ""}`;
const signOf = (word: string): keyof typeof SPOKEN => (/and|plus|\+/i.test(word) ? "+" : /times|×/i.test(word) ? "×" : "-");

function partOf(text: string): Part | null {
  const [, number, unit] = new RegExp(`^(${NUM})(?: (one|ten|hundred)s?)?$`, "i").exec(text.trim()) ?? [];
  const values = number ? numbersIn(number) : [];
  return values.length === 1 ? { n: values[0], unit: unit?.toLowerCase() ?? null } : null;
}

export function sumsIn(sentence: string): string[] {
  return [...new Set([...sentence.matchAll(CHAIN)].flatMap(({ 0: chain, index }) => {
    const signs = [...chain.matchAll(new RegExp(` (${SIGN}) `, "gi"))].map((x) => signOf(x[1]));
    if (LISTED.test(sentence.slice(0, index)) && / and /i.test(chain) || PART_BEFORE.test(sentence.slice(0, index)) || PART_AFTER.test(sentence.slice(index + chain.length))) return [];
    const parts = chain.split(new RegExp(` ${SIGN} `, "i")).map(partOf);
    if (parts.some((x) => !x) || (signs.includes("×") && signs.length > 1)) return [];
    const known = parts.map((x) => x!);
    const units = new Set(known.map((x) => x.unit));
    if (units.size > 1 && units.has(null) || units.size === 1 && !units.has(null) && signs[0] === "×") return [];
    const worth = (x: Part) => x.n * (units.size > 1 ? WORTH[x.unit!] : 1);
    const total = known.slice(1).reduce((sum, x, i) => (signs[i] === "×" ? sum * worth(x) : signs[i] === "-" ? sum - worth(x) : sum + worth(x)), worth(known[0]));
    return [`${known.map((x, i) => `${i ? ` ${SPOKEN[signs[i - 1]]} ` : ""}${saidAs(x)}`).join("")} is ${saidAs({ n: total, unit: units.size > 1 ? null : known[0].unit })}`];
  }))];
}
