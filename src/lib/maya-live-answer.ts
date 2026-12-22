import { numbersIn } from "@/lib/maya-live-board";

export const NUMBER = "(?:[\\d,.]+|(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\w+teen|\\w+ty|hundred|thousand|and)[ -]?)+)";
const FILL = "(?:(?:um+|uh+|hmm+|oh|so|well|okay|ok|yeah|and)[,.]? )*";
const HEDGE = "(?:i think|i guess|i believe|i'd say|maybe|probably|i'm (?:pretty |quite )?sure)";
const HEDGED = new RegExp(`(^|[.!?] )(${FILL})${HEDGE},? (?:that )?((?:(?:it's|it is|that's|the answer is) )?${NUMBER})(?=$|[.!,]| because\\b| cause\\b)`, "gi");
const HEDGED_AFTER = new RegExp(`^(${FILL}(?:(?:it's|it is|that's|the answer is) )?${NUMBER}),? ${HEDGE}(?=[.!]?$)`, "i");
const ALONE = new RegExp(`^${FILL}(?:(?:it's|it is|that's|that is|i got|i get|(?:the|my) answer is|that makes|it makes|it equals|equals) )?${NUMBER}$`, "i");
const TORN = /\b(?:no|not|wait|or|actually|wrong|friend)\b|n't\b/i;

export const plainAnswer = (text: string) => text.replace(/[’]/g, "'").replace(/\bthe answer's\b/gi, "the answer is").replace(HEDGED, "$1$2$3").replace(HEDGED_AFTER, "$1");

export function cleanAnswer(text: string, question: string): number | null {
  const plain = plainAnswer(text);
  if (TORN.test(plain)) return null;
  const said = plain.split(/,? (?:because|cause|'cause|cuz|since)\b/i)[0].split(/[.!?]+(?:\s+|$)/).map((x) => x.trim()).filter((x) => numbersIn(x).length > 0);
  if (said.length !== 1) return null;
  const numbers = numbersIn(said[0]);
  if (numbers.length === 1) return ALONE.test(said[0]) ? numbers[0] : null;
  const asked = numbersIn(question);
  return numbers.slice(0, -1).join() === asked.join() && /=|\b(?:is|makes|equals|gives)\b/i.test(said[0]) ? numbers.at(-1)! : null;
}

export function trueSum(numbers: readonly number[]): boolean {
  const [a, b, c] = numbers;
  return numbers.length === 3 && [a + b, a - b, a * b, a / b].includes(c);
}
