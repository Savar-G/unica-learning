import { numbersIn } from "@/lib/maya-live-board";

const UNIT_WORD = "(?:one|two|three|four|five|six|seven|eight|nine)";
const NUM = `(?:\\d[\\d,]*(?:\\.\\d+)?|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]${UNIT_WORD})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT_WORD})`;
const PART = `${NUM}(?: (?:ones?|tens?|hundreds?))?\\b`;
const SIGN = "(?:and|plus|\\+|minus|-|−|take away|times|×)";
const CHAIN = `${PART}(?: ${SIGN} ${PART})+`;
const WHOLE_SUM = new RegExp(`^(.*?)(?<![\\d.,/-])\\b(${CHAIN}) (?:is|are|makes?|equals?|gives?|gets?|=) (?:(?:you|us) )?${PART}(?![\\d/]|\\.\\d)(.*)$`, "i");
const FILLER = /^(?:absolutely|actually|ah|alright|also|and|awesome|because|but|correct|exactly|excellent|fantastic|good|great|hmm|it's|job|know|lovely|nice|nicely|now|oh|ok|okay|perfect|remember|right|said|saying|say|see|since|so|super|sure|that|that's|then|together|we|well|wonderful|work|wow|yeah|yep|yes|you|you're)$/;
const WORTH: Record<string, number> = { one: 1, ten: 10, hundred: 100 };
const SPOKEN = { "+": "plus", "-": "minus", "×": "times" } as const;

interface Part { n: number; unit: string | null }
const saidAs = ({ n, unit }: Part) => `${Number(n.toFixed(9))}${unit ? ` ${unit}${n === 1 ? "" : "s"}` : ""}`;
const signOf = (word: string): keyof typeof SPOKEN => (/and|plus|\+/i.test(word) ? "+" : /times|×/i.test(word) ? "×" : "-");

function partOf(text: string): Part | null {
  const [, number, unit] = new RegExp(`^(${NUM})(?: (one|ten|hundred)s?)?$`, "i").exec(text.trim()) ?? [];
  const values = number ? numbersIn(number) : [];
  return values.length === 1 ? { n: values[0], unit: unit?.toLowerCase() ?? null } : null;
}

function sumOfChain(chain: string): string | null {
  const signs = [...chain.matchAll(new RegExp(` (${SIGN}) `, "gi"))].map((x) => signOf(x[1]));
  const parts = chain.split(new RegExp(` ${SIGN} `, "i")).map(partOf);
  if (parts.some((x) => !x) || (signs.includes("×") && signs.length > 1)) return null;
  const known = parts.map((x) => x!);
  const units = new Set(known.map((x) => x.unit));
  if (units.size > 1 && units.has(null) || units.size === 1 && !units.has(null) && signs[0] === "×") return null;
  const worth = (x: Part) => x.n * (units.size > 1 ? WORTH[x.unit!] : 1);
  const total = known.slice(1).reduce((sum, x, i) => (signs[i] === "×" ? sum * worth(x) : signs[i] === "-" ? sum - worth(x) : sum + worth(x)), worth(known[0]));
  return `${known.map((x, i) => `${i ? ` ${SPOKEN[signs[i - 1]]} ` : ""}${saidAs(x)}`).join("")} is ${saidAs({ n: total, unit: units.size > 1 ? null : known[0].unit })}`;
}

const onlyFiller = (text: string) => text.toLowerCase().replace(/[’]/g, "'").split(/[^\p{L}\p{N}'+−×÷/=-]+/u).every((w) => !w || FILLER.test(w));

const LINK = /^(?:so|then|now|next|and|but|or|ok|okay|well|first|remember|because|since|when|if|in|on|for|with|from|to|the|add|adding|take|taking|put|write|start|look|see|let's|we)\b/i;
const AGREES = /\b(?:that|that's|this|it|it's|you|your|you're|you've|absolutely|spot on|nice\w*|great|good|awesome|excellent|fantastic|lovely|wonderful|super|brilliant|bingo|indeed|totally|definitely|true|agree\w*|love|like|wow)\b/i;

export const standsAlone = (sentence: string): boolean => {
  const clauses = sentence.replace(/[’]/g, "'").split(/[!?;:—–]|[.,](?!\d)/).map((x) => x.trim()).filter(Boolean);
  return !AGREES.test(sentence) && clauses.some((x) => WHOLE_SUM.test(x)) && clauses.every((x) => WHOLE_SUM.test(x) || LINK.test(x));
};

export function sumsIn(sentence: string): string[] {
  const found: string[] = [];
  for (const clause of sentence.split(/[!?;:]|[.,](?!\d)/)) {
    const [, lead, chain, tail] = WHOLE_SUM.exec(clause.trim()) ?? [];
    const sum = chain ? sumOfChain(chain) : null;
    if (!onlyFiller(sum ? `${lead} ${tail}` : clause)) return [];
    if (sum) found.push(sum);
  }
  return [...new Set(found)];
}
