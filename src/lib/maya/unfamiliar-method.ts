import { operationText, type OperationPackage } from "@/lib/question-package";
import { saysStuck } from "./numbers";
import { answerReadWhole, fillerTurn } from "./session";
import { childFacts } from "./tutor";

export const UNFAMILIAR_METHOD = "The child has a way of working that today's checked steps do not cover, and there is no reviewed example of it. Do not guess how it works, call it wrong or move them to another way. Ask them to tell you the first thing they did. If they can't, or you still can't follow it, say so kindly and suggest a teacher or another grown-up look at it with them. Do not say the answer.";
export const UNEXPLAINED_METHOD = "The child can't say how their own way works, and today's checked steps do not cover it. Say kindly that you can't follow it yet, and suggest a teacher or another grown-up look at it with them. Do not guess how it works, move them to another way, do a step for them or say the answer.";

const TOOL = /\b(lattice|area model|bar model|tape diagram|ten[ -]frame|number bond|partial (?:sum|difference|product|quotient))s?\b/;
const NAMED = /\b(?:(?:different|another|special|new|own) way|method|strategy|trick)\b/;
const THEIRS = /\b(?:i|we|my|our)\b[^.!]*\b(?:us(?:e|ed|es|ing)|did|do|does|drew|made|tried|know|learned|learnt|taught|showed|shows)\b/;
const ASKS = /\?|\b(?:you|show me|teach me|want|help)\b/;
const NOT_THEIRS = /\b(?:not|never)\b|n't\b/;
const COVERED = /\b(?:borrow|carr[iy]|trad(?:e|ing)|regroup|column|stack|round|count|split|number line|ones\b|tens\b|times table|long (?:division|multiplication)|multiples)/;
const plain = (text: string) => text.toLowerCase().replace(/[’]/g, "'");
const UNSURE = /^(?:(?:um+|uh+|oh|well|hmm+|okay|ok)[\s,]+)*(?:i )?(?:(?:can't|cannot|don't|do not) remember|(?:can't|cannot) explain|forgot|dunno|(?:(?:i'm|am) )?(?:still |really )?not sure)(?: (?:it|that|(?:how|why)(?: it works)?|what i did(?: first)?|how i did it))?[\s.,!…]*$/;
const unsure = (sentence: string) => saysStuck(sentence) || UNSURE.test(plain(sentence).trim());
const sentences = (text: string) => text.split(/(?<=[.!])\s+|\n+/);
const beyondStuck = (text: string) => sentences(text).filter((x) => !unsure(x) && !fillerTurn(x) && !/^(?:i['’]m )?sorry\W*$/i.test(x)).join(" ").trim();

function checkedWork(pkg: OperationPackage, line: string): boolean {
  const question = ` ${pkg.text} ${operationText(pkg.operation)} `.replace(/[-–]/g, "−");
  return childFacts(pkg, line, (n) => answerReadWhole(pkg, line, n, true)).some((fact) => {
    const sum = fact.replace("The child said ", "").split(/ [=≠] |: /)[0];
    return /[:;] right for/.test(fact) || (/ [+−×÷] /.test(sum) && !question.includes(` ${sum} `));
  });
}

export function unfamiliarMethod(pkg: OperationPackage, said: string, childLines: readonly string[] = []): string[] {
  const own = beyondStuck(said);
  if (!own && !sentences(said).some(unsure)) return [];
  const line = own || (childLines.map(beyondStuck).findLast(Boolean) ?? "");
  const text = plain(line);
  const tool = TOOL.exec(text)?.[1];
  if (ASKS.test(plain(said)) || ASKS.test(text) || !(tool || NAMED.test(text)) || !THEIRS.test(text) || NOT_THEIRS.test(text) || COVERED.test(text)) return [];
  if (tool === "partial product" && pkg.steps.some((s) => s.kind === "partial-product")) return [];
  return checkedWork(pkg, line) ? [] : [own ? UNFAMILIAR_METHOD : UNEXPLAINED_METHOD];
}

export const withoutCause = (fact: string) => fact.replace(/: a likely mistake: .*?\.(?= |$)/, ".");
