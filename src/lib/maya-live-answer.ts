import { numbersIn } from "@/lib/maya-live-board";
import { timesSaid } from "@/lib/maya/times-said";
import { ASKS_HELP, GUESSED } from "@/lib/maya-live-words";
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
const TOLD = /\b(?:my|told|tell|said|says|guess\w*|mean|mom|dad|friend|he|she|they|you|cheat\w*|look\w*|calculator|no|not|wait|or|actually|wrong)\b|n't\b/i;

const WAITS = new Set(`um uh er hmm mm oh ah so well ok okay alright yes yeah yep sure ready cool right let me see think thinking i i'm i'll it it's that that's this is the my a an and
  try trying do doing give got get gives makes make made equals answer guess believe say maybe probably pretty quite wait hold on hang one second sec minute because 'cause cause cuz since
  plus minus times divided by add added adding take took taking away subtract subtracted multiply multiplied count counted counting move moved carry carried borrow borrowed split broke wrote write put used use
  to from into up ten tens ones hundred then left over know go going hi hello maya please thanks thank you bye goodbye yay woohoo haha easy done finished did`.split(/\s+/));
const TURNS_BACK = /\b(?:no|not|nope|or|wait|actually|mean|oops|sorry)\b|n't\b/i;
const FAMILY = "(?:(?:step)?(?:mom|mum|dad|brother|sister|mother|father)|mommy|momma|mummy|mam|mama|daddy|dada|papa|pappy|gran|granny|grand(?:ma|pa|dad|mother|father|parent)|nan|nana|nanny|aunt|auntie|aunty|uncle|cousin|friend|sibling|babysitter|parent)s?\\b";
const DIGIT = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand)";
const NOT_ME = "(?<!\\b(?:i|you|we) (?:just )?)\\b";
const PEOPLE = [
  `\\b(?:${FAMILY}|teachers?\\b)`,
  "\\b(?:calculator|phone|app|tablet|ipad|computer|laptop|google\\w*|siri|alexa|chat ?gpt|gpt|gemini|internet|online|website)\\b",
];
const TOLD_HELP = [
  "\\b(?:did|do|does|worked|solved|figured|wrote|found|counted|added) (?:it|that|this|them|all|some|part|the \\w+)\\b[^.?!]*\\bfor me\\b",
  `\\b(?:${FAMILY}|teachers?|tutor)(?:'s)? (?:and (?:i|me) )?(?:\\w+ ){0,3}(?:did|does|do it|do this|do that|worked|solved|figured|wrote|found|counted|added|helping|answer)\\b`, `\\b${FAMILY}(?:'s)? (?:\\w+ )?(?:taught|explained)\\b`, "\\b(?:teachers?|tutor) (?:\\w+ )?(?:taught|explained|went over|did) (?:(?:me|us) )?(?:this|that|it)\\b(?! way\\b)",
  `\\b(?:${FAMILY}|teachers?\\b|tutor\\b)(?:'s)? (?:\\w+ ){0,6}answers?\\b`, `${NOT_ME}(?:read|yelled|shouted|screamed|called|blurted|whispered|sent) (?:me |us |it |out |over )*(?:out )?(?:the |his |her |their )?answer\\b`, `${NOT_ME}(?:(?:yelled|shouted|screamed|blurted|whispered|called|texted|announced|mentioned) (?:me |us |it |out |over |to me |to us |it's |that )*(?!one (?:more|time|last))(?:\\d|${DIGIT}\\b)|blurted (?:it )?out\\b)`,
  `${NOT_ME}read (?:me |us |it |out,? |that )*(?:it's )?(?:\\d+|${DIGIT}(?:[ -]${DIGIT})*)(?=$|[.,!?]| (?:to|for) (?:me|us)\\b)`,
  `${NOT_ME}(?:read|sent|texted|passed|handed) (?:(?:it|this|that|them) )?(?:out )?(?:to )?(?:me|us)\\b,? (?:and )?(?:that )?(?:it's |it is |it was )?(?:\\d+|${DIGIT}(?:[ -]${DIGIT})*)(?=$|[.,!?])`,
  `\\b(?:with|asked|from|had) (?:my |our |the )?(?:${FAMILY}|teachers?\\b|tutor\\b)`, "\\b(?:used|asked|with|from) (?:[\\w']+ ){0,3}(?:phone|app|tablet|ipad|computer|laptop|internet)\\b", "\\b(?:got|get|found|checked|did|saw|answer|typed|searched)\\b[^.?!]*\\b(?:phone|app|tablet|ipad|computer|laptop|internet|online)\\b",
  "(?<!\\b(?:i|you|it|question|page|problem|workbook) (?:just )?)\\b(?:told|tells|telling|said|says|showed|shows|showing|helped|helps)\\b", `(?<!\\b(?:i|you|it|question|page|problem|workbook) (?:just )?)(?<!\\b(?:i|we) (?:took|take|moved|move|borrowed|split|broke)\\b[^.;?!]{0,40}\\b(?:and|then) (?:just )?)\\b(?:gave|gives|giving)\\b(?! (?:it|that|them|one|\\d+|${DIGIT}) (?:more )?to (?:the )?(?:\\d|${DIGIT}\\b))`, "\\byou (?:just )?(?:told|showed|helped|gave)\\b",
  "\\b(?:got|had|used|with|from) (?:your|an?|some|the|that) (?:\\w+ )?(?:hints?|help)\\b", "\\bback of the (?:book|page|workbook)\\b", "\\b(?:was|were|is|it's|that's) written (?:on|in|at)\\b", "\\b(?:taught|teached) me\\b[^.?!]*\\b(?:this one|this question|this problem|the answer)\\b",
  "\\b(?:calculator|siri|alexa|chat ?gpt|gpt|gemini|google\\w*|website)\\b",
  `${NOT_ME}(?:whispered|mouthed)\\b`, "\\b(?:cheat\\w*|(?:got|had) (?:some |a little |a bit of )?help|(?:someone|somebody|another kid) (?:else )?(?:did|solved|wrote|worked)|already (?:written|filled|done)|(?:found|saw|got|read) (?:it|the answer) in|answer (?:was|is|'s) (?:in|on|written|already)|(?:used|asked|use|ask) (?:an? )?ai|(?:heard|seen|saw) (?:it|the answer)|copied|copy|copying|peek\\w*|looked|guess(?:ed|ing)|answer key|answer sheet|answers? (?:in|at|on|from) the|(?:in|at|from) the back|the answers)\\b",
];
const OUTSIDE = new RegExp([...TOLD_HELP, ...PEOPLE].join("|"), "i");
const TOLD_ONLY = new RegExp(TOLD_HELP.join("|"), "i");
const PERSON = new RegExp(`\\b(?:${FAMILY}|(?:teachers?|tutor|he|she|they|who|someone|somebody|everyone|kids?|boy|girl)\\b)`, "i");
const GAVE_NUMBER = new RegExp(`([^.;?!]*?)\\b(?:gave|gives|giving) (?:(?:me|us|you) )?(?=\\d|${DIGIT}\\b)`, "gi");
const BY_MATH = new RegExp(`\\b(?:that|this|these|those|them|which|all)\\s*$|\\b(?:\\w+ing|sum|total|ones|tens|plus|minus|times|together|\\d+|${DIGIT})\\b`, "i");
const whoGave = (text: string) => text.replace(/[’]/g, "'").replace(GAVE_NUMBER, (all: string, lead: string) => (BY_MATH.test(lead) && !PERSON.test(lead) ? `${lead}made ` : all));
const spoken = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^'(?!cause)|'$/g, "")).filter(Boolean);

