import { readNumbers } from "./numbers";

const set = (text: string) => new Set(text.trim().split(/\s+/));
const PLAIN = set(`
  a an the this that these those it it's its is are am was be been being do does did done doing have has had got get gets getting
  i i'm i'll i've i'd we we're we'll we've we'd you you're you'll you've you'd your yours me my mine our us let let's lets
  hi hey hello there here here's there's welcome maya ai math tutor helper friend today again now so well okay ok alright all hmm and or for of on in at to with about from
  what what's which who where when why how how'd how's if can could will would shall may might want wanna like love ready sure yes yeah yep no nope not don't isn't
  first idea ideas thought thoughts guess start started starting begin try tried trying go going think thinking tell telling show showing say saying said talk talking walk through explain share hear hearing listen listening
  question problem workbook page word words sum answer solve figure figured out work working worked together one's own mind head way far much many altogether total
  take time rush hurry worry problem fine good great nice meet glad happy fun cool awesome sorry rough hard tricky feeling feel sounds sound make makes making equal equals value
  please thanks thank bye goodbye see later soon step thing something anything whenever quick new final last shot solo challenge little bit help since know need read reading loud aloud hint hints any some just it'd that'd come notice look looking another stuck alone yourself by`);
const OPERATIONS = [
  set("plus add adding adds added more"), set("minus subtract subtracting difference away less fewer"),
  set("times multiply multiplying multiplied product double"), set("divide dividing divided quotient half"),
];

