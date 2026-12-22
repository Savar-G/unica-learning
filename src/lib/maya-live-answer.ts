import { numbersIn } from "@/lib/maya-live-board";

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
const REASON = /,? (?:because|cause|'cause|cuz|since) i (?:added|add|moved|move|took|take|made|make|did|counted|count|split|broke|carried|carry|know|knew|borrowed|traded) (.*)$/i;
const TOLD = /\b(?:my|told|tell|said|says|guess\w*|mean|mom|dad|friend|he|she|they|you|cheat\w*|look\w*|calculator|no|not|wait|or|actually|wrong)\b|n't\b/i;

const WAITS = new Set(`um uh er hmm mm oh ah so well ok okay alright yes yeah yep sure ready cool right let me see think thinking i i'm i'll it it's that that's this is the my a an and
  try trying do doing give got get gives makes make made equals answer guess believe say maybe probably pretty quite wait hold on hang one second sec minute because 'cause cause cuz since
  plus minus times divided by add added adding take took taking away subtract subtracted multiply multiplied count counted counting move moved carry carried borrow borrowed split broke
  to from into up ten tens ones hundred then left over know go going hi hello maya please thanks thank you bye goodbye yay woohoo haha easy done finished did`.split(/\s+/));
const TURNS_BACK = /\b(?:no|not|nope|or|wait|actually|mean|oops|sorry)\b|n't\b/i;
const OUTSIDE = new RegExp([
  "(?<!\\b(?:i|you|it|question|page|problem|workbook) (?:just )?)\\b(?:told|tells|said|says|showed|shows|gave|gives|helped|helps)\\b", "\\byou (?:just )?(?:told|showed|helped|gave)\\b",
  "\\b(?:mom|mum|mam|dad|papa|pap|mama|momm|mumm|dadd|gran|nan|aunt|uncle|brother|sister|cousin|friend|teacher|sibling|babysitter|parent)\\w*\\b",
  "\\b(?:calculator|phone|app|tablet|ipad|computer|laptop|google\\w*|siri|alexa|chat ?gpt|gpt|gemini|internet|online|website)\\b",
  "\\b(?:cheat\\w*|whispered|got help|had help|(?:used|asked|use|ask) (?:an? )?ai|(?:heard|seen|saw) (?:it|the answer)|copied|copy|copying|peek\\w*|looked|guess(?:ed|ing)|answer key|answer sheet|answers? (?:in|at|on|from) the|(?:in|at|from) the back|the answers)\\b",
].join("|"), "i");
const spoken = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^'(?!cause)|'$/g, "")).filter(Boolean);

export const ownTry = (text: string) => spoken(text).every((w) => WAITS.has(w) || numbersIn(w).length > 0) && !/\./.test(text.replace(/\.(?!\d)/g, ""));
export const turnsBack = (text: string) => TURNS_BACK.test(text.replace(/[’]/g, "'"));
export const outsideHelp = (text: string) => OUTSIDE.test(text.replace(/[’]/g, "'"));

export const plainAnswer = (text: string) => text.replace(/[’]/g, "'").replace(/\bthe answer's\b/gi, "the answer is").replace(HEDGED, "$1$2$3").replace(HEDGED_AFTER, "$1");

function sumOf(text: string): { a: number; sign: string; b: number; c: number } | null {
  const parts = SUM.exec(text.replace(/[.!]+$/, ""));
  if (!parts) return null;
  const [a, b, c] = [parts[1], parts[3], parts[4]].map((x) => (new RegExp(`^${FILL}${NUMBER}$`, "i").test(x.trim()) ? numbersIn(x) : []));
  const word = parts[2].toLowerCase();
  return a.length === 1 && b.length === 1 && c.length === 1 ? { a: a[0], sign: SIGNS[word] ?? word, b: b[0], c: c[0] } : null;
}

export function cleanAnswer(text: string, question: string): number | null {
  const plain = plainAnswer(text).trim();
  const said = plain.replace(REASON, "");
  if (TOLD.test(plain.replace(/^i got\b/i, "")) || /[.!?]\s+\S/.test(plain) || plain.includes("?")) return null;
  if (ALONE.test(said) && numbersIn(said).length === 1) return numbersIn(said)[0];
  const sum = sumOf(said);
  const asked = sumOf(question.replace(/[?□_]+\s*$/, "0"));
  return sum && asked && sum.a === asked.a && sum.b === asked.b && sum.sign === asked.sign ? sum.c : null;
}

export function trueStep(text: string, answer: number): boolean {
  const sum = sumOf(text.trim());
  return sum !== null && sum.c !== answer && WORK[sum.sign](sum.a, sum.b) === sum.c;
}
