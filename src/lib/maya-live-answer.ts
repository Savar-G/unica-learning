import { numbersIn } from "@/lib/maya-live-board";
import { writings, writtenTrue, type Asked } from "@/lib/maya-live-written";
import type { Operation } from "@/lib/question-package";

export const NUMBER = "(?:[\\d,.]+|(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\w+teen|\\w+ty|hundred|thousand|and)[ -]?)+)";
const FILL = "(?:(?:um+|uh+|hmm+|oh|so|well|okay|ok|yeah|and)[,.]? )*";
const HEDGE = "(?:i think|i guess|i believe|i'd say|maybe|probably|i'm (?:pretty |quite )?sure)";
const HEDGED = new RegExp(`(^|[.!?] )(${FILL})${HEDGE},? (?:that )?((?:(?:it's|it is|that's|the answer is) )?${NUMBER})(?=$|[.!,]| because\\b| cause\\b)`, "gi");
const HEDGED_AFTER = new RegExp(`^(${FILL}(?:(?:it's|it is|that's|the answer is) )?${NUMBER}),? ${HEDGE}(?=[.!]?$)`, "i");
const LEAD = "(?:(?:it's|it is|that's|that is|i got|i get|(?:the|my) (?:final |whole )?answer is|that makes|it makes|it equals|equals) )?";
const ALONE = new RegExp(`^${FILL}${LEAD}${NUMBER}[.!]*$`, "i");
const SUM = /^(.*?)\s*(\+|-|−|–|×|\*|÷|\/|\b(?:plus|minus|times|divided by)\b)\s*(.*?)\s*(?:=|\b(?:is|makes|equals|gives)\b)\s*(.*)$/i;
const SIGNS: Record<string, string> = { plus: "+", minus: "-", "−": "-", "–": "-", times: "*", "×": "*", "divided by": "/", "÷": "/" };
const WORK: Record<string, (a: number, b: number) => number> = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b };
const DID = "(?:added|add|moved|move|took|take|made|make|did|counted|count|split|broke|used(?= (?:\\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|\\w+teen|\\w+ty)\\b))|put|wrote|started|carried|carry|know|knew|borrowed|traded|multiplied|subtracted|divided)";
const REASON = new RegExp(`,? (?:because|cause|'cause|cuz|since) i (${DID} .*)$`, "i");
const WHY = /\b(?:because|cause|'cause|cuz|since)\b,? (.*)$/i;
const STEPS = new RegExp(`(?:^|[.!,;] )(?:and |so |then |first )*i (${DID} .*)$`, "i");
const TOLD = /\b(?:my|told|tell|said|says|guess\w*|mean|mom|dad|friend|he|she|they|you|cheat\w*|look\w*|calculator|no|not|wait|or|actually|wrong)\b|n't\b/i;

const WAITS = new Set(`um uh er hmm mm oh ah so well ok okay alright yes yeah yep sure ready cool right let me see think thinking i i'm i'll it it's that that's this is the my a an and
  try trying do doing give got get gives makes make made equals answer guess believe say maybe probably pretty quite wait hold on hang one second sec minute because 'cause cause cuz since
  plus minus times divided by add added adding take took taking away subtract subtracted multiply multiplied count counted counting move moved carry carried borrow borrowed split broke wrote write put used use
  to from into up ten tens ones hundred then left over know go going hi hello maya please thanks thank you bye goodbye yay woohoo haha easy done finished did`.split(/\s+/));
const TURNS_BACK = /\b(?:no|not|nope|or|wait|actually|mean|oops|sorry)\b|n't\b/i;
const FAMILY = "(?:(?:step)?(?:mom|mum|dad|brother|sister|mother|father)|mommy|momma|mummy|mam|mama|daddy|dada|papa|pappy|gran|granny|grand(?:ma|pa|dad|mother|father|parent)|nan|nana|nanny|aunt|auntie|aunty|uncle|cousin|friend|sibling|babysitter|parent)s?\\b";
const PEOPLE = [
  `\\b(?:${FAMILY}|teachers?\\b)`,
  "\\b(?:calculator|phone|app|tablet|ipad|computer|laptop|google\\w*|siri|alexa|chat ?gpt|gpt|gemini|internet|online|website)\\b",
];
const TOLD_HELP = [
  "\\b(?:did|do|does|worked|solved|figured|wrote|found|counted|added) (?:it|that|this|them|all|some|part|the \\w+)\\b[^.?!]*\\bfor me\\b",
  `\\b(?:${FAMILY}|teachers?|tutor)(?:'s)? (?:and (?:i|me) )?(?:\\w+ ){0,3}(?:did|does|do it|do this|do that|worked|solved|figured|wrote|found|counted|added|helping|answer)\\b`, `\\b${FAMILY}(?:'s)? (?:\\w+ )?(?:taught|explained)\\b`, "\\b(?:teachers?|tutor) (?:\\w+ )?(?:taught|explained|went over|did) (?:(?:me|us) )?(?:this|that|it)\\b(?! way\\b)",
  `\\b(?:with|asked|from|had) (?:my |our |the )?(?:${FAMILY}|teachers?\\b|tutor\\b)`, "\\b(?:used|asked|with|from) (?:[\\w']+ ){0,3}(?:phone|app|tablet|ipad|computer|laptop|internet)\\b", "\\b(?:got|get|found|checked|did|saw|answer|typed|searched)\\b[^.?!]*\\b(?:phone|app|tablet|ipad|computer|laptop|internet|online)\\b",
  "(?<!\\b(?:i|you|it|question|page|problem|workbook) (?:just )?)\\b(?:told|tells|telling|said|says|showed|shows|showing|gave|gives|giving|helped|helps)\\b", "\\byou (?:just )?(?:told|showed|helped|gave)\\b",
  "\\b(?:got|had|used|with|from) (?:your|an?|some|the|that) (?:\\w+ )?(?:hints?|help)\\b", "\\bback of the (?:book|page|workbook)\\b", "\\b(?:was|were|is|it's|that's) written (?:on|in|at)\\b", "\\b(?:taught|teached) me\\b[^.?!]*\\b(?:this one|this question|this problem|the answer)\\b",
  "\\b(?:calculator|siri|alexa|chat ?gpt|gpt|gemini|google\\w*|website)\\b",
  "\\b(?:cheat\\w*|whispered|(?:got|had) (?:some |a little |a bit of )?help|(?:someone|somebody|another kid) (?:else )?(?:did|solved|wrote|worked)|already (?:written|filled|done)|(?:found|saw|got|read) (?:it|the answer) in|answer (?:was|is|'s) (?:in|on|written|already)|(?:used|asked|use|ask) (?:an? )?ai|(?:heard|seen|saw) (?:it|the answer)|copied|copy|copying|peek\\w*|looked|guess(?:ed|ing)|answer key|answer sheet|answers? (?:in|at|on|from) the|(?:in|at|from) the back|the answers)\\b",
];
const OUTSIDE = new RegExp([...TOLD_HELP, ...PEOPLE].join("|"), "i");
const TOLD_ONLY = new RegExp(TOLD_HELP.join("|"), "i");
const spoken = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^'(?!cause)|'$/g, "")).filter(Boolean);

