import { numbersIn } from "@/lib/maya-live-board";
import type { Operation } from "@/lib/question-package";

export const NUMBER = "(?:[\\d,.]+|(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\w+teen|\\w+ty|hundred|thousand|and)[ -]?)+)";
const FILL = "(?:(?:um+|uh+|hmm+|oh|so|well|okay|ok|yeah|and)[,.]? )*";
const HEDGE = "(?:i think|i guess|i believe|i'd say|maybe|probably|i'm (?:pretty |quite )?sure)";
const HEDGED = new RegExp(`(^|[.!?] )(${FILL})${HEDGE},? (?:that )?((?:(?:it's|it is|that's|the answer is) )?${NUMBER})(?=$|[.!,]| because\\b| cause\\b)`, "gi");
const HEDGED_AFTER = new RegExp(`^(${FILL}(?:(?:it's|it is|that's|the answer is) )?${NUMBER}),? ${HEDGE}(?=[.!]?$)`, "i");
const LEAD = "(?:(?:it's|it is|that's|that is|i got|i get|(?:the|my) answer is|that makes|it makes|it equals|equals) )?";
const ALONE = new RegExp(`^${FILL}${LEAD}${NUMBER}[.!]*$`, "i");
const SUM = /^(.*?)\s*(\+|-|−|–|×|\*|÷|\/|\b(?:plus|minus|times|divided by)\b)\s*(.*?)\s*(?:=|\b(?:is|makes|equals|gives)\b)\s*(.*)$/i;
const SIGNS: Record<string, string> = { plus: "+", minus: "-", "−": "-", "–": "-", times: "*", "×": "*", "divided by": "/", "÷": "/" };
const WORK: Record<string, (a: number, b: number) => number> = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b };
const REASON = /,? (?:because|cause|'cause|cuz|since) i ((?:added|add|moved|move|took|take|made|make|did|counted|count|split|broke|carried|carry|know|knew|borrowed|traded|multiplied|subtracted|divided) .*)$/i;
const TOLD = /\b(?:my|told|tell|said|says|guess\w*|mean|mom|dad|friend|he|she|they|you|cheat\w*|look\w*|calculator|no|not|wait|or|actually|wrong)\b|n't\b/i;

const WAITS = new Set(`um uh er hmm mm oh ah so well ok okay alright yes yeah yep sure ready cool right let me see think thinking i i'm i'll it it's that that's this is the my a an and
  try trying do doing give got get gives makes make made equals answer guess believe say maybe probably pretty quite wait hold on hang one second sec minute because 'cause cause cuz since
  plus minus times divided by add added adding take took taking away subtract subtracted multiply multiplied count counted counting move moved carry carried borrow borrowed split broke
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

const RESULT = new RegExp(`(?:=|\\b(?:it's|that's|is|makes|make|made|equals|gives|got|get|was)\\b),? *(${NUMBER})(?![\\p{L}\\d])`, "giu");
const MOVES = /\b(?:took|take|taking|moved?|gave|give|borrowed|split|broke|traded)\b/i;
const COUNTS = /\b(?:count(?:ed|ing)?|went up)\b/i;
const LESS = /\b(?:minus|subtract(?:ed|ing)?|take away|took away)\b|(?<=\d) ?[-−–] ?(?=\d)| [-−–] /i;
const TIMES = /\b(?:times|multipl\w+|groups of)\b|[×*]/i;
const CARRIES = /\b(?:carr(?:y|ied)|regroup\w*)\b/i;
const SMALL = 10;
function holds(why: string, answer: number, question: string): boolean {
  const said = why.replace(/(?<=\p{L})-(?=\p{L})/gu, " ");
  if (!numbersIn(said).length || trueStep(said.replace(/^\w+ /, ""), answer)) return true;
  const asked = sumOf(question.replace(/[?□_]+\s*$/, "0"));
  if (!asked) return false;
  const sides = [asked.a, asked.b];
  const known = new Set([...sides, answer]);
  let last: number | null = null;
  const comesTo = (text: string, n: number): boolean => {
    const used = numbersIn(text).map(Math.abs);
    const [a, b] = used;
    const from = last === null ? sides : [last];
    if (!used.length) return n === answer || known.has(n) || onTheWay(question, n) !== null;
    if (used.some((x) => x > SMALL && !known.has(x) && !inQuestion(question, x) && onTheWay(question, x) === null)) return false;
    const back = /\bfrom\b/i.test(text) && !COUNTS.test(text);
    if (used.length === 1) {
      if (TIMES.test(text)) return false;
      const steps = [...(LESS.test(text) || !MOVES.test(text) ? [] : [1, -1]), ...(LESS.test(text) ? [-1] : MOVES.test(text) ? [] : [1])];
      return from.some((x) => steps.some((sign) => x + sign * a === n));
    }
    if (TIMES.test(text)) return used.length === 2 && asked.sign !== "+" && asked.sign !== "-" && a * b === n;
    if (LESS.test(text) || (MOVES.test(text) && back)) return used.length === 2 && ((back ? b - a : a - b) === n || (back && !LESS.test(text) && sides.some((x) => x !== b && x + a === n)));
    return used.reduce((sum, x) => sum + x, 0) === n;
  };
  let at = 0;
  for (const x of said.matchAll(RESULT)) {
    const n = numbersIn(x[1]);
    if (n.length !== 1 || !comesTo(said.slice(at, x.index), n[0])) return false;
    known.add(last = n[0]);
    at = x.index + x[0].length;
  }
  const rest = said.slice(at);
  return (last !== null && comesTo(rest, answer)) || numbersIn(rest).every((n) => known.has(n) || inQuestion(question, n) !== null || (n === 1 && CARRIES.test(rest)));
}
export const againstReason = (text: string, question: string, answer: unknown) => typeof answer === "number" && !holds(REASON.exec(plainAnswer(text).trim())?.[1] ?? "", answer, question);

export function cleanAnswer(text: string, question: string): number | null {
  const plain = plainAnswer(text).trim();
  const said = plain.replace(REASON, "");
  const why = REASON.exec(plain)?.[1] ?? "";
  if (TOLD.test(plain.replace(/^i got\b/i, "")) || /[.!?]\s+\S/.test(plain) || plain.includes("?")) return null;
  if (ALONE.test(said) && numbersIn(said).length === 1) return holds(why, numbersIn(said)[0], question) ? numbersIn(said)[0] : null;
  const sum = sumOf(said);
  const asked = sumOf(question.replace(/[?□_]+\s*$/, "0"));
  return sum && asked && sum.a === asked.a && sum.b === asked.b && sum.sign === asked.sign && holds(why, sum.c, question) ? sum.c : null;
}

export function trueStep(text: string, answer: number): boolean {
  const sum = sumOf(text.trim());
  return sum !== null && sum.c !== answer && WORK[sum.sign](sum.a, sum.b) === sum.c;
}

const partsOf = (n: number) => { const tens = 10 ** Math.max(1, String(n).length - 1); return [n, n - (n % tens), n % tens, Math.ceil(n / 10) * 10, Math.floor(n / 10) * 10, n % 10]; };

export function inQuestion(question: string, value: number): string | null {
  const sum = sumOf(question.replace(/[?□_]+\s*$/, "0"));
  const from = sum && [sum.a, sum.b].find((n) => n === value || (Number.isSafeInteger(n) && n >= 10 && [n % 10, n - (n % 10), Number(String(n)[0])].includes(value)));
  return typeof from !== "number" ? null : from === value ? `${value} is in the question` : `${value} is a part of ${from}`;
}

export function onTheWay(question: string, value: number): string | null {
  const known = inQuestion(question, value);
  const sum = sumOf(question.replace(/[?□_]+\s*$/, "0"));
  if (known || !sum || (sum.sign !== "+" && sum.sign !== "-")) return known;
  const { a, b, sign } = sum;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 10 || b < 0) return null;
  for (const x of partsOf(a)) for (const y of b < 10 ? [b] : partsOf(b)) if (x > 0 && y > 0 && (x !== a || y !== b) && WORK[sign](x, y) === value) return `${x} ${sign === "+" ? "plus" : "minus"} ${y} is ${value}`;
  for (const n of [a, b]) if (n % 10 && Math.round(n / 10) * 10 === value) return `${value} is close to ${n}`;
  return null;
}
