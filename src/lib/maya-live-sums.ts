import { numbersIn } from "@/lib/maya-live-board";

const UNIT_WORD = "(?:one|two|three|four|five|six|seven|eight|nine)";
const NUM = `(?:\\d[\\d,]*(?:\\.\\d+)?|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]${UNIT_WORD})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT_WORD})`;
const PART = `${NUM}(?: (?:ones?|tens?|hundreds?))?\\b`;
const ENDS = "(?=$|[.!;:](?!\\d)|, (?!\\d)| (?:so|which|then|now|because|but|altogether|in all|in total)\\b)";
const SAID = new RegExp(`(${PART}(?: (?:and|plus|\\+|minus|-|−|take away|times|×) ${PART})+),? (?:is|are|makes?|equals?|gives?|=|is equal to|gives? (?:you|us)) (${PART})${ENDS}`, "gi");
const JOINED = new RegExp(`(?:\\b(?:and|plus|minus|times|between|from|by|of|than|to|away|hundred|thousand|point|over|divided by)|[-+−×÷*/=\\d]) $|[-−–+×÷*/=.,\\d]$`, "i");
const NOT_HERS = /\b(?:not|never|said|say|says|wrote|write|thought|think|if|got|had|have|instead|mistake|wrong|pretend|suppose|almost|about|nearly|than)\b|n't\b|\?/i;
const WORTH: Record<string, number> = { one: 1, ten: 10, hundred: 100 };

function partOf(text: string): { n: number; unit: string | null } | null {
  const [, number, unit] = new RegExp(`^(${NUM})(?: (one|ten|hundred)s?)?$`, "i").exec(text.trim()) ?? [];
  const values = number ? numbersIn(number) : [];
  return values.length === 1 ? { n: values[0], unit: unit?.toLowerCase() ?? null } : null;
}

export function falseSum(sentence: string): string | null {
  const text = sentence.replace(/[’]/g, "'").trim();
  if (NOT_HERS.test(text)) return null;
  for (const x of text.matchAll(SAID)) {
    if (JOINED.test(text.slice(0, x.index))) continue;
    const signs = [...x[1].matchAll(/ (and|plus|\+|minus|-|−|take away|times|×) /gi)].map((s) => (/and|plus|\+/i.test(s[1]) ? "+" : /times|×/i.test(s[1]) ? "×" : "-"));
    const parts = x[1].split(/ (?:and|plus|\+|minus|-|−|take away|times|×) /i).map(partOf);
    const said = partOf(x[2]);
    if (!said || parts.some((p) => !p) || (signs.some((s) => s !== "+") && signs.length > 1)) continue;
    const known = parts.map((p) => p!);
    const units = new Set([...known, said].map((p) => p.unit));
    const placed = units.has(null) && known.every((p) => p.unit) && new Set(known.map((p) => p.unit)).size > 1;
    if (units.size > 1 && !placed) { if (units.has(null) || signs[0] === "×") continue; }
    if (signs[0] === "×" && !units.has(null)) continue;
    const worth = (p: { n: number; unit: string | null }) => p.n * (units.size > 1 ? WORTH[p.unit ?? "one"] : 1);
    const [first, ...rest] = known.map(worth);
    const truth = signs[0] === "×" ? first * rest[0] : rest.reduce((sum, n) => (signs[0] === "-" ? sum - n : sum + n), first);
    if (Math.abs(truth - worth(said)) < 1e-9) continue;
    const same = units.size === 1 && said.unit ? ` ${said.unit}s` : "";
    return `${known.map((p) => `${p.n}${p.unit ? ` ${p.unit}${p.n === 1 ? "" : "s"}` : ""}`).join(signs[0] === "+" ? " plus " : signs[0] === "-" ? " minus " : " times ")} is ${Number(truth.toFixed(9))}${same}.`;
  }
  return null;
}
