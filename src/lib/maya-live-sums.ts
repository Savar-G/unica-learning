import { numbersIn } from "@/lib/maya-live-board";

const UNIT_WORD = "(?:one|two|three|four|five|six|seven|eight|nine)";
const NUM = `(?:\\d[\\d,]*(?:\\.\\d+)?|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]${UNIT_WORD})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT_WORD})`;
const PART = `${NUM}(?: (?:ones?|tens?|hundreds?))?\\b`;
const SIGN = "(?:and|plus|\\+|minus|-|−|take away|times|×)";
const CHAIN = `${PART}(?: ${SIGN} ${PART})+`;
const WHOLE_SUM = new RegExp(`^(.*?)(?<![\\d.,/-])\\b(${CHAIN}) (?:is|are|makes?|equals?|gives?|gets?|=) (?:(?:you|us) )?${PART}(?![\\d/]|\\.\\d)(.*)$`, "i");
const NUMERIC = /[\d+−×÷/=]|(?<!\p{L})-|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundreds?|thousands?|plus|minus|times|take away)\b/iu;
const ONLY_PART = /\b(?:carr\w+|extra|left ?over|regroup\w*|borrow\w*|trad\w+|another|more|less|with|from|half|halves|thirds?|quarters?|fourths?|negative|point|percent|divided?|dividing|difference|between|product|average|multipl\w+|subtract\w*|shar\w+|compar\w+|double|twice|each|groups?|of)\b|[÷/%]/i;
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

export function sumsIn(sentence: string): string[] {
  if (ONLY_PART.test(sentence)) return [];
  const found: string[] = [];
  for (const clause of sentence.split(/[!?;:]|[.,](?!\d)/)) {
    const [, lead, chain, tail] = WHOLE_SUM.exec(clause.trim()) ?? [];
    if (chain && !NUMERIC.test(lead) && !NUMERIC.test(tail)) { const sum = sumOfChain(chain); if (sum) found.push(sum); }
    else if (NUMERIC.test(clause) && !found.length) return [];
  }
  return [...new Set(found)];
}
