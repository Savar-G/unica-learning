import type { OperationPackage } from "@/lib/question-package";
import { childFacts, tutorKind } from "./tutor";

export const UNFAMILIAR_METHOD = "The child has a way of working that today's checked steps do not cover, and there is no reviewed example of it. Do not guess how it works, call it wrong or move them to another way. Ask them to tell you the first thing they did. If they can't, or you still can't follow it, say so kindly and suggest a teacher or another grown-up look at it with them. Do not say the answer.";

const TOOL = /\b(lattice|area model|bar model|tape diagram|ten[ -]frame|number bond|partial (?:sum|difference|product|quotient))s?\b/;
const NAMED = /\b(?:(?:different|another|special|new|own) way|method|strategy|trick)\b/;
const THEIRS = /\b(?:i|we|my|our)\b[^.!]*\b(?:us(?:e|ed|es|ing)|did|do|does|drew|made|tried|know|learned|learnt|taught|showed|shows)\b/;
const NOT_THEIRS = /\?|\b(?:not|never|you|show me|teach me|want|help)\b|n't\b/;
const COVERED = /\b(?:borrow|carr[iy]|trad(?:e|ing)|regroup|column|stack|round|count|split|number line|ones\b|tens\b|times table|long (?:division|multiplication)|multiples)/;

export function unfamiliarMethod(pkg: OperationPackage, said: string): string[] {
  const text = said.toLowerCase().replace(/[’]/g, "'");
  const tool = TOOL.exec(text)?.[1];
  if (!(tool || NAMED.test(text)) || !THEIRS.test(text) || NOT_THEIRS.test(text) || COVERED.test(text)) return [];
  if (childFacts(pkg, said).some((fact) => / [+−×÷] /.test(fact))) return [];
  const kind = tutorKind(pkg);
  const taught = JSON.stringify([kind.steps(pkg), kind.notes?.(pkg), kind.drawings(pkg)]).toLowerCase();
  return tool && taught.includes(tool) ? [] : [UNFAMILIAR_METHOD];
}
