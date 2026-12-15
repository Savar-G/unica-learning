// The plain positive clause forms of the board-ties reader (src/lib/maya/board-ties.ts, review of #1094 and #1096): a
// spoken number or place, and each form that reads one clause whole into one structured action. board-ties.ts reads
// every sentence and every board command with them.

/** One action as code reads it: `key` holds every field; `values` and `places` say what it names. */
export interface Action {
  key: string;
  values: number[];
  places: string[];
  /** An equation's parts, in order. */
  eq?: { operands: number[]; ops: string[]; result: number };
  /** #1096 review: where a written digit goes. "above" is the quotient row over a bracket; "below" is never that row. */
  at?: "above" | "below";
}

export const PLACES = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands"] as const;

/** A board column or a spoken place word ("ten", "ones", "ten_thousands") as a place, or null. */
export function placeOf(word: unknown): string | null {
  if (typeof word !== "string") return null;
  const w = word.replace(/_/g, " ").toLowerCase().trim().replace(/\s+/g, " ");
  const plural = w.endsWith("s") ? w : `${w}s`;
  return (PLACES as readonly string[]).includes(plural) ? plural : null;
}

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** A number as a clause says it ("45,672", "twelve", "forty-two", "three hundred five"), or null. */
export function toNumber(text: string): number | null {
  const t = text.trim();
  if (/^\d{1,3}(?:,\d{3})+$|^\d+$/.test(t)) return Number(t.replace(/,/g, ""));
  let total = 0;
  let part = 0;
  let last: "unit" | "ten" | "scale" | null = null;
  for (const w of t.split(/[- ]+/)) {
    const small = SMALL.indexOf(w);
    const ten = TENS.indexOf(w);
    if (small >= 0) { if (last === "unit") return null; part += small; last = "unit"; }
    else if (ten >= 0) { if (last === "unit" || last === "ten") return null; part += (ten + 2) * 10; last = "ten"; }
    else if (w === "hundred") { if (part === 0 || part >= 100) return null; part *= 100; last = "scale"; }
    else if (w === "thousand") { if (part === 0) return null; total += part * 1000; part = 0; last = "scale"; }
    else return null;
  }
  return last === null ? null : total + part;
}

const NUM_WORDS = [...SMALL, ...TENS, "hundred", "thousand"].join("|");
export const N = String.raw`(\d[\d,]*|(?:${NUM_WORDS})(?:[- ](?:${NUM_WORDS}))*)`;
export const OP_WORDS = String.raw`plus|minus|times|multiplied by|divided by|take away|[+\-−–×*÷/]|x`;
export const PL = String.raw`(hundred thousands?|ten thousands?|thousands?|hundreds?|tens?|ones?)`;
const AT = String.raw`(?: place| column)?`;
// "I'll write 4 in the ones." (the board writes for the child) reads as the same action; "we will" stays unread.
const WHO = String.raw`(?:(?:we|you|let's|let us|i'll|i will) )?(?:can )?`;

const OP_OF: Record<string, string> = { plus: "+", "+": "+", minus: "−", "take away": "−", "-": "−", "−": "−", "–": "−", times: "×", "multiplied by": "×", "×": "×", x: "×", "*": "×", "divided by": "÷", "÷": "÷", "/": "÷" };

/** An equation's action from its expression ("12 minus 8", "12 − 8") and result, or null when code cannot read it whole. */
export function equationAction(expression: string, result: string): Action | null {
  const parts = expression.trim().split(new RegExp(String.raw` (${OP_WORDS}) `));
  if (parts.length < 3 || parts.length % 2 === 0) return null;
  const operands = parts.filter((_, i) => i % 2 === 0).map(toNumber);
  const ops = parts.filter((_, i) => i % 2 === 1).map((o) => OP_OF[o]);
  const r = toNumber(result);
  if (r === null || operands.some((x) => x === null) || ops.some((o) => !o)) return null;
  const key = `equation|${operands.map((x, i) => (i === 0 ? String(x) : `${ops[i - 1]}${x}`)).join("")}=${r}`;
  return { key, values: [...(operands as number[]), r], places: [], eq: { operands: operands as number[], ops, result: r } };
}

export const write = (value: number | null, place: string | null | undefined, prep?: string): Action | null =>
  value === null || (place !== undefined && place !== null && !placeOf(place)) ? null : {
    key: `write|${value}|${place ? placeOf(place) : "-"}`, values: [value], places: place ? [placeOf(place)!] : [],
    ...(prep === "above" || prep === "over" ? { at: "above" as const } : prep === "under" || prep === "below" ? { at: "below" as const } : {}),
  };

export const trade = (fromPlace: string, give: number | null, toPlace: string, get: number | null): Action | null => {
  const from = placeOf(fromPlace);
  const to = placeOf(toPlace);
  return from && to && give !== null && get !== null ? { key: `trade|${give} ${from}|${get} ${to}`, values: [give, get], places: [from, to] } : null;
};