export const ownTry = (text: string) => spoken(text).every((w) => WAITS.has(w) || numbersIn(w).length > 0) && !/\./.test(text.replace(/\.(?!\d)/g, ""));
export const turnsBack = (text: string) => TURNS_BACK.test(text.replace(/[’]/g, "'"));
export const toldHelp = (text: string) => TOLD_ONLY.test(whoGave(text));
export const outsideHelp = (text: string) => OUTSIDE.test(whoGave(text));

const BIG = "(?:\\d{2,}(?:\\.\\d+)?|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen)";
const SAID_AGAIN = new RegExp(`^((?:(?:no|nope|wait|oh|actually)[,.]? )?${FILL}${LEAD})(${BIG})(?:[,.!]* (?:(?:yes|yeah|yep|no|um+|uh+|it's|that's|i got|i said|i think|i mean),? )*\\2)+([.!]*)$`, "i");
const POLITE = new RegExp(`(\\d|${DIGIT})(?:[,.!]* (?:okay|ok|(?:good ?)?bye(?:[ -]bye)?|thanks|thank you|see you(?: later)?)(?:,? maya)?)+[.!]*$`, "i");
const NO_STOP = new RegExp(`(\\d|${DIGIT}) (?=(?:no|nope|wait)[,.]? (?:\\d|${DIGIT}|it's|that's|i got|i mean)\\b)`, "gi");
export const plainAnswer = (text: string) => timesSaid(text).replace(/[’]/g, "'").replace(NO_STOP, "$1, ").replace(/\bthe answer's\b/gi, "the answer is").replace(POLITE, "$1").replace(HEDGED, "$1$2$3").replace(HEDGED_AFTER, "$1").replace(SAID_AGAIN, "$1$2$3");

export function sumOf(text: string): { a: number; sign: string; b: number; c: number } | null {
  const parts = SUM.exec(timesSaid(text).replace(/[.!]+$/, ""));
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

const sumAsked = (question: string) => sumOf(question.replace(/[?□_]+\s*$/, "0"));
export const bareAnswer = (text: string) => ALONE.test(plainAnswer(text).trim());

const SPOKEN = new RegExp(`\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\b${DIGIT}(?:(?:[ -]|(?<=hundred|thousand) and )${DIGIT})*\\b`, "g");
const N = "#\\d+(?:\\.\\d+)?(?!\\.?\\d)";
export { N as NUMBER_MARK };
const OP = "(?:plus|and|minus|take ?away|times|divided by)";
const TERMS = `${N}(?:,? ${OP} (?:the |another )?${N})+`;
const COMES_TO = "(?:,| and| so| then| together| altogether| all together| which| that| it| i| would)*(?: (?:is|are|was|be|equals?|makes?|made|gives?|gave|got|get|comes to|came to)| (?:that|it)'s)(?: me)?";
const SUMMED = new RegExp(`(?:(?<b>${N}) (?:away )?from (?<a>${N})|(?<terms>${TERMS}))${COMES_TO} (?<n>${N})`, "g");
const UNDONE = new RegExp(TERMS, "g");
const FOR_SUM = new RegExp(`(?<n>${N}),? (?:when|by|from|for|if|because|cause|'cause|cuz|since)(?: (?:i|you|we|did|do|doing|add|added|adding|put|the|it's|of))* (?<terms>${TERMS})`, "g");
const NEXT = "(?=$|\\s*[,.;!?]| (?:because|cause|'cause|cuz|since|so|and|but|then|now|i|it|that)\\b)";
const SMALL = "(?:um+|uh+|hmm+|oh|so|well|ok|okay|yeah|and|then|now|maybe)";
const CLAIMED = new RegExp(`\\b(?:it's|it is|it was|that's|that is|that was|it equals|equals|it makes|that makes|they make|it all makes|i got|i get|i have|make it|chang\\w* (?:it|that|this) to|(?:should|must|could|might|has to|have to) be|(?:comes|came|come) (?:out )?to|went with|ends? up (?:as|with|at)|i(?:'ll|'d)? say|i(?:'m|'ll| will)? (?:choose|choosing|pick|picking|put|putting|wrote|write|writing)(?: down)?)(?: (?:now|just|still|really))? (${N})${NEXT}`, "g");
const LONE = new RegExp(`(?<=^|[,.;!?])\\s*(?:${SMALL},? )*(${N})${NEXT}`, "g");
const LISTED = new RegExp(`${N}(?:,? (?:and |then )?${N}){2,}`, "g");
const EARLIER_ONE = "(?:(?:the|my|that|your) )?(?:very )?(?:(?:first|last|other|workbook|bigger|big|earlier|previous|old|real) (?:one|#1|question|problem|sum|page)|(?:first|other|workbook|earlier|previous|old) answer)";
const THIS_ONE = new RegExp(` ?\\b(?:for|on|in|to) (?:${EARLIER_ONE}|th(?:is|at) (?:#1|question|problem|sum))(?!\\w|\\.\\d)`, "g");
const EARLIER_IS = new RegExp(`\\b(?:(?:the|my|that|your) )?(?:very )?(?:first|last|other|workbook|bigger|big|earlier|previous|old|real) (?:one|question|problem|sum|page)(?:'s| (?:is|should be|must be|would be|has to be|equals|makes|comes to)| was(?= (?:(?:actually|really|just|probably|maybe) )*${NUMBER}(?:[.!?,]|$| (?:and|but|so|not|instead|because|cause|cuz|since|i|maybe|probably|now|right|or|actually|though|too)\\b)))(?= )`, "gi");
const EARLIER_GOT = new RegExp(`\\b(?:i got|i get|it's|it is|that's|that is)(?! ${NUMBER}[.!?,]* (?:(?:and|so|but) )?(?:then|after that|next|plus|i (?:added|carried|put|did))\\b)(?= ${NUMBER}(?:[.!?]|$| (?:because|cause|cuz|since|for|on|now|instead|maybe|probably|i (?:think|guess|believe|mean))\\b))`, "gi");
const EARLIER_CHANGED = new RegExp(`\\b(chang\\w*|switch\\w*) ${EARLIER_ONE}(?= to\\b)`, "gi");
const EARLIER_ASKED = new RegExp(`\\bis ${EARLIER_ONE}(?= ${NUMBER}(?:[.!?]|$))`, "gi");
const FOR_EARLIER = new RegExp(`\\b(?:for|on|in) ${EARLIER_ONE}\\b`, "i");
const ONLY_NAMED = new RegExp(`^[\\s,.;]*(?:(?:and|but|no|um+|uh+|i mean)[,.]? )*(?:for|on|in) ${EARLIER_ONE}[\\s,.!]*$`, "i");
const WHOLE_OF = `(?:the (?:whole|entire|question|problem|sum|end|workbook|page)\\b|this(?= ?(?:$|[.,!?]))|it\\b|all\\b|total\\b|everything\\b|sure\\b|real\\b|now\\b)`;
const OF_A_PART = `(?! ${OP} #| (?:when|if|at first|before|earlier|first)\\b| (?:for|to|in) (?!${WHOLE_OF}))`;
const GIVES = [
  `\\banswer(?:'s| is| was| would be| should be| comes to| equals)?(?: (?:now|just|still|really))? (${N})`,
  `(${N}) (?:is|as|for) (?:my|the) (?:(?!wrong|first|old|other|incorrect|ones|tens|part|step)\\w+ ){0,2}answer\\b`,
  `\\b(?:chang|switch)\\w* (?:(?:my|the) )?(?:(?:final |whole |first |last |old |other |earlier )?answer |mind )?(?:from ${N} )?to (?:an? )?(${N})`,
  `\\b(?:go|going|stick|sticking|stay|staying) with (?:the )?(${N})`,
  `\\bmake (?:that|my answer|the answer) (?:an? )?(${N})`,
  `\\b(?:got|get|it's|it is|that's|say|said) (${N}) instead\\b(?! of)`,
  `\\bi mean(?:t)?(?: to say)? (${N})`,
  `\\b(?:(?:did|do|added|add|counted|count|checked|check|worked|tried|try|went) (?:(?:it|them|that|this|everything|all|both|up|out|through|over|of|the (?:whole )?(?:thing|sum|question|problem)) )+again|(?:counted|checked|tried|started|did it|went) (?:again|over)|re-?(?:did|added|counted|checked|worked)(?! (?:the |my )?(?:ones|tens|first|second|part)))\\b[^;!?#]*\\b(?:got|get|getting|is|it's|makes|made|came to|comes to|was|said) (?:an? )?(${N})`,
  `\\b(?:(?:whole|entire|full|final) (?:thing|sum|problem|question|total|number|amount)|total)(?:'s| is| was| would be| should be| must be| comes to| equals| makes)?(?: (?:now|just|still|really))? (${N})`,
].map((x) => new RegExp(`${x}${OF_A_PART}`, "g"));
const NOT_NOW = /\b(?:thought|think|said|was|had|first|not|if)\b[^,.;!?]*$/;
const NO_LONGER = /\b(?:used to|before|earlier|thought|was|said|not|instead of|rather than)\b/;
const BACK_AGAIN = /\b(?:no|wait|actually|but|now|i mean|sorry|oops)\b/;
const TURNED = "(?:no+|nope|nah|or|and|wait|hold on|actually|oops|whoops|sorry|i mean|i meant|i think|i guess|maybe|perhaps|probably|is it|was it|it's|it is|it was|that's|should be|could it be|make (?:that|it)|(?:the|my) answer is|i got|um+|uh+|oh|so|well|hmm+|ok|okay)";
const TURNED_TO = new RegExp(`^[\\s,.;]*(?:${TURNED}[,.]* )+(${N})[\\s,.!?]*$`);
const EITHER = new RegExp(`(${N}),? or (?:(?:maybe|is it|was it|it's|perhaps|even) )*(${N})`, "g");
const SWAPPED = new RegExp(`(${N}),? (?:instead of|rather than) (${N})`, "g");
const LONG_AGO = /\b(?:at first|first (?:i )?(?:had|got|said|wrote|put)|earlier|before|used to|thought|almost|nearly|accidentally|by (?:accident|mistake))\b/;
const IN_ALL = "(?:altogether|all together|in total|in all)";
const ALTOGETHER = [`\\b${IN_ALL},?(?: (?:it's|it is|that's|that is|that makes|it makes|i got|i get|i have|there are|is|makes))+ (${N})`, `(${N}),? ${IN_ALL}\\b`,
  `(${N}),? for (?:the|my) (?:whole|entire|full) (?:thing|sum|question|problem|answer)\\b`, `(${N}),? for all of (?:it|them)\\b`, `\\ball of (?:it|them)(?: together)?(?:'s| is| makes| comes to) (${N})`, `\\b(?:it|they|that|this|everything|which)(?:'s)? all (?:together )?(?:adds? up to|added up to|comes? (?:out )?to|came (?:out )?to|makes?|made|equals?|is) (${N})`].map((x) => new RegExp(`${x}${OF_A_PART}`, "g"));
const OF_PLACE = /\b(?:ones|tens|units|hundreds)\b[^.;!?]*$/;
const THEN_MORE = /^[\s,.;]*(?:(?:and|so|but) )?(?:then|after that|next|plus|i (?:added|carried|put|did))\b/;
const CLAIMED_SUM = new RegExp(`\\b(?:it's|it is|that's|that is|i got|i get|answer is|equals) $`);
const DENIED = new RegExp(`,? ?\\b(?:not|isn't|wasn't|ain't) (?:really |actually |the |a )?(${N})`, "g");
const PART_FIRST = /\b(?:for|in|on|with) (?:just )?(?:the |my )?(?:ones|tens|units|hundreds|first (?:part|step|bit)|second (?:part|step|bit))\b[^.;!?]*$/;
const OLD_ONE = /\b(?:thought|(?<!\bi )said|was|were|had|first|if|used to|before|earlier|instead of|rather than|from|wrote|page|number|question|problem|grade|room|level|line|step)\b[^,.;!?]*$/;
const AGE = new RegExp(`\\b(?:i'm|i am|he's|she's|they're|(?:${FAMILY}) (?:is|was|has)) $|#\\d+:$`);
const WORKING = new RegExp(`\\b(?:${DID}|went|jumped|got to|rounded|need|needed|left)\\b`);
const DONE_AGAIN = /\b(?:again|re-?(?:did|do|counted|checked|added|worked)|check(?:ed)?|mistakes?|messed up|wrong|instead|chang\w*|switch\w*|fix\w*)\b/;
const AFTER_IT = new Set("this that now again altogether total in instead because cause cuz since i it is so and but then for on all when if at or not really actually sorry maya please right too there here finally you to".split(" "));
const valueOf = (token: string) => Number(token.slice(1));

export function marked(text: string): string {
  const said = plainAnswer(text).toLowerCase().replace(/[‘]/g, "'").replace(SPOKEN, (x) => { const found = numbersIn(x); return found.length ? found.map((n) => `#${n}`).join(" ") : x; });
  return said.replace(/\+/g, " plus ").replace(/[×*]/g, " times ").replace(/[÷/]/g, " divided by ").replace(/=/g, " is ").replace(/[-−–‑](?=\s*#)/g, " minus ").replace(/\s+/g, " ").trim();
}
function valuesOf(terms: string, sign: string): { whole: number[]; parts: number[] } {
  const used = [...terms.matchAll(new RegExp(N, "g"))].map((x) => valueOf(x[0]));
  const ops = [...terms.matchAll(new RegExp(`(?<= )${OP}(?= )`, "g"))].map((x) => (x[0].startsWith("take") ? "-" : SIGNS[x[0]] ?? "and"));
  const ways = ["+", sign].map((and) => used.slice(0, -1).map((_, from) => used.slice(from + 1).reduce((sum, n, i) => WORK[ops[from + i] === "and" ? and : ops[from + i]](sum, n), used[from])));
  return { whole: ways.map((x) => x[0]), parts: ways.flat() };
}

function withoutSums(said: string, question: string, answer: number): { rest: string; wrong: boolean; sums: number[] } {
  const sign = sumAsked(question)?.sign ?? "+";
  const sums: number[] = [];
  let wrong = false;
  const summed = (...args: unknown[]) => {
    const { a, b, terms, n } = args.at(-1) as Record<string, string | undefined>;
    const { whole, parts } = terms ? valuesOf(terms, sign) : { whole: [valueOf(a!) - valueOf(b!)], parts: [valueOf(a!) - valueOf(b!)] };
    wrong ||= whole.includes(answer) && !parts.includes(valueOf(n!));
    return ";";
  };
  const rest = said.replace(SUMMED, summed).replace(FOR_SUM, summed).replace(UNDONE, (terms: string, at: number, all: string) => {
    const { whole } = valuesOf(terms, sign);
    if (!whole.includes(answer) && CLAIMED_SUM.test(all.slice(0, at))) sums.push(whole[0]);
    return whole.includes(answer) ? ";" : terms;
  });
  return { rest, wrong, sums };
}

interface Around { known: ReadonlySet<number>; step: boolean }

export const aboutEarlier = (text: string, question: string) => {
  const [said, asked] = [numbersIn(text), sumAsked(question)];
  return new RegExp(`\\b${EARLIER_ONE}\\b`, "i").test(text) || (!!asked && said.includes(asked.a) && said.includes(asked.b));
};

const CLAUSES = new RegExp(`[.,;!?]+(?:\\s+|$)|\\s+(?:and|but|so|then)\\s+(?=(?:(?:for|on|in) )?(?:this|that|it|i|my|the)\\b|(?:${NUMBER}) (?:${OP}|[-+×÷*]|for (?:this|(?:(?:the|my|that) )?(?:first|second|new|next|easy|easier|last|other) (?:one|question|problem|sum))\\b)|got\\b)|\\s+so\\s+(?=\\d)`, "i");
const THIS_NEW = /\b(?:this|new|second|next|easy) (?:one|question|problem|sum)\b|\b(?:and|but) this\b/i;
export function goesBack(text: string, before: readonly string[], question: string, answer: unknown, known: ReadonlySet<number>, easy?: unknown): boolean {
  const plain = text.replace(/[’]/g, "'");
  const last = (x: string) => numbersIn(x.replace(/\bone\b/gi, "")).at(-1);
  const whole = (x: string) => (FOR_EARLIER.test(x) ? x.replace(EARLIER_GOT, "the answer is") : x);
  const other = (x: string) => givesOther(whole(x.replace(/[’]/g, "'").replace(EARLIER_IS, "the answer is").replace(EARLIER_ASKED, "the answer is").replace(EARLIER_CHANGED, "$1 my answer")), question, answer, { known, step: false });
  const isStep = (n: number) => known.has(n) || onTheWay(question, n) !== null;
  const parts = plain.split(CLAUSES).filter((x, i, all) => aboutEarlier(x, question) && !THIS_NEW.test(x) && last(x) !== undefined && !(isStep(last(x)!) && THEN_MORE.test(all.slice(i + 1).join(" ").toLowerCase())));
  if (parts.some(other)) return true;
  if (last(plain) === easy) return false;
  if (aboutEarlier(text, question) && !THIS_NEW.test(text) && other(text)) return true;
  if (THIS_NEW.test(text) || !before.length) return false;
  if (ONLY_NAMED.test(text)) return last(before.at(-1)!) !== easy && other(`${before.at(-1)} ${text}`);
  const start = before.findLastIndex((_, i) => aboutEarlier(`${before.slice(i).join(" ")} ${text}`, question));
  const lead = before.slice(start).join(" ");
  return start >= 0 && numbersIn(lead.replace(/\bone\b/gi, "")).every((n) => numbersIn(question).includes(n)) && other(`${lead} ${text}`);
}

const NEW_ONE = "(?:(?:the|my|that|your|this) )?(?:new|second|next|easy|easier|extra|quick|little) (?:one|question|problem|sum)";
const NEW_IS = new RegExp(`\\b${NEW_ONE}(?:'s| (?:is|was|should be|must be|has to be|equals|makes|comes to))(?= )`, "gi");
const FOR_NEW = new RegExp(` ?\\b(?:for|on|in) ${NEW_ONE}\\b,?`, "gi");
export function changesNew(text: string, asked: { first: string; question: string }, answer: unknown, around: Around): boolean {
  const parts = text.replace(/[’]/g, "'").split(CLAUSES);
  const mine = parts.some((x) => THIS_NEW.test(x) && numbersIn(x.replace(/\bone\b/gi, "")).length) ? parts.filter((x) => THIS_NEW.test(x) || !aboutEarlier(x, asked.first)).join(". ") : text;
  return givesOther(mine.replace(NEW_IS, "the answer is").replace(FOR_NEW, ""), asked.question, answer, around);
}

export function changesAnswer(text: string, question: string, answer: unknown, around: Around): boolean {
  if (turnsBack(text) || !numbersIn(text).length) return true;
  const last = numbersIn(text).at(-1)!;
  if (typeof answer !== "number") return bareAnswer(text) || !(around.known.has(last) || onTheWay(question, last));
  return givesOther(text, question, answer, around);
}

export function givesOther(text: string, question: string, answer: unknown, { known, step }: Around): boolean {
  const all = marked(text).replace(THIS_ONE, "");
  const said = all.replace(DENIED, "");
  if (typeof answer === "number" && [...all.matchAll(DENIED)].some((x) => valueOf(x[1]) === answer)) return true;
  if (!LONG_AGO.test(all) && [...all.matchAll(SWAPPED)].some((x) => valueOf(x[1]) !== answer && valueOf(x[2]) === answer)) return true;
  const last = [...said.matchAll(new RegExp(N, "g"))].map((x) => valueOf(x[0])).at(-1);
  if (typeof answer !== "number" || last === undefined) return false;
  if ([...said.matchAll(EITHER)].some((x) => { const [a, b] = [valueOf(x[1]), valueOf(x[2])]; return a !== b && (a === answer || b === answer); })) return true;
  const given = GIVES.flatMap((x) => [...said.matchAll(x)]).filter((x) => valueOf(x[1]) !== answer && !(PART_FIRST.test(said.slice(0, x.index)) && onTheWay(question, valueOf(x[1])) !== null));
  if (last === answer) return given.some((x) => { const after = said.slice(x.index + x[0].length); return !NOT_NOW.test(said.slice(0, x.index)) && NO_LONGER.test(after) && !BACK_AGAIN.test(after); });
  if (given.length) return true;
  const turned = turnsBack(text) ? TURNED_TO.exec(said) : null;
  if (turned && valueOf(turned[1]) !== answer && !(step && known.has(valueOf(turned[1])))) return true;
  const small = (n: number) => n < 10 && answer >= 10;
  const other = (n: number) => n !== answer && !small(n) && !known.has(n) && onTheWay(question, n) === null;
  const { rest, wrong, sums } = withoutSums(said, question, answer);
  if (wrong || sums.some(other)) return true;
  const isStep = (n: number) => known.has(n) || onTheWay(question, n) !== null;
  if (ALTOGETHER.some((x) => [...rest.matchAll(x)].some((y) => {
    const [n, lead] = [valueOf(y[1]), rest.slice(0, y.index)];
    return n !== answer && !OF_PLACE.test(lead) && !(isStep(n) && (/\bfirst\b/.test(rest) || THEN_MORE.test(rest.slice(y.index + y[0].length))));
  }))) return true;
  const bare = new RegExp(`^[\\s,.;]*(?:${SMALL},? )*(?:(?:it's|it is|that's|that is|i got|i get|it equals|equals) )?(${N})[\\s,.!]*$`).exec(rest.replace(WHY, ""));
  if (bare) return valueOf(bare[1]) !== answer && !small(valueOf(bare[1])) && !(step && isStep(valueOf(bare[1])));
  const claims = [...rest.matchAll(CLAIMED), ...rest.replace(LISTED, ";").matchAll(LONE)].map((x) => valueOf(x[1]));
  if (claims.some(other)) return true;
  const loose = [...rest.matchAll(new RegExp(N, "g"))].at(-1);
  if (!loose || !other(valueOf(loose[0])) || OLD_ONE.test(rest.slice(0, loose.index)) || AGE.test(rest.slice(0, loose.index)) || (WORKING.test(rest) && !DONE_AGAIN.test(rest))) return false;
  const next = /^ ([\p{L}']+)/u.exec(rest.slice(loose.index + loose[0].length))?.[1];
  return !next || AFTER_IT.has(next) || question.toLowerCase().includes(next);
}

export function cleanAnswer(text: string, question: string): number | null {
  const plain = plainAnswer(text).trim();
  const said = plain.replace(REASON, "");
  if (TOLD.test(plain.replace(/^i got\b/i, "")) || /[.!?]\s+\S/.test(plain) || plain.includes("?")) return null;
  const [sum, asked] = [sumOf(said), sumAsked(question)];
  const value = ALONE.test(said) && numbersIn(said).length === 1 ? numbersIn(said)[0] : sum && asked && sum.a === asked.a && sum.b === asked.b && sum.sign === asked.sign ? sum.c : null;
  return value === null || withoutSums(marked(plain), question, value).wrong ? null : value;
}

const ENDS_IN = "(?:it's|it is|that's|that is|(?:it|that) (?:makes|equals|comes to|should be|must be|has to be)|(?:the|my) (?:final |whole )?answer is|i (?:got|get|have)|i changed (?:it|my answer) to)";
const LAST_CLAIM = new RegExp(`^(?:.*\\w[,.;!]*\\s+(?:so|and|then),? (?:(?:${SMALL}|i think),? )*(?:(?:${ENDS_IN}|got) )|.*\\w[,.;!]*\\s+so,? |.*\\w[,.;!]+\\s+(?:(?:${SMALL}|i think),? )*${ENDS_IN} |(?:(?:${SMALL}|i think),? )*${ENDS_IN} )(?:(?:now|just) )?(${NUMBER})(?: (?:now|then))?[.!]*$`, "i");
const NOT_THIS = new RegExp(`\\b(?:${EARLIER_ONE}\\b|(?:page|question|problem|number|grade|room|level|line|step) (?:\\d|${DIGIT}\\b))`, "i");
export function endClaim(text: string, question: string, answer: unknown): string | null {
  const plain = plainAnswer(text).trim();
  const found = LAST_CLAIM.exec(plain);
  const values = found ? numbersIn(found[1]) : [];
  if (!found || typeof answer !== "number" || answer < 10 || values.length !== 1 || values[0] !== answer || onTheWay(question, answer) !== null) return null;
  if (plain.includes("?") || turnsBack(plain) || outsideHelp(plain) || GUESSED.test(plain) || ASKS_HELP.test(plain) || LONG_AGO.test(plain.toLowerCase()) || NOT_THIS.test(plain)) return null;
  return withoutSums(marked(plain), question, answer).wrong ? null : `It's ${answer}.`;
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
