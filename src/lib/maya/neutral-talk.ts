import { readNumbers } from "./numbers";

const set = (text: string) => new Set(text.trim().split(/\s+/));
const PLAIN = set(`
  a an the this that these those it it's its is are am was be been being do does did done doing have has had got get gets getting
  i i'm i'll i've i'd we we're we'll we've we'd you you're you'll you've you'd your yours me my mine our us let let's lets
  hi hey hello there here here's there's welcome back maya ai math tutor helper friend today again now so well okay ok alright all hmm and or for of on in at to with about from
  what what's which who where when why how how'd how's if can could will would shall may might want wanna like love ready sure yes yeah yep no nope not don't isn't
  first idea ideas thought thoughts guess start started starting begin try tried trying go going think thinking tell telling show showing say saying said talk talking walk through explain share hear hearing listen listening
  question problem workbook page word words sum answer solve figure figured out work working worked together one's own mind head way far much many altogether total
  take time rush hurry worry problem fine good great nice glad happy fun cool awesome sorry rough hard tricky feeling feel sounds sound make makes making equal equals value
  please thanks thank bye goodbye see later soon step thing something anything whenever know need read reading loud aloud hint hints any some just it'd that'd come up notice looking stuck alone yourself by`);
const OPERATIONS: [RegExp, Set<string>][] = [
  [/\+|\b(?:plus|add|adds|added|sum)\b/i, set("plus add adding adds added")],
  [/[-−–]\s*\d|\b(?:minus|subtract|difference|take away)\b/i, set("minus subtract subtracting difference away")],
  [/[×x*]\s*\d|\b(?:times|multiply|multiplied|product)\b/i, set("times multiply multiplying multiplied by product")],
  [/[÷/]\s*\d|\b(?:divide|divided|quotient)\b/i, set("divide dividing divided by quotient")],
];

const SHAPES: [RegExp, string][] = [
  [/\ball right\b|\bright now\b|^(?:yes|yeah|yep|that's)?,? ?right[,.!]/g, "ok"],
  [/\b(this|that) one\b/g, "$1"],
  [/\blook at (?=\S*\d|\w+(?:-| )?\w* (?:plus|minus|times)|this|the (?:question|problem|page))/g, ""],
  [/\b(?:question|page|grade) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, "question"],
  [/\b(want|wanna|try|do|for|on) (?:to try )?(?:a |another )?(?:(?:quick|last|new|easy|more) )?one(?: (?:quick|last|more|new)(?: one)?)?\b/g, "$1"],
  [/\b(tell me|say|any|hear) more\b/g, "$1"],
  [/\b(what|which|your|that|the|two|these|those) numbers?\b/g, "$1"],
  [/\bput (.+) together\b/g, "$1"],
  [/\bfind the (sum|total|answer)\b/g, "$1"],
  [/\b(?:next step|what's next)\b/g, "step"],
];
const plain = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'");
const numbersOf = (text: string): number[] => readNumbers(text, { operands: true }).values.flatMap((v) => (v.type === "number" ? [v.value] : []));
const wordsOf = (text: string) => plain(text).replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

const JOINS: [RegExp, RegExp][] = [
  [/\+|\bplus\b/i, /\s*\+\s*|\s+plus\s+|(?<!\b(?:between|difference|product|quotient)\b.*)\s+and\s+|(?<=\badd(?:ing)?\b.*)\s+to\s+/g],
  [/[-−–]\s*\d|\bminus\b/i, /\s*[-−–]\s*(?=\d)|\s+(?:minus|take away)\s+|(?<=\bdifference\b.*)\s+and\s+/g],
  [/[×x*]\s*\d|\btimes\b/i, /\s*[×x*]\s*(?=\d)|\s+(?:times|multiplied by)\s+|(?<=\bproduct\b.*)\s+and\s+/g],
  [/[÷/]\s*\d|\bdivided\b/i, /\s*[÷/]\s*(?=\d)|\s+divided by\s+|(?<=\bquotient\b.*)\s+and\s+/g],
];
const joins = (join: RegExp, text: string, [a, b]: number[]) => [...text.matchAll(join)].some((m) => {
  const left = text.slice(0, m.index), right = text.slice(m.index + m[0].length);
  const isNumber = (word: string | undefined) => !!word && numbersOf(word).length > 0;
  return isNumber(left.split(/[\s-]+/).at(-1)) && isNumber(right.split(/[\s-]+/)[0]) && numbersOf(left).at(-1) === a && numbersOf(right)[0] === b;
});

export function namesSum(question: string, sentence: string): boolean {
  const asked = numbersOf(question);
  const text = plain(sentence);
  const join = JOINS.find(([sign]) => sign.test(question))?.[1];
  if (join && asked.length === 2 && joins(join, plain(question), asked)) return joins(join, text, asked);
  return asked.length > 0 && asked.every((n) => numbersOf(text).includes(n));
}

export function neutralTalk(question: string, sentence: string): boolean {
  const text = SHAPES.reduce((x, [shape, to]) => x.replace(shape, to), plain(sentence));
  const asked = numbersOf(question);
  const said = numbersOf(text);
  if (said.length && (said.join() !== asked.join() || !namesSum(question, text))) return false;
  const own = new Set(wordsOf(question));
  const signs = OPERATIONS.flatMap(([sign, words]) => (sign.test(question) ? [...words] : []));
  return wordsOf(text).every((w) => PLAIN.has(w) || own.has(w) || signs.includes(w) || numbersOf(w).length > 0);
}