export const ownTry = (text: string) => spoken(text).every((w) => WAITS.has(w) || numbersIn(w).length > 0) && !/\./.test(text.replace(/\.(?!\d)/g, ""));
export const turnsBack = (text: string) => TURNS_BACK.test(text.replace(/[’]/g, "'"));
export const toldHelp = (text: string) => TOLD_ONLY.test(text.replace(/[’]/g, "'"));
export const outsideHelp = (text: string) => OUTSIDE.test(text.replace(/[’]/g, "'"));

export const plainAnswer = (text: string) => text.replace(/[’]/g, "'").replace(/\bthe answer's\b/gi, "the answer is").replace(HEDGED, "$1$2$3").replace(HEDGED_AFTER, "$1");

export function sumOf(text: string): { a: number; sign: string; b: number; c: number } | null {
  const parts = SUM.exec(text.replace(/[.!]+$/, ""));
  if (!parts) return null;
  const [a, b, c] = [parts[1], parts[3], parts[4]].map((x) => (new RegExp(`^${FILL}${NUMBER}$`, "i").test(x.trim()) ? numbersIn(x) : []));
  const word = parts[2].toLowerCase();
  return a.length === 1 && b.length === 1 && c.length === 1 ? { a: a[0], sign: SIGNS[word] ?? word, b: b[0], c: c[0] } : null;
}

const SUM_SIGNS: Partial<Record<Operation["kind"], string>> = { add: "+", subtract: "-", multiply: "×", divide: "÷", "decimal-add": "+", "decimal-subtract": "-", "decimal-multiply": "×" };
export function sumText({ text, operation }: { text: string; operation: Operation }): string {
  const sign = SUM_SIGNS[operation.kind];
  return sign ? `${operation.operands[0]} ${sign} ${operation.operands[1]} = ?` : text;
}

const RESULT = new RegExp(`(?:=|\\b(?:it's|that's|is|are|makes|make|made|equals|gives|got|get|was)\\b),? *(${NUMBER})(?![\\p{L}\\d])`, "giu");
const HOW: [string, RegExp][] = [
  ["divide", /\b(?:divided?|dividing|shared)\b|[÷/]/i], ["times", /\b(?:times|multipl\w+|groups of|doubled?)\b|[×*]/i],
  ["less", /\b(?:minus|subtract(?:ed|ing)?|(?:take|took|taking)\b[^,]*\baway|less)\b|(?<=\d) ?[-−–] ?(?=\d)| [-−–] /i], ["move", /\b(?:took|take|taking|moved?|gave|give|borrowed|split|broke|traded)\b/i],
];
const givesTo = (step: string, result = "") => /\b(?:to|gave|give|put)\b/i.test(step) || /^ma[dk]e/i.test(result);
const COUNTS = /\bcount(?:ed|ing)?\b/i;
const NOT_THIS: Record<string, RegExp> = { "+": /\b(?:subtract\w*|minus\w*|multipl\w*|divid\w*)\b/i, "-": /\b(?:multipl\w*|divid\w*)\b/i, "*": /\b(?:subtract\w*|minus\w*|divid\w*)\b/i, "/": /\bmultipl\w*\b/i };
const FROM = /\b(?:from|off)\b/i;
const sumAsked = (question: string) => sumOf(question.replace(/[?□_]+\s*$/, "0"));
const apart = (text: string) => text.replace(/(?<=\p{L})-(?=\p{L})/gu, " ").replace(/\b(?:ten|10) ones\b/gi, "1 ten").replace(/\b(?:one|1) (ten|hundred)\b/gi, "1 $1s");
const SMALL = 10;
function placeTrue(step: string, n: number, { a, b, sign }: Asked): boolean | null {
  const [ones, tens] = [(a % 10) + (b % 10), Math.floor(a / 10) + Math.floor(b / 10)];
  const place = /\b(?:(ones)|tens)\b/i.exec(step);
  if (sign !== "+" || !place || a >= 100 || b >= 100) return null;
  return place[1] ? n === ones || n === ones % 10 : [tens, tens + Number(ones > 9)].some((x) => n === x || n === x * 10);
}
function holds(why: string, answer: number, question: string): boolean {
  const said = apart(why);
  const asked = sumAsked(question);
  if (!numbersIn(said).length) return !asked || (!NOT_THIS[asked.sign].test(said) && writtenTrue(writings(said), asked, answer));
  if (!asked || !writtenTrue(writings(said), asked, answer)) return false;
  const [one, two] = [asked.a, asked.b].map((n) => new Set(partsOf(n)));
  const results = new Set<number>();
  let last: number | null = null;
  let chained = false;
  const adds = asked.sign === "+" || asked.sign === "-";
  const near = (n: number) => n === answer || results.has(n) || onTheWay(question, n) !== null;
  const matched = (a: number, b: number) => (one.has(a) && two.has(b)) || (one.has(b) && two.has(a)) || results.has(a) || results.has(b);
  const comesTo = (text: string, n: number, result?: string): boolean => {
    const used = numbersIn(text).map(Math.abs);
    const [a, b] = used;
    if (!used.length) return near(n);
    if (used.some((x) => x > SMALL && !near(x))) return false;
    const how = HOW.find(([, words]) => words.test(text))?.[0] ?? "add";
    if (how === "divide" || how === "times") return !adds && used.length === 2 && (how === "times" ? asked.sign !== "/" && asked.sign !== "÷" && a * b === n : (asked.sign === "/" || asked.sign === "÷") && a / b === n);
    const back = FROM.test(text) && !COUNTS.test(text);
    if (asked.sign === "-" && COUNTS.test(text) && used.every((x) => x === asked.a || x === asked.b)) return near(n);
    if (used.length === 1) {
      const signs = how === "less" ? [-1] : how === "move" ? [1, -1] : [1];
      return (last === null ? [asked.a, asked.b] : [last]).some((x) => signs.some((sign) => x + sign * a === n)) && near(n);
    }
    if (how === "less" || how === "move" && back) {
      const whole = back ? b : a;
      if (asked.sign === "+" && ![asked.a, asked.b, ...results].includes(whole)) return false;
    }
    if (how === "less") return used.length === 2 && near(n) && (back ? b - a : a - b) === n;
    if (how === "move" && back) return used.length === 2 && near(n) && (b - a === n || (givesTo(text, result) && a < b && [asked.a, asked.b].includes(b) && asked.a + asked.b - b + a === n));
    if (used.reduce((sum, x) => sum + x, 0) !== n) return false;
    if (used.length === 2) return near(n) && (matched(a, b) || (n % 10 === 0 && [a, b].some((x) => x >= 10 && (x === asked.a || x === asked.b))));
    const tens = [asked.a, asked.b].map((x) => Math.floor(x / 10));
    const known = (x: number) => one.has(x) || two.has(x) || results.has(x) || tens.includes(x) || x === 1 || x === 10;
    const given = (x: number) => Number(one.has(x) || tens[0] === x) + Number(two.has(x) || tens[1] === x) + Number(results.has(x)) + Number((x === 1 || x === 10) && (asked.a % 10) + (asked.b % 10) >= 10);
    return used.every((x) => known(x) && used.filter((y) => y === x).length <= given(x)) && [n, n * 10].some((x) => x === answer || x === answer - (answer % 10)) && (tens.every((x) => used.includes(x)) || used.some((x, i) => used.some((y, j) => i !== j && matched(x, y))));
  };
  let at = 0;
  for (const x of said.matchAll(RESULT)) {
    const n = numbersIn(x[1]);
    const step = said.slice(at, x.index);
    if (n.length !== 1 || !comesTo(step, n[0], x[0])) return false;
    const used = numbersIn(step);
    if (chained && last !== answer && used.length !== 1 && !used.includes(last!)) return false;
    if (!used.length && n[0] !== answer && !placeTrue(step, n[0], asked)) return false;
    chained = used.length > 0 ? results.size > 0 && (used.length === 1 || used.some((u) => results.has(u))) : chained;
    results.add(last = n[0]);
    at = x.index + x[0].length;
  }
  const rest = said.slice(at);
  const left = numbersIn(rest);
  const wrongEnd = chained && last !== answer;
  if (!left.length) return !wrongEnd;
  const written = writings(rest).filter((x) => x.n.length && !x.again);
  const works = COUNTS.test(rest) || /\b(?:add(?:ed|ing)?|plus)\b|\+/i.test(rest) || HOW.some(([, words]) => words.test(rest));
  if (chained && last !== answer && left.length !== 1 && !left.includes(last!)) return false;
  if (!written.length) return left.length === 1 && left[0] === answer && !works ? !wrongEnd : comesTo(rest, answer);
  if (wrongEnd || written.length > 2 || new Set(written.map((x) => x.kind)).size < written.length) return false;
  return written.length === left.length;
}

const ONE = "(?:\\d+|(?:\\w+ty )?(?:one|two|three|four|five|six|seven|eight|nine)|ten|eleven|twelve|\\w+teen|\\w+ty)";
const TURNED = new RegExp(`(^|[.,;!?] |\\b(?:so|that|know|knew|because|then) )(${ONE}) (?:is|equals|makes) (${ONE} (?:plus|minus|times|\\+) ${ONE})\\b(?! (?:is|equals|makes)\\b)`, "gi");
const NAMED = new RegExp(`\\b(?:question|number|problem|page|grade|day|workbook) ${NUMBER}(?![\\p{L}\\d])`, "giu");
const MATHS = /[+×÷=*]|\b(?:plus|add(?:ed|ing)?|count(?:ed|ing)?)\b/i;
const WROTE = /\b(?:carr(?:y|ied)|regrouped|wrote|write)\b[^,.;]*?\band\b/gi;
const NEXT = /[,.;]|\b(?:so|then|because|if|when)\b/i;
function comesOut(text: string, n: number, known: readonly number[], gives: boolean): boolean {
  const used = numbersIn(text).map(Math.abs);
  const [a, b] = used;
  const how = HOW.find(([, words]) => words.test(text))?.[0] ?? "add";
  const back = FROM.test(text) && !COUNTS.test(text);
  if (used.length === 1) return known.some((x) => (how !== "less" && x + a === n) || (how !== "add" && x - a === n));
  if (how === "add") return used.reduce((sum, x) => sum + x, 0) === n;
  if (how === "move" && back && used.length < 4) return b - a === n || (gives && [...known, ...used.slice(2)].some((x) => x + a === n));
  if (used.length !== 2) return false;
  return how === "times" ? a * b === n : how === "divide" ? a / b === n : back ? b - a === n : a - b === n || (gives && a + b === n);
}
export function falseClaim(text: string, question: string, answer: unknown): boolean {
  if (typeof answer !== "number") return false;
  const said = apart(plainAnswer(text).replace(NAMED, " ")).replace(TURNED, "$1$3 is $2");
  const asked = sumAsked(question);
  if (asked && !writtenTrue(writings(said), asked, answer)) return true;
  if (asked && !text.includes("?") && !numbersIn(said).length && NOT_THIS[asked.sign].test(said)) return true;
  const known = asked ? [asked.a, asked.b] : [];
  let at = 0;
  for (const x of said.matchAll(RESULT)) {
    const step = said.slice(at, x.index).replace(WROTE, ",").replace(/[\s,.;]+$/, "");
    const results = numbersIn(x[1]);
    const used = numbersIn(step).length;
    const works = used > 1 || (used === 1 && known.length > 0 && (MATHS.test(step) || HOW.some(([, words]) => words.test(step))));
    if (asked && !used && results.length === 1 && !/^ (?:and|plus|ones|tens)\b/i.test(said.slice(x.index + x[0].length)) && placeTrue(`${step}${said.slice(x.index + x[0].length).split(NEXT)[0]}`, results[0], asked) === false) return true;
    if (works && results.length === 1 && ![step, step.split(NEXT).at(-1)!].some((y) => comesOut(y, results[0], known, givesTo(y, x[0])))) return true;
    known.push(...results);
    at = x.index + x[0].length;
  }
  return false;
}
export const againstReason = (text: string, question: string, answer: unknown) => typeof answer === "number" && !holds((WHY.exec(plainAnswer(text).trim()) ?? STEPS.exec(plainAnswer(text).trim()))?.[1] ?? "", answer, question);

export const bareAnswer = (text: string) => ALONE.test(plainAnswer(text).trim());
export function onlyExplains(text: string, question: string, answer: unknown, known: ReadonlySet<number>): boolean {
  const said = numbersIn(text);
  const last = said.at(-1);
  if (last === undefined || (said.length < 2 && !STEPS.test(text)) || !(last === answer || known.has(last) || onTheWay(question, last))) return false;
  return !turnsBack(text) && !falseClaim(text, question, answer) && !bareAnswer(text.replace(WHY, "").replace(/[\s,]+$/, ""));
}

export function cleanAnswer(text: string, question: string): number | null {
  const plain = plainAnswer(text).trim();
  const said = plain.replace(REASON, "");
  const why = REASON.exec(plain)?.[1] ?? "";
  if (TOLD.test(plain.replace(/^i got\b/i, "")) || /[.!?]\s+\S/.test(plain) || plain.includes("?")) return null;
  if (ALONE.test(said) && numbersIn(said).length === 1) return holds(why, numbersIn(said)[0], question) ? numbersIn(said)[0] : null;
  const sum = sumOf(said);
  const asked = sumAsked(question);
  return sum && asked && sum.a === asked.a && sum.b === asked.b && sum.sign === asked.sign && holds(why, sum.c, question) ? sum.c : null;
}

export function trueStep(text: string, answer: number): boolean {
  const sum = sumOf(text.trim());
  return sum !== null && sum.c !== answer && WORK[sum.sign](sum.a, sum.b) === sum.c;
}

const partsOf = (n: number) => { const tens = 10 ** Math.max(1, String(n).length - 1); return [n, n - (n % tens), n % tens, Math.ceil(n / 10) * 10, Math.floor(n / 10) * 10, n % 10]; };

export function inQuestion(question: string, value: number): string | null {
  const sum = sumAsked(question);
  const from = sum && [sum.a, sum.b].find((n) => n === value || (Number.isSafeInteger(n) && n >= 10 && [n % 10, n - (n % 10), Number(String(n)[0])].includes(value)));
  return typeof from !== "number" ? null : from === value ? `${value} is in the question` : `${value} is a part of ${from}`;
}

export function onTheWay(question: string, value: number): string | null {
  const known = inQuestion(question, value);
  const sum = sumAsked(question);
  if (known || !sum || (sum.sign !== "+" && sum.sign !== "-")) return known;
  const { a, b, sign } = sum;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 10 || b < 0) return null;
  for (const x of partsOf(a)) for (const y of b < 10 ? [b] : partsOf(b)) if (x > 0 && y > 0 && (x !== a || y !== b) && WORK[sign](x, y) === value) return `${x} ${sign === "+" ? "plus" : "minus"} ${y} is ${value}`;
  for (const n of [a, b]) if (n % 10 && Math.round(n / 10) * 10 === value) return `${value} is close to ${n}`;
  return null;
}
