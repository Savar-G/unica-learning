import { readPairedMixtures } from "./mixture-story";

type Counts = [number, number];
type Balance = (first: number, second: number) => number;
type Readback = { names: [string, string]; grams?: true; values: Counts };
type Facts = { balances: [Balance, Balance]; valid?: (x: number, y: number) => boolean };

const count = String.raw`([1-9]\d{0,2})`;
const price = String.raw`\$([1-9]\d{0,2}\.\d\d)`;
const captions = /^([A-Z][a-z]*(?: [a-z]+){0,2})( \(g\))?□$/;
const fact = (value: string) => value.includes(".")
  ? Number(value.slice(0, -3)) * 100 + Number(value.slice(-2))
  : value === "half" ? 2 : value === "third" ? 3 : value === "quarter" ? 4
    : value === "more" ? 1 : value === "fewer" ? -1 : Number(value);

const whole = (n: number) => Number.isInteger(n) && n >= 1 && n <= 999;
const eachWhole = (p: number, q: number) => (x: number, y: number) => (p * x) % 100 === 0 && (q * y) % 100 === 0;
const total = (n: number): Balance => (x, y) => x + y - n;

function weighed(prompt: string, a: string, b: string): Facts | null {
  const mixes = new RegExp(String.raw`^${count} ${a} and ${count} of the ${b} weigh ${count} g\. ${count} of the ${a} and ${count} ${b} weigh ${count} g\. (?:Find each item\x27s weight\.|Write an equation for each mix\. Find the weight of each kind in grams\.)$`).exec(prompt);
  if (mixes) {
    const [p, q, first, r, s, second] = mixes.slice(1).map(fact);
    return Math.max(p, q, r, s) <= 9 ? { balances: [(x, y) => p * x + q * y - first, (x, y) => r * x + s * y - second] } : null;
  }
  const left = new RegExp(String.raw`^A ${a} and its ${b} weigh ${count} grams\. With one (half|third|quarter) of the ${b} left, they weigh ${count} grams\. Find the original weights of the ${a} and the ${b}\.$`).exec(prompt);
  if (left) {
    const [start, denominator, end] = left.slice(1).map(fact);
    return { balances: [total(start), (x, y) => x + y / denominator - end] };
  }
  const recovered = readPairedMixtures(prompt);
  if (recovered && recovered.names[0] === a && recovered.names[1] === b) {
    const [[m, n, first], [p, q, second]] = recovered.rows;
    return { balances: [(x, y) => m * x + n * y - first, (x, y) => p * x + q * y - second] };
  }
  const remainder = new RegExp(String.raw`^A ${a} and its ${b} weigh ${count} grams\. After one (half|third|quarter) of the ${b} is used, the ${a} and the rest weigh ${count} grams\. Find the weights of the ${a} and all the ${b} before any was used\.$`).exec(prompt);
  if (!remainder) return null;
  const [start, denominator, end] = remainder.slice(1).map(fact);
  return { balances: [total(start), (_, y) => y - denominator * (start - end)] };
}

interface CountStory {
  printed: (a: string, b: string) => string;
  facts: (numbers: number[]) => Facts | null;
}

