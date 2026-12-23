import { numbersIn } from "@/lib/maya-live-board";

export interface Asked { a: number; b: number; sign: string }
export interface Reading { holds: boolean; other: boolean }

const DIGIT = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand)";
const SPOKEN = new RegExp(`\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\b${DIGIT}(?:(?:[ -]|(?<=hundred|thousand) and )${DIGIT})*\\b`, "g");
const NOT_MATH: [RegExp, string][] = [
  [new RegExp(`\\b(?:question|number|problem|page|grade|day|workbook) (?:\\d+|${DIGIT})\\b`, "g"), "question"], [new RegExp(`\\b(?:\\d+|${DIGIT}) o'?clock\\b`, "g"), ""], [new RegExp(`\\bi'm (?:\\d+|${DIGIT})(?: years old)?(?= *(?:[.,!]|$))`, "g"), ""],
  [/\b(?:that|this|another|last|next|first|second|easy|hard|easier|harder|new|other|which|each|every) one\b/g, "it"], [/\b(?:do|try) one more\b/g, "try"], [/\btimes tables?\b/g, "facts"], [new RegExp(`\\bby (\\d+|${DIGIT})'?s\\b`, "g"), "by $1"],
  [/\b(one|ten|hundred|thousand)(?:'?s)? (?:place|column|spot|side|row|digit)s?\b/g, "$1s"], [/\b(?:one|1) ten\b/g, "1 tens"],
  [/\b(it|that|there|what|here)'s\b/g, "$1 is"], [/\b(?:i|we|you|they)'(?:m|ll|ve|d|re)\b/g, " "],
];
const SIGNS: [RegExp, string][] = [[/\+/g, " plus "], [/[×*]/g, " times "], [/[÷/]/g, " divided by "], [/=/g, " is "], [/(?<=^|[\s\d])[-−–‑](?=[\s#])/g, " minus "], [/(?:[,;:!?…"()]|\.(?!\d))+/g, " , "]];
const DROPPED = new Set("um umm uh uhh er hmm mm oh ah well ok okay yeah yes yep i we you the a an my just really".split(" "));
const ASKS = /^\W*(?:(?:um+|uh+|so|and|wait|hmm+|ok|okay|maya)\W+)*(?:do|does|did|is|are|am|can|could|should|would|will|what|which|how|why|when|where|who)\b/;
export const SUMMED = /\b(?:plus|minus|times|add(?:s|ed|ing)?|sub(?:tract)?(?:s|ed|ing)?|multipl\w+|divid\w+|equals?|carr(?:y|ied|ies|ying)|regroup\w*|borrow\w*|trad(?:e|ed|ing)|ones|tens|hundreds|takes?|took|taking|mov(?:e|ed|ing)|gave|give|round\w*|split|broke|count\w*|wrote|write|writing|put|makes?|made|double\w*|half|left|less|more)\b|[+×÷=*]/;

function streamOf(text: string): string {
  const said = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^.?!]*\?/g, (x) => (ASKS.test(x) ? " , " : x));
  const plain = NOT_MATH.reduce((x, [from, to]) => x.replace(from, to), said);
  const numbered = plain.replace(SPOKEN, (x) => { const found = numbersIn(x); return found.length ? ` ${found.map((n) => `#${n}`).join(" ")} ` : x; });
  return SIGNS.reduce((x, [from, to]) => x.replace(from, to), numbered).split(/\s+/).filter((w) => w && !DROPPED.has(w)).join(" ").replace(/,(?: ,)+/g, ",");
}

const NUM = "#-?[\\d.]+(?: (?:tens|ones|hundreds)\\b)?";
const SEP = "(?: (?:,|and|so|then))*";
const VERB = "(?:is|was|are|were|be|makes?|made|equals?|gives?|gave|got|gets?|had|have|comes? to|came to|adds? up to)";
const IS = `(?:${SEP}(?: (?:it|that|this|which|they|these))?(?: would| will)? ${VERB}| to (?:get|make))`;
const LEFT = "(?: (?<left>left|remaining|over)(?: over)?)?";
const RESULT = `(?:${IS} (?<n>${NUM})${LEFT}(?: (?:altogether|together|total))?)?`;
const LEAD = `(?:(?:(?:it|that|this|they|which|final|whole|answer|sum|total) )*(?:would |will )?${VERB} )?`;
const AND = "(?:(?: ,)? and| ,| plus| with)";
const LIST = `${NUM}(?: more)?(?:${AND} ${NUM}(?: more)?)*`;
const PAIRS = `${NUM}(?: more)?(?:${AND} ${NUM}(?: more)?)+`;
const OP = "(?:(?: ,)? and| plus| minus| take ?away| times| groups of| multiplied by| divided by)";
const TERMS = `${NUM}(?: more)?(?:${OP} ${NUM}(?: more)?)+`;
const PLACE = "(?:ones|tens|hundreds|thousands)";
const INTO = "(?: (?:over|across|up|down|right|back|on|onto|to|into|in|above|top|of|at|under|with|next|for))+";
const ADDS = "(?:added|add|adding|put|putting|combined|joined|used|using)";
const TAKES = "(?:took|take|taking|subtracted|subtract|subtracting|removed|remove)";
const MOVES = "(?:moved|move|moving|gave|give|giving|brought|shifted|slid)";
const WORTH: Record<string, number> = { ones: 1, tens: 10, hundreds: 100, thousands: 1000 };
const HARMLESS = new Set(`, and so then first next now because cause 'cause cuz since it that this there is was are did do does done doing know knew think thought guess believe say maybe probably pretty sure answer final whole sum total question problem page workbook math again
  easy hard fun cool good great fine ready right yay thanks thank hi hello hey bye maya please own head mind brain fingers finger hand hands paper pencil in on with at to for myself all alone time slow slowly quick quickly fast here have had need remember remembered forgot like together them both numbers up down work worked works out figured went go going start started starting begin began let me us way see got get lined line stacked drew draw drawing blocks block base picture dots tallies facts when if`.split(/\s+/));

const exact = (n: number) => Number(n.toFixed(9));
const partsOf = (n: number) => { const tens = 10 ** Math.max(1, String(n).length - 1); return [n, n - (n % tens), n % tens, Math.ceil(n / 10) * 10, Math.floor(n / 10) * 10, n % 10]; };
const PLACES = [100, 10, 1, 0.1, 0.01];
const digitAt = (n: number, place: number) => Math.floor(exact(n / place)) % 10;
const digitsOf = (n: number) => [Math.floor(n), exact(n % 1), ...PLACES.flatMap((p) => [digitAt(n, p), exact(digitAt(n, p) * p)])].filter((x) => x > 0);
function columnsOf(a: number, b: number, sign: string): Set<number> {
  if (sign !== "+" && sign !== "-") return new Set();
  const whole = Number.isSafeInteger(a) && Number.isSafeInteger(b) ? [] : [[Math.floor(a), Math.floor(b)], [a % 1, b % 1]].map(([x, y]) => exact(sign === "+" ? x + y : x - y));
  const steps = PLACES.flatMap((p) => {
    const [x, y, low] = [digitAt(a, p), digitAt(b, p), exact(sign === "+" ? (a % p) + (b % p) - p : (b % p) - (a % p))];
    const next = sign === "+" ? [x + y, x + y + Number(low >= 0)] : [(x - y - Number(low > 0) + 10) % 10];
    return next.flatMap((n) => [n, exact(n * p)]);
  });
  return new Set([...whole, ...steps].filter((n) => n > 0));
}
const valued = (text = "") => [...text.matchAll(/#(-?[\d.]+)(?: (tens|ones|hundreds)\b)?/g)].map((x) => ({ raw: Number(x[1]), n: Number(x[1]) * (WORTH[x[2]] ?? 1), unit: x[2] }));
const valuesIn = (text?: string) => valued(text).map((x) => x.n);
const placesIn = (text = "") => [...text.matchAll(/\b(?:ones|tens|hundreds|thousands)\b/g)].map((x) => WORTH[x[0]]);

interface Groups { [name: string]: string | undefined }
type Rule = [RegExp, (said: Groups, whole: string) => boolean];
const rule = (pattern: string, check: Rule[1]): Rule => [new RegExp(`${pattern}(?= |$)`, "y"), check];

export function readReason(text: string, { a, b, sign }: Asked, answer: number, onTheWay: (n: number) => boolean, strict: boolean): Reading {
  const columns = columnsOf(a, b, sign);
  const near = (n: number) => columns.has(n) || onTheWay(n);
  const said = streamOf(text);
  const results = new Set<number>();
  const sums = new Set<string>();
  const spent: number[] = [];
  let last: number | null = null;
  let total: number | null = null;
  let carried = 0;
  const carriedTo = new Set<number>();
  let owing = false;
  let drift = 0;
  let rounded: { to: number; other: ReadonlySet<number> } | null = null;
  let unfit = false;
  let claimed: number | null = null;
  let stray = false;
  let pending: number | null = null;
  let linked = false;
  let digits = 0;
  let other = false;
  const [ones, tens] = [(a % 10) + (b % 10), Math.floor(a / 10) + Math.floor(b / 10)];
  const borrows = sign === "-" && a % 10 < b % 10;
  const [one, two] = [a, b].map((n) => new Set([...partsOf(n), ...digitsOf(n)]));
  if (borrows) for (const x of [(a % 10) + 10, a - (a % 10) - 10, Math.floor(a / 10) - 1]) one.add(x);
  if (borrows) two.add(Math.floor(b / 10));
  const base = () => pending ?? total;
  const top = [a, b].map((x) => Math.floor(x / 10));
  const given = (x: number) => Number(one.has(x) || top[0] === x) + Number(two.has(x) || top[1] === x) + Number((x === 1 || x === 10) && ones >= 10);
  const whole = (n: number) => n === a || n === b || results.has(n);
  const carries = (place: number) => (sign === "+" ? place > 1 && (a % place) + (b % place) >= place : sign === "*" && place === 10 && (a % 10) * (b % 10) >= 10);
  const digit = (n: number, place: number) => answer >= place && Math.floor(answer / place) % 10 === n;
  const inPlace = (n: number, place: number) => {
    if (sign === "-" || sign === "*") return digit(n, place) || (n === Math.floor(answer / place) * place && place > 1);
    if (sign !== "+") return false;
    if (a >= 100 || b >= 100) { const both = digitAt(a, place) + digitAt(b, place); return [both, both + Number(place > 1 && carries(place))].some((x) => [x, x * place, x % 10].includes(n)); }
    return place === 1 ? n === ones || n === ones % 10 : place === 10 && [tens, tens + Number(ones > 9)].some((x) => n === x || n === x * 10);
  };
  const close = (n: number) => n === answer || results.has(n) || near(n) || (borrows && [1, 10].some((p) => n === Math.floor(answer / p) % 10 * p || n === Math.floor(answer / p) % 10));

  const comes = (value: number, used: readonly number[], result: { raw: number; n: number } | undefined, fits: boolean): boolean => {
    if (result && result.n !== value && result.raw !== value) return false;
    if (strict && !fits) return false;
    unfit = !result && !fits;
    const links = results.size > 0 && (used.length === 1 || used.some((x) => results.has(x)));
    if (strict && linked && last !== answer && !links) return false;
    linked = links;
    owing = false;
    if (claimed !== null) { stray ||= !used.includes(claimed); claimed = null; }
    if (result) { results.add(value); results.add(result.n); [last, total, pending] = [value, value, null]; } else pending = value;
    return true;
  };
  const matched = (x: number, y: number) => (one.has(x) && two.has(y)) || (one.has(y) && two.has(x)) || results.has(x) || results.has(y);
  const twice = (used: readonly number[]): boolean => {
    const key = [...used].sort((x, y) => x - y).join(" ");
    if (used.length > 1 && sums.has(key)) return false;
    sums.add(key);
    spent.push(...used.filter((x) => !results.has(x) && given(x) > 0));
    return spent.some((x) => spent.filter((y) => y === x).length > given(x));
  };
  const added = (used: readonly number[], value: number): boolean => {
    if (strict && twice(used)) return false;
    if (sign === "-" && value === a) return used.includes(b) || used.some((x) => results.has(x));
    if (value === answer && used.length === 2 && (used.some((x) => x >= 10 && (one.has(x) || two.has(x))) || used.every((x) => near(x) || x === answer % 10))) return true;
    if (used.length === 1) return close(value);
    if (used.length === 2) return close(value) && (matched(used[0], used[1]) || (value % 10 === 0 && used.some((x) => x >= 10 && (x === a || x === b))));
    return used.every((x) => used.filter((y) => y === x).length <= given(x) + Number(results.has(x))) && (columns.has(value) || [value, value * 10].some((x) => x === answer || x === answer - (answer % 10))) && (top.every((x) => used.includes(x)) || used.some((x, i) => used.some((y, j) => i !== j && matched(x, y))));
  };
  const first = (text?: string) => valued(text)[0] as { raw: number; n: number } | undefined;
  const onto = (x: number, how: 1 | -1, result: { raw: number; n: number } | undefined): boolean => {
    const from = base();
    if (from === null && drift && how * x === (sign === "-" ? drift : -drift)) { drift = 0; return comes(answer, [x], result, true); }
    if (rounded && from === null && !rounded.other.has(x)) return false;
    const starts = from === null ? [...(rounded ? [rounded.to] : []), a, ...(how > 0 ? [b] : sign === "+" ? [b] : [])] : [from];
    const at = starts.find((s) => (result ? exact(s + how * x) === result.n : close(exact(s + how * x)))) ?? (from === null ? undefined : from);
    if (at === undefined || (from === null && results.size === 0 && how < 0 && sign === "+")) return false;
    if (from !== null) results.add(from);
    const value = exact(at + how * x);
    return comes(value, [x], result, how > 0 ? added([x], value) || (sign === "-" && value === a) : close(value));
  };
  const take = (x: number, y: number, result: { raw: number; n: number } | undefined) => {
    const fits = sign === "+" ? whole(y) && close(y - x) : close(y - x) && matched(y, x) && !(two.has(y) && !one.has(y) && !results.has(y));
    if ((sign !== "+" && sign !== "-") || !fits || !comes(y - x, [y, x], result, true)) return false;
    owing = sign === "+" && !result;
    return true;
  };
  const gives = (x: number, from: number | null, to: number | null, result: { raw: number; n: number } | undefined): boolean => {
    if (sign !== "+" || (from !== null && from !== a && from !== b)) return false;
    const others = from === null ? [a, b] : [from === a ? b : a];
    const at = to === null ? others.find((z) => (result ? z + x === result.n : close(z + x))) : others.find((z) => z === to);
    if (at === undefined || (result && result.n !== at + x) || (strict && !close(at + x))) return false;
    linked = results.has(at) || results.has(x);
    for (const n of [at + x, (at === a ? b : a) - x]) results.add(n);
    [last, total, pending] = [at + x, at + x, null];
    return true;
  };
  const settle = () => { if (pending !== null) [last, total, pending] = [pending, pending, null]; };
  const carry = (n: { raw: number; unit?: string } | undefined, to: readonly number[], from: readonly number[] = []): boolean => {
    settle();
    if (++carried > Math.max(1, [10, 100, 1000].filter(carries).length) || to.some((x) => carriedTo.has(x))) return false;
    for (const x of to) carriedTo.add(x);
    if (from.some((x) => !carries(x * 10) || to.some((y) => y !== x * 10))) return false;
    if (!(to.length ? to.every(carries) : [10, 100, 1000].some(carries))) return false;
    if (!n) return true;
    if (n.unit === "ones") return n.raw === 10 && to.every((x) => x === 10);
    if (n.unit) return n.raw === 1 && [...to, 10].every((x) => x === WORTH[n.unit!]);
    return n.raw === (sign === "+" ? 1 : Math.floor(((a % 10) * (b % 10)) / 10)) || (n.raw === 10 && !to.length && sign === "+" && carries(10));
  };
  const writes = (n: { raw: number; unit?: string }, places: readonly number[]): boolean => {
    settle();
    const at = n.unit ? [WORTH[n.unit], ...places] : places;
    return at.length ? at.every((x) => digit(n.raw, x)) : digit(n.raw, 10 ** digits++) || [answer, a, b].includes(n.raw);
  };
  const operation = (verb: string) => (/^(?:add|put|comb|join|plus)/.test(verb) ? "+" : /^(?:sub|min|t[ao])/.test(verb) ? "-" : /^mul/.test(verb) ? "*" : /^div/.test(verb) ? "/" : sign);
  const worth = (terms: string): { value: number; used: number[]; ops: string[] } | null => {
    const used = valuesIn(terms);
    const ops = [...terms.matchAll(new RegExp(OP, "g"))].map((x) => (/minus|away/.test(x[0]) ? "-" : /times|mult|groups/.test(x[0]) ? "*" : /div/.test(x[0]) ? "/" : "+"));
    if (ops.length !== used.length - 1 || (ops.length > 1 && ops.some((x) => x === "*" || x === "/"))) return null;
    return { value: exact(used.slice(1).reduce((sum, x, i) => (ops[i] === "+" ? sum + x : ops[i] === "-" ? sum - x : ops[i] === "*" ? sum * x : sum / x), used[0])), used, ops };
  };
  const sum = (terms: string, result: { raw: number; n: number } | undefined): boolean => {
    const read = worth(terms);
    if (!read) return false;
    const { value, used, ops } = read;
    if (result && result.n !== value && result.raw !== value && used.length === 2 && used[0] === a && used[1] === b && ops[0] === sign) other = true;
    if (ops.some((x) => x === "*" || x === "/")) return (ops[0] === sign || (sign === "/" && value === a)) && comes(value, used, result, true);
    if (sign !== "+" && sign !== "-" && ops.includes("-")) return false;
    if (sign === "*" && ops.length > 1 && used.every((x) => x === used[0]) && used[0] * used.length === answer && [a, b].includes(used[0])) return comes(value, used, result, true);
    if (ops.length === 1 && ops[0] === "-") return take(used[1], used[0], result);
    return comes(value, used, result, ops.includes("-") ? close(value) : added(used, value));
  };
  const counted = ({ way = "", k, from, to, n }: Groups): boolean => {
    const [step, start, end] = [first(k)?.n, first(from)?.n, first(to)?.n ?? first(n)?.n];
    const down = /\b(?:down|back|backwards?)\b/.test(way);
    if ((sign !== "+" && sign !== "-") || (sign === "+" && down)) return false;
    if (start !== undefined && !(down ? start === a : sign === "+" ? whole(start) : start === b)) return false;
    const goal = sign === "-" && !down ? a : answer;
    if (step !== undefined && ![a, b].includes(step) && !(sign === "-" && !down && step === answer)) return false;
    if (end !== undefined && end !== goal && end !== answer && !(step !== undefined && start !== undefined && start + (down ? -step : step) === end)) return false;
    if (end !== undefined) { results.add(end); last = total = end === goal ? answer : end; pending = null; }
    return true;
  };
  const alone = (n: { raw: number; n: number; unit?: string }, left: boolean): boolean => {
    if (n.unit && !left && ![a, b].some((x) => Math.floor(x / WORTH[n.unit!]) % 10 === n.raw) && !inPlace(n.raw, WORTH[n.unit])) return false;
    if (left || pending !== null) { if (n.n !== pending) return false; unfit = false; }
    else if (strict && linked ? n.n !== last : strict && !close(n.n)) return false;
    if (pending === null && n.n !== answer && n.n !== last) claimed = n.n;
    results.add(n.n);
    [last, total, pending] = [n.n, n.n === answer ? null : n.n, null];
    return true;
  };

  const rules: Rule[] = [
    rule(`${LEAD}${NUM}(?: ,)*(?: (?:no|nope|oops|wait|sorry|mean|actually))+`, () => !strict),
    rule(`(?:carried|carry|carrying|wrote|write) ${NUM} and ${NUM}(?= ,|$)`, (_, all) => /^wr/.test(all) && [[a, b], [b, a]].some((pair) => valuesIn(all).every((n, i) => n === pair[i]))),
    rule(`(?:changed|turned|made|make|making) (?<x>${NUM}) (?:to|into) (?<y>${NUM}) and (?:made |changed |turned )?(?<z>${NUM}) (?:to|into) (?<n>${NUM})`, (x) => {
      const [from, to, from2, to2] = [x.x, x.y, x.z, x.n].map((y) => first(y)!.n);
      if (sign !== "+" || ![[a, b], [b, a]].some(([p, q]) => from === p && from2 === q) || to + to2 !== answer) return false;
      for (const n of [to, to2]) results.add(n);
      return true;
    }),
    rule(`(?:rounded|round|rounding|changed|turned|made|make|making) (?<x>${NUM})(?: up| down)? (?:to|into) (?<y>${NUM})`, ({ x, y }) => {
      const [from, to] = [first(x)!.n, first(y)!.n];
      if ((from !== a && from !== b) || to % 10 !== 0 || Math.abs(from - to) >= 10) return false;
      results.add(to);
      drift += to - from;
      rounded = { to, other: from === a ? two : one };
      return true;
    }),
    rule(`(?:${TAKES}|${MOVES}|borrowed)(?: away| off| out)? (?<x>${NUM})(?: away| off| out)* (?:from|off|off of|out of) (?<y>${NUM})(?:${SEP}(?: to)? (?:${MOVES}|${ADDS})(?: (?:it|that|them|those))?(?: over| up| on)* (?:to|onto|with|into)| to) (?<z>${NUM})${RESULT}`, ({ x, y, z, n, left }) => !left && gives(first(x)!.n, first(y)!.n, first(z)!.n, first(n))),
    rule(`(?:${TAKES}|${MOVES})(?: away| off| out)? (?<x>${NUM})(?: away| off| out)* (?:from|off|off of|out of) (?<y>${NUM}) to make (?<z>${NUM}) (?:into|to) (?<n>${NUM})`, ({ x, y, z, n }) => gives(first(x)!.n, first(y)!.n, first(z)!.n, first(n))),
    rule(`(?:${TAKES}|${MOVES})(?: away| off| out)? (?<x>${NUM})(?: away| off| out)* (?:from|off|off of|out of) (?<y>${NUM})(?: to make|${SEP} (?:made|make)) (?<n>${NUM})(?! (?:left|remaining|over))`, ({ x, y, n }) => gives(first(x)!.n, first(y)!.n, null, first(n))),
    rule(`(?:${TAKES}|borrowed)(?: away| off| out)? (?<x>${NUM})(?: away| off| out)* (?:from|off|off of|out of) (?<y>${NUM})${RESULT}`, ({ x, y, n }) => take(first(x)!.n, first(y)!.n, first(n))),
    rule(`(?:traded|trade|trading) (?<x>#10 ones|#1 tens) for (?<y>#10 ones|#1 tens)`, ({ x }) => (x === "#10 ones" ? sign === "+" && carries(10) : borrows)),
    rule(`(?:(?:borrowed|borrow|borrowing|regrouped|regroup|regrouping|traded)(?: (?<x>${NUM}))?(?: from tens)?|(?:took|take) (?<y>${NUM}) from tens)(?:${INTO} ones)?`, ({ x = undefined, y }, all) => {
      const n = valued(x ?? y)[0];
      if (sign === "+" && /^r/.test(all)) return !/ ones$/.test(all.replace(x ?? "", "")) && carry(n, []);
      return borrows && (!n || (n.raw === 1 && n.unit !== "ones") || (n.raw === 10 && n.unit !== "tens"));
    }),
    rule(`(?:carried|carry|carrying)(?: (?<x>${NUM}))?(?: over| up)*(?<from> from ${PLACE})?(?:(?:(?: ,)*(?: and)?(?: then)?(?: (?:put|added|add|moved|move|gave|wrote|stuck|placed) (?:it|that)| (?:it|that) (?:went|goes))|(?: ,)*)(?<to>${INTO} ${PLACE}))?`, ({ x, from, to }) => carry(valued(x)[0], placesIn(to), placesIn(from))),
    rule(`(?:forgot|remembered)(?: to carry)? (?<x>#1|#10|#1 tens)`, ({ x }) => carry(valued(x)[0], [])),
    rule(`(?:${MOVES}|put|added|add|placed) (?<x>${NUM})(?<to>${INTO} ${PLACE})`, ({ x, to }, all) => {
      const [n, places] = [valued(x)[0], placesIn(to)];
      return (/^put|^plac/.test(all) && !/ (?:top|above|over|up) /.test(all) && writes(n, places)) || carry(n, places);
    }),
    rule(`(?:wrote|write|writing)(?: down)? (?<x>${NUM})(?: down)?(?<to>${INTO} ${PLACE})(?<more>(?:(?: ,)*(?: and)?(?: then)? ${NUM}${INTO} ${PLACE})*)`, ({ x, to, more }) => {
      const up = / (?:top|above) /.test(to!);
      const rest = [...(more ?? "").matchAll(new RegExp(`(${NUM})${INTO} (${PLACE})`, "g"))];
      return (up ? carry(valued(x)[0], placesIn(to)) : writes(valued(x)[0], placesIn(to))) && rest.every((y) => writes(valued(y[1])[0], placesIn(y[2])));
    }),
    rule(`(?:wrote|write|writing)(?: down)? (?<x>${NUM})(?: down)?`, ({ x }) => writes(valued(x)[0], [])),
    rule("(?:wrote|write|writing)(?: (?:it|that|them|both|numbers|all|everything))*(?: down| out| up)*(?! #| (?:in|on|to))", () => true),
    rule(`${MOVES} (?<x>${NUM})(?: over)?(?: (?:to|on|onto|into) (?<z>${NUM}))?${RESULT}`, ({ x, z, n, left }) => !left && gives(first(x)!.n, null, first(z)?.n ?? null, first(n))),
    rule(`(?:split|broke|break|separated)(?: up)? (?<x>${NUM})(?: up)? (?:into|in|to) (?<parts>${PAIRS})`, ({ x, parts }) => { const n = first(x)!.n; return whole(n) && valuesIn(parts).reduce((all, y) => all + y, 0) === n; }),
    rule(`(?:counted|count|counting) by (?<x>${NUM})`, ({ x }) => (sign === "*" || sign === "/") && [a, b, answer].includes(first(x)!.n)),
    rule(`(?:(?:counted|count|counting)(?: (?:up|on|down|back))*(?: from)? |went )?(?<list>${NUM}(?:(?: ,)+(?: and)? ${NUM}){2,})(?!${IS}| more|${OP} #)`, ({ list }) => {
      const said = valuesIn(list);
      const down = said[1] < said[0];
      const start = down ? [a] : sign === "+" ? [a, b] : [b];
      const end = sign === "-" && !down ? a : answer;
      return (sign === "+" ? !down : sign === "-") && said.every((n, i) => !i || n === said[i - 1] + (down ? -1 : 1)) && start.some((n) => Math.abs(said[0] - n) <= 1) && said.at(-1) === end;
    }),
    rule(`(?:counted|count|counting)(?<way>(?: (?:up|on|down|back|backwards?|forwards?))*)(?: by (?:ones|tens))?(?: (?<k>${NUM})(?: more)?)?(?: from (?<from>${NUM}))?(?: (?:to|until|till) (?<to>${NUM}))?${RESULT}`, (x) => counted(x)),
    rule(`${LEAD}(?<n>${NUM})(?: ,)?(?<why> for| from| by| when| if| with| because| cause| since)(?: (?:adding|added|add|doing|did|do|putting|put|using|used|subtracting|subtracted))*(?: (?<terms>${TERMS}))(?: together)?(?!${IS} #|${OP} #)`, ({ n, why, terms }, all) => {
      const read = worth(terms!);
      const value = first(n)!.n;
      if (value === answer && / (?:because|cause|since)$/.test(why!)) return alone(first(n)!, false) && sum(terms!, undefined);
      return !!read && !(/subtract/.test(all) && read.ops.includes("+")) && sum(terms!, first(n));
    }),
    rule(`(?<n>${NUM}) (?:is|equals|makes) (?<terms>${NUM}(?: plus| minus| times| divided by) ${NUM}|${NUM} and ${NUM}(?= ,|$))(?!${IS} #|${OP} #)`, ({ n, terms }) => sum(terms!, first(n))),
    rule(`(?:${ADDS} |did |do |doing |got |get |have |had |know |knew )*(?<terms>${TERMS})(?: together)?${RESULT}`, ({ terms, n, left }, all) => !left && (!/^put/.test(all) || / together/.test(all)) && sum(terms!, first(n))),
    rule(`${ADDS} (?<x>${NUM})(?: more)? (?:to|onto|on|with) (?<y>${NUM})${RESULT}`, ({ x, y, n, left }) => !left && (sign === "+" || sign === "-") && sum(`${x} and ${y}`, first(n))),
    rule(`${ADDS} (?<x>${NUM}) (?:to|onto|on) (?:both|each|them)(?: both| of them)*`, ({ x }) => { one.add(a + first(x)!.n); two.add(b + first(x)!.n); return sign === "-"; }),
    rule(`(?:drew|draw|drawing|used|using) ${PLACE}(?: and)? ${PLACE}`, () => true),
    rule(`(?:made|make|making) (?:#10|#1 tens)(?!${IS} #|${OP} #)`, () => sign === "+" && carries(10)),
    rule(`(?:can't|cannot|couldn't) (?:take|do|subtract)(?: away)? (?<x>${NUM})(?: away)? from (?<y>${NUM})`, ({ x, y }) => borrows && first(x)!.n === b % 10 && first(y)!.n === a % 10),
    rule(`(?<x>${NUM}) less${RESULT}`, ({ x, n }) => !!n && onto(first(x)!.n, -1, first(n))),
    rule(`${ADDS} (?<list>${LIST})(?: together| back| (?:to|onto|on) (?:it|that))*${RESULT}`, ({ list, n, left }) => { const used = valuesIn(list); return !left && (used.length === 1 ? onto(used[0], 1, first(n)) : sum(used.map((x) => `#${x}`).join(" and "), first(n))); }),
    rule(`plus (?<x>${NUM})${RESULT}`, ({ x, n, left }) => !left && onto(first(x)!.n, 1, first(n))),
    rule(`(?:minus|less|take ?away|${TAKES})(?: away| off)? (?<x>${NUM})(?: away| off)?${RESULT}`, ({ x, n }) => (sign === "+" || sign === "-") && onto(first(x)!.n, -1, first(n))),
    rule(`(?<x>${NUM}) (?:from|less than) (?<y>${NUM})${RESULT}`, ({ x, y, n }) => take(first(x)!.n, first(y)!.n, first(n))),
    rule(`(?:${ADDS} |did |do |doing |started |start |begin |began |${TAKES} |with )*(?<place>${PLACE})(?: first| together| up| and)*(?:${IS}(?<list> ${NUM}(?: and ${NUM})?))`, ({ place, list }) => {
      const found = valuesIn(list);
      const at = WORTH[place!];
      if (found.length === 2) return [[a, b], [b, a]].some(([x, y]) => [x, y].every((n, i) => Math.floor(n / at) % 10 === found[i]));
      if (!inPlace(found[0], at)) return false;
      results.add(found[0]);
      return true;
    }),
    rule(`${LEAD}(?<n>${NUM}) (?:for|in|on|from) (?<place>${PLACE})`, ({ n, place }) => { const x = first(n)!.n; if (!inPlace(x, WORTH[place!])) return false; results.add(x); return true; }),
    rule(`(?<verb>added|add|adding|did|do|doing|started|start|starting|began|begin|subtracted|subtract|subtracting|took|take|taking|multiplied|multiply|divided|divide|used|use|looked)(?: (?:up|with|at|on|away|by))*(?: (?:${PLACE}|them|both|it|those|these|numbers|everything|all))(?:(?: ,)*(?: and)?(?: then)? (?:${PLACE}|them|both|numbers|everything|all|together|up|away|first))*${RESULT}`, ({ verb, n }, all) => operation(verb!) === sign && (n === undefined || (first(n)!.n === answer && !placesIn(all.replace(/#.*/, "")).length))),
    rule("(?:put|putting|combined|joined) (?:(?:them|both|it|those|these|numbers|everything|all|ones|tens) )+together", () => sign === "+"),
    rule(`(?<verb>added|add|adding|plus|subtracted|subtract|subtracting|minus|multiplied|multiply|divided|divide)(?! #)`, ({ verb }) => operation(verb!) === sign),
    rule(`(?<x>${NUM})(?: more)?${IS} (?<n>${NUM})`, ({ x, n }) => base() !== null && onto(first(x)!.n, 1, first(n))),
    rule(`${LEAD}(?<n>${NUM})${LEFT}`, ({ n, left }) => alone(first(n)!, !!left)),
  ];

  let holds = true;
  for (let at = 0; at < said.length;) {
    let end = 0;
    for (const [pattern, check] of rules) {
      pattern.lastIndex = at;
      const found = pattern.exec(said);
      if (!found) continue;
      end = pattern.lastIndex;
      if (!check(found.groups ?? {}, found[0])) {
        holds = false;
        if (/^(?:[a-z' ]+ )?#-?[\d.]+$/.test(found[0])) other ||= valuesIn(found[0]).some((n) => !close(n));
      }
      break;
    }
    if (!end) {
      const word = /\S+/y;
      word.lastIndex = at;
      const [token] = word.exec(said)!;
      if (!HARMLESS.has(token)) holds = false;
      end = word.lastIndex;
    }
    at = end + 1;
  }
  const ends = pending ?? last;
  const done = ends === answer || (sign === "-" && (ends === a || (results.has(answer % 10) && Number(ends) * 10 === answer - (answer % 10))));
  if (unfit) holds = false;
  if (strict && (owing || (stray && !done))) holds = false;
  if (linked && !done) { if (strict) holds = false; other ||= ends !== null && !near(ends); }
  return { holds, other };
}