const divStepAction = (type: "div_product" | "div_diff", value: number | null, place: string | null | undefined): Action | null =>
  value === null || (place !== undefined && place !== null && !placeOf(place))
    ? null
    : { key: `${type}|${value}|${place ? placeOf(place) : "-"}`, values: [value], places: place ? [placeOf(place)!] : [] };

const divCombineAction = (digit: number | null, digitPlace: string, total: number | null, totalPlace: string): Action | null => {
  const p = placeOf(digitPlace);
  const tp = placeOf(totalPlace);
  if (digit === null || total === null || !p || p !== tp) return null;
  return { key: `div_combine|${digit}|${p}|${total}`, values: [digit, total], places: [p] };
};

/** The plain positive forms, each read whole into one action (anchored). Anything else is not read as positive. */
export const FORMS: { re: RegExp; read: (m: RegExpMatchArray) => Action | null }[] = [
  // An equation: "12 minus 8 is 4", "6 times 870 is 5220".
  { re: new RegExp(String.raw`^((?:${N.slice(1, -1)})(?: (?:${OP_WORDS}) (?:${N.slice(1, -1)}))+) (?:is|equals|makes|gives|=) ${N}$`), read: (m) => equationAction(m[1], m[2]) },
  // Writing a value: "write 4 in the ones", "write 2 above the tens", "4 goes in the ones place", "the ones digit is 4", "write 240".
  { re: new RegExp(String.raw`^${WHO}(?:write|put) (?:a |the )?${N}(?: (in|into|above|over|under|below) the ${PL}${AT})?$`), read: (m) => write(toNumber(m[1]), m[3] ?? null, m[2]) },
  { re: new RegExp(String.raw`^(?:the )?${N} goes (in|into|above|over) the ${PL}${AT}$`), read: (m) => write(toNumber(m[1]), m[3], m[2]) },
  { re: new RegExp(String.raw`^the ${PL} digit is ${N}$`), read: (m) => write(toNumber(m[2]), m[1]) },
  // A trade with both of its quantities: "we trade 1 ten for 10 ones", "we trade 10 ones for 1 ten".
  { re: new RegExp(String.raw`^${WHO}(?:trade|regroup|exchange|borrow|carry) (?:a |the )?${N} ${PL} (?:for|into) ${N} ${PL}$`), read: (m) => trade(m[2], toNumber(m[1]), m[4], toNumber(m[3])) },
  // #1096: long-division product, remainder and quantity-explained combine clauses (no unexplained bring-down).
  { re: new RegExp(String.raw`^${WHO}(?:subtract|take away) ${N}(?: ${PL})?$`), read: (m) => divStepAction("div_product", toNumber(m[1]), m[2] ?? null) },
  { re: new RegExp(String.raw`^(?:(?:leaving|that leaves|which leaves|with) ${N}(?: ${PL})?(?: left(?: over)?)?|${N}(?: ${PL})? (?:is |are )?left(?: over)?)$`), read: (m) => divStepAction("div_diff", toNumber(m[1] ?? m[3]), m[2] ?? m[4] ?? null) },
  { re: new RegExp(String.raw`^${WHO}(?:combine|add|include|write|put) (?:the )?${N} ${PL}(?: with (?:the )?${N} ${PL})? to make ${N} ${PL}$`), read: (m) => {
    const d = toNumber(m[1]);
    const extra = m[3] ? toNumber(m[3]) : null;
    const total = toNumber(m[5]);
    if (extra !== null && (placeOf(m[4]) !== placeOf(m[2]) || d === null || total === null || d + extra !== total)) return null;
    return divCombineAction(d, m[2], total, m[6]);
  } },
  { re: new RegExp(String.raw`^with (?:the )?${N} ${PL},? (?:we have|there (?:are|is)|that makes) ${N} ${PL}$`), read: (m) => divCombineAction(toNumber(m[1]), m[2], toNumber(m[3]), m[4]) },
  { re: new RegExp(String.raw`^${WHO}(?:move to|go to) (?:the )?${N} ${PL}$`), read: (m) => divCombineAction(toNumber(m[1]), m[2], toNumber(m[1]), m[2]) },
  // A place: "look at the ten thousands".
  { re: new RegExp(String.raw`^${WHO}(?:look at|see) the ${PL}${AT}$`), read: (m) => (placeOf(m[1]) ? { key: `place|${placeOf(m[1])}`, values: [], places: [placeOf(m[1])!] } : null) },
  // A chart and a division: "let's put 45,672 in a place value chart", "let's share 84 into 4 groups".
  { re: new RegExp(String.raw`^${WHO}(?:put|write) ${N} in (?:a|the) (?:place value |place-value )?(?:place )?chart$`), read: (m) => {
    const n = toNumber(m[1]);
    return n === null ? null : { key: `chart|${n}`, values: [n], places: [] };
  } },
  { re: new RegExp(String.raw`^${WHO}(?:share|divide|split) ${N} (?:into|by|between|among) ${N}(?: (?:equal )?groups)?$`), read: (m) => {
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    return a === null || b === null ? null : { key: `divide|${a}|${b}`, values: [a, b], places: [] };
  } },
];