const singular = (name: string) => name.replace(/ies$/, "y").replace(/(?<!ss)s$/, "");
const counting: readonly CountStory[] = [
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. Each ${singular(b)} pairs with one ${singular(a)}, and ${count} ${a} are left over\. Find the counts\.`,
    facts: ([n, remain]) => ({ balances: [total(n), (x, y) => x - y - remain] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} altogether\. There are ${count} more ${a} than ${b}\. How many are there of each kind\?`,
    facts: ([n, more]) => ({ balances: [total(n), (x, y) => x - y - more] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. After pairing one of each, ${count} ${a} remain\. Find the counts\.`,
    facts: ([n, remain]) => ({ balances: [total(n), (x, y) => (x - remain) - y] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. After donating ${count} ${a}, the counts match\. Find the original counts\.`,
    facts: ([n, donated]) => ({ balances: [total(n), (x, y) => (x - donated) - y] }),
  },
  {
    printed: (a, b) => String.raw`The ${a} and ${b} held ${count} items altogether\. Move ${count} from the ${a} to the ${b} and their counts match\. Find the original counts\.`,
    facts: ([n, moved]) => ({ balances: [total(n), (x, y) => (x - moved) - (y + moved)] }),
  },
  {
    printed: (a, b) => String.raw`The ${a} and ${b} held ${count} items in all\. Remove ${count} from the ${a} and ${count} from the ${b}\. The counts match\. Find the original counts\.`,
    facts: ([n, left, right]) => left !== right
      ? { balances: [total(n), (x, y) => (x - left) - (y - right)], valid: (x, y) => x > left && y > right } : null,
  },
  {
    printed: (a, b) => String.raw`The ${a} and ${b} held ${count} items in all\. Add ${count} to the ${a} and it holds twice as many as the ${b}\. Find the original counts\.`,
    facts: ([n, added]) => ({ balances: [total(n), (x, y) => x + added - 2 * y] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. There are ([1-9])/([2-9]) as many ${a} as ${b}\. Find the counts\.`,
    facts: ([n, part, whole]) => part < whole ? { balances: [total(n), (x, y) => whole * x - part * y] } : null,
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. Divide the ${b} into ([2-9]) equal groups\. The number of ${a} matches one group\. Find the counts\.`,
    facts: ([n, groups]) => ({ balances: [total(n), (x, y) => x - y / groups] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. For every ([2-8]) ${a} there are ([3-9]) ${b}\. Find the counts\.`,
    facts: ([n, first, second]) => first < second ? { balances: [total(n), (x, y) => second * x - first * y] } : null,
  },
  {
    printed: (a, b) => String.raw`There were ([1-9])/([2-9]) as many ${a} as ${b}\. Then ${count} ${a} and ${count} ${b} arrived, making ${count} in all\. Find the original counts\.`,
    facts: ([part, whole, newX, newY, end]) => part < whole
      ? { balances: [(x, y) => (x + newX) + (y + newY) - end, (x, y) => whole * x - part * y] } : null,
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} altogether\. The number of ${a} is ([2-9]) times the number of ${b}, plus ${count}\. Find the counts\.`,
    facts: ([n, multiple, extra]) => ({ balances: [total(n), (x, y) => x - (multiple * y + extra)] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. Put ([2-9]) ${a} with each of the ${b}\. This leaves ${count} ${a}\. Find the counts\.`,
    facts: ([n, multiple, extra]) => ({ balances: [total(n), (x, y) => x - multiple * y - extra] }),
  },
  {
    printed: (a, b) => String.raw`There are ${count} ${a} and ${b} in all\. To put ([2-9]) ${a} in each of the ${b}, you need ${count} more ${a}\. Find the counts by substitution\.`,
    facts: ([n, multiple, needed]) => ({ balances: [total(n), (x, y) => x + needed - multiple * y] }),
  },
  {
    printed: (a, b) => String.raw`The same bunch of ${a} and ${b} was priced at two shops\. At the first shop, ${a} cost ${price} each and ${b} cost ${price} each, for ${price} in all\. At the second shop, ${a} cost ${price} each and ${b} cost ${price} each, for ${price} in all\. How many ${a} and how many ${b} are in the bunch\?`,
    facts: ([p, q, first, r, s, second]) => ({ balances: [(x, y) => p * x + q * y - first, (x, y) => r * x + s * y - second] }),
  },
  {
    printed: (a, b) => String.raw`Two orders had the same counts of ${a} and ${b}\. One cost ${price} at ${price} and ${price} each\. The other cost ${price} at ${price} and ${price} each\. Find the counts\.`,
    facts: ([first, p, q, second, r, s]) => ({ balances: [(x, y) => p * x + q * y - first, (x, y) => r * x + s * y - second] }),
  },
  {
    printed: (a, b) => String.raw`A club has ${count} ${a} and ${b}\. It donates ${count}% of the ${a} and ${count}% of the ${b}, for ${count} items\. How many of each kind did it have before the donation\?`,
    facts: ([n, p, q, donated]) => p < 100 && q < 100
      ? { balances: [total(n), (x, y) => p * x + q * y - 100 * donated], valid: eachWhole(p, q) } : null,
  },
  {
    printed: (a, b) => String.raw`A shop has ${count} ${a} and ${b}\. It displays ${count}% of the ${a} and ${count}% of the ${b}\. The other ${count} items are in storage\. Find the original counts\.`,
    facts: ([n, p, q, stored]) => p < 100 && q < 100
      ? { balances: [total(n), (x, y) => 100 * (x + y - stored) - p * x - q * y], valid: eachWhole(p, q) } : null,
  },
  {
    printed: (a, b) => String.raw`A stall sold ${count} ${a} and ${b} last year\. Sales of ${a} rose ${count}% and sales of ${b} fell ${count}%\. It sold ${count} this year\. (?:Find last year\x27s counts\.|How many of each did the stall sell last year\?)`,
    facts: ([n, gain, loss, sold]) => gain < 100 && loss < 100
      ? { balances: [total(n), (x, y) => 100 * (x + y - sold) + gain * x - loss * y], valid: eachWhole(gain, loss) } : null,
  },
  {
    printed: (a, b) => String.raw`A stall sold ${count} ${a} and ${b} last year\. Sales of ${a} rose ${count}% and sales of ${b} fell ${count}%\. It sold ${count} (more|fewer) items this year\. Find last year\x27s counts\.`,
    facts: ([n, gain, loss, changed, direction]) => gain < 100 && loss < 100
      ? { balances: [total(n), (x, y) => gain * x - loss * y - 100 * changed * direction], valid: eachWhole(gain, loss) } : null,
  },
];

function counted(prompt: string, a: string, b: string): Facts | null {
  for (const { printed, facts } of counting) {
    const visible = new RegExp(`^${printed(a, b)}$`).exec(prompt);
    if (visible) return facts(visible.slice(1).map(fact));
  }
  return null;
}

export function readPrintedTwoQuantities(prompt: string, rows: readonly string[]): Readback | null {
  if (prompt.length > 340 || rows.length !== 2) return null;
  const [left, right] = rows.map(row => row.length <= 25 ? captions.exec(row) : null);
  if (!left || !right || left[1] === right[1] || left[2] !== right[2]) return null;
  const a = left[1].toLowerCase(), b = right[1].toLowerCase();
  const facts = left[2] ? weighed(prompt, a, b) : counted(prompt, a, b);
  if (!facts) return null;
  const [first, second] = facts.balances;
  const firstAtZero = first(0, 0), secondAtZero = second(0, 0);
  const xFactor = first(1, 0) - firstAtZero, yFactor = first(0, 1) - firstAtZero;
  const otherX = second(1, 0) - secondAtZero, otherY = second(0, 1) - secondAtZero;
  if (!yFactor || xFactor * otherY === yFactor * otherX) return null;
  for (let x = 1; x <= Math.min(999, Math.floor((-firstAtZero - yFactor) / xFactor)); x++) {
    const y = -first(x, 0) / yFactor;
    if (whole(y) && second(x, y) === 0 && (facts.valid?.(x, y) ?? true)) {
      return { names: [a, b], ...(left[2] && { grams: true }), values: [x, y] };
    }
  }
  return null;
}