const SHAPES: [RegExp, string][] = [
  [/\bone (?:(?:quick|last|more|new|easy|easier) )?(?:try|question|problem|sum)\b/g, "try"],
  [/\b(come|coming) up (?=with\b)/g, "$1 "],
  [/\bwhat's up\b|\b(?:welcome|you're|we're|i'm|you are|we are) back\b/g, "hi"],
  [/\b(?:go|going|get|getting) back (?=to (?:the|your|our|this|that) (?:question|problem|page|workbook|sum)\b)/g, "go "],
  [/\b(?:try|do|want|for|here's) one(?: more)?(?=\s*(?:$|[.!?,:;…=-]|(?:on your own|by yourself|yourself|all by|alone|solo|before|if|now|today|together|with me|with us|for|like|just|real|quick|that|this|then|and then|and see|instead|when|okay|ok|so|where|together)\b))/g, "try"],
  [/\bone (?:quick|last|new|easy|easier) one\b/g, "try"],
  [/\b(how would you (?:start|begin)) (?:this|that) one\b(?=\s*(?:$|[.!?]))/g, "$1"],
  [/\b(here's|try|do|want|for) (?:(?:a|another|this|that) )?(?:quick |new |easy |easier )?one\b(?! (?:more|than|ten|and|plus|minus|times|from|after|up|back|in your head|on (?!your\b)|to (?!try\b|do\b)))/g, "$1"],
  [/\b(tell me|say|any|hear) more\b/g, "$1"],
  [/\b(what|which|your|that|the|two|these|those) numbers?\b/g, "$1"],
  [/\bput (.+) together\b/g, "$1"],
  [/\bfind the (sum|total|answer)\b/g, "$1"],
  [/\b(?:next step|what's next)\b/g, "step"],
  [/\bnext (?=(?:time|question|problem|page)\b)/g, ""],
];
const plain = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'");
const shaped = (text: string) => SHAPES.reduce((x, [shape, to]) => x.replace(shape, to), plain(text));
const numbersOf = (text: string): number[] => readNumbers(text, { operands: true }).values.flatMap((v) => (v.type === "number" ? [v.value] : []));
const markedWords = (text: string) => text.replace(/[^\p{L}\d<>.' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^['.]+|['.]+$/g, "")).filter(Boolean);
const wordsOf = (text: string) => plain(text).replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

const DIGIT_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand)";
const NUMBER = new RegExp(`\\d[\\d,]*(?:\\.\\d+)?|\\b${DIGIT_WORD}(?:(?:[ -]|(?<=hundred|thousand) and )${DIGIT_WORD})*\\b`, "g");
const marked = (text: string) => text.replace(NUMBER, (x) => { const n = numbersOf(x); return n.length === 1 ? `<${n[0]}>` : "<?>"; });

const SUMS: [RegExp, string[]][] = [
  [/\+|\bplus\b/i, ["add(?:ing)? A (?:and|to|with|plus) B", "sum of A and B", "A (?:\\+|plus|and) B"]],
  [/>\s*[-−–]\s*<|\bminus\b/i, ["(?:subtract|take away|subtracting|taking away) B from A", "difference (?:between|of) A and B", "A (?:[-−–]|minus|take away|subtract) B"]],
  [/>\s*[×x*]\s*<|\btimes\b/i, ["multiply(?:ing)? A (?:by|and) B", "product of A and B", "A (?:[×x*]|times|multiplied by) B"]],
  [/>\s*[÷/]\s*<|\bdivided\b/i, ["divid(?:e|ing) A by B", "quotient of A and B", "A (?:[÷/]|divided by) B"]],
];
const SUM_WORD = /[+×*÷=<>]|[-−–/]\s*(?=<|$)/;

function split(question: string, sentence: string): { sum: boolean; rest: string } | null {
  const asked = numbersOf(question);
  const forms = SUMS.find(([sign]) => sign.test(marked(plain(question))))?.[1];
  if (!forms || asked.length !== 2) return null;
  const text = marked(shaped(sentence));
  const [a, b] = asked.map((n) => `<${String(n).replace(".", "\\.")}>`);
  const spelled = forms.map((x) => x.replace("A", a).replace("B", b).replaceAll(" ", "\\s*"));
  const rest = text.replace(new RegExp(spelled.join("|")), " ").replace(/=\s*(?:[?□_]+|(?=[.!]*$))/g, " ");
  return { sum: new RegExp(spelled.join("|")).test(text), rest };
}
const changes = (text: string) => SUM_WORD.test(text) || wordsOf(text).some((w) => OPERATIONS.some((words) => words.has(w)));

const LEADS = set("so ok okay alright now here here's and it says hi hello hey the question problem is");
const STORY_ASKS = set("so ok okay alright now and what how many much who where when there does do did are is left you we have has the a");
const HINTS = set("together altogether total sum make makes making equal equals value word words");
const COMPARES = set("more less fewer left each all both together altogether total sum difference");
const TOGETHER = /\b((?:let's|we can|we'll|we could|can we|shall we) (?:look at|do|try|solve|read|work on|work out|figure out) (?:it|this|that|(?:this|the|that|our) (?:one|question|problem|page)|this try)|let's (?:work|try|think|start|figure (?:it|this) out|work (?:it|this) out)) together\b(?=\s*(?:$|[.!?,]))/g;
const TELLS = /\b(?:tak(?:e|es|en|ing)|from|start(?:s|ed|ing)?|shar(?:e|es|ed|ing)|in all|all of|(?:them|these|those|all) all|all (?:these|those|the|them)|how far)\b/;
const ORDER = /\b(?:the|that|this|which|last|first|final|new|next) (?:little )?bit\b|\b(?:last|final)\b.*\bfirst\b|\bfirst\b.*\blast\b|\b(?:start\w*|begin|go|going|try|trying|do|doing|out|on|solve|at|get|make) (?:with )?(?:the|that|this) (?:last|final|first|new|little) (?:things?|words?|sum)\b|\bat (?:first|the (?:start|beginning))\b|\bwhat (?:you|we|i)(?:'ve| have| had| got)\b(?! (?:to|done|tried|so far|got so far|in mind|thought|been|for me)\b)/;
const OVER_AGAIN = /\bagain and again\b/;
const THE_PROBLEM = "(?:the|your|our|this|that) (?:\\w+ )?(?:question|problem|page|workbook|book)";
const TALKS: [RegExp, string][] = [
  [new RegExp(`\\bread (?:it|this|that|${THE_PROBLEM}) from the (?:start|beginning)\\b|\\bfrom (?:here|now|you|the (?:start|beginning)|${THE_PROBLEM})\\b`, "g"), "here"],
  [/\btak(?:e|ing) (?:(?:all )?(?:your|the|as much) time|(?:it|this) (?:here|slow|easy)|(?:a|one|another) (?:(?:quick|little|good|close|closer|last|new) )?(?:look|moment|minute|second|guess|shot|try|break|breath))\b/g, "try"],
  [/\b(?:(?:would|should|could|can|will|shall) (?:you|we) (?:(?:want|like) to )?|(?:ready|want|like|going|able) to |did you )start(?: with(?=\s*(?:$|[.!?,;:])))?(?! with\b)\b/g, "try"],
  [new RegExp(`\\bstart(?:ing)? with (?:(?:it|this)(?=\\s*(?:$|[.!?,;:]))|${THE_PROBLEM}|(?:the|your|a|an) (?:first |own )?(?:idea|thought|guess|step|try)\\b|what(?:ever)? (?:you|we) (?:know|think|tried|did|feel)\\b)`, "g"), "try"],
  [/\b(?:start|started|starting)(?=\s*(?:$|[.!?,;:]|(?:now|again|over|together|whenever|when|there|here|by|thinking|working|talking|reading)\b))/g, "try"],
  [/\bshare (?=(?:your|what you(?:'re| are)? (?:think|thinking|thought|did|do|know|tried|try|found|see|notice|noticed|wrote|feel|came)|how you|(?:it|that|this) with me|with me)\b)/g, "tell "],
  [/\bhow far (?=(?:did|have|are|do) (?:you|we)\b)/g, "how "],
];
const SIGNED = /[+×*÷=]|\d\s*[-−–/]\s*\d/;
const isNumber = (word: string) => word.startsWith("<");

function readsOut(words: readonly string[], story: readonly string[]): boolean {
  let at = 0;
  let skipped = 0;
  for (const [i, w] of words.entries()) {
    const found = story.indexOf(w, at);
    if (found < 0) return false;
    if (i && found > at) {
      if (isNumber(w) || isNumber(words[i - 1]) || (i > 1 && story.slice(at, found).some(isNumber))) return false;
      skipped += found - at;
    }
    at = found + 1;
  }
  return words.some(isNumber) ? words.some((w) => !isNumber(w)) : words.length > 2 && skipped < 2;
}
function onlyReads(question: string, sentence: string): boolean {
  const story = markedWords(marked(plain(question)));
  const asked = new Set(markedWords(marked(plain(question)).split(/[.!]/).findLast((x) => x.includes("?")) ?? ""));
  const names = new Set((question.match(/\p{Lu}\p{L}+/gu) ?? []).map((x) => x.toLowerCase()));
  const says = shaped(plain(sentence).replace(TOGETHER, "$1")).replace(/\bword problem\b/g, "problem");
  if (SIGNED.test(says) || OVER_AGAIN.test(says) || /\bput\b.*\btogether\b/.test(plain(sentence))) return false;
  const talk = marked(TALKS.reduce((x, [shape, to]) => x.replace(shape, to), says));
  const ordered = (x: string) => { const list = markedWords(x); return ORDER.test(list.join(" ")) && !readsOut(list, story); };
  if (talk.split(/[.?!;:]+/).some((x) => x.includes(",") && ordered(x) && !x.split(",").some(ordered))) return false;
  return talk.split(/[.?!,;:]+|\band\b/).every((part) => {
    const words = markedWords(part);
    const neutral = (list: readonly string[]) => !TELLS.test(list.join(" ")) && !ORDER.test(list.join(" ")) && list.every((w) => PLAIN.has(w) && !HINTS.has(w));
    if (neutral(words)) return true;
    const how = words.findIndex((w, i) => w === "how" && /^(?:many|much)$/.test(words[i + 1] ?? ""));
    if (how >= 0 && neutral(words.slice(0, how)) && words.slice(how).every((w) => (COMPARES.has(w) ? asked.has(w) : !isNumber(w) && (STORY_ASKS.has(w) || asked.has(w) || names.has(w))))) return true;
    return readsOut(words, story) || readsOut(words.slice(words.findIndex((w) => !LEADS.has(w))), story);
  });
}

export function asksSum(question: string, sentence: string): boolean {
  const read = split(question, sentence);
  if (read) return read.sum && neutralTalk(question, sentence);
  const asked = numbersOf(question);
  return asked.length > 0 && neutralTalk(question, sentence) && asked.join() === numbersOf(shaped(sentence)).join();
}

export function neutralTalk(question: string, sentence: string): boolean {
  const read = split(question, sentence);
  if (!read) return onlyReads(question, sentence);
  if (changes(read.rest) || numbersOf(read.rest).length > 0) return false;
  const own = new Set(wordsOf(question));
  return wordsOf(read.rest).every((w) => PLAIN.has(w) || own.has(w));
}
