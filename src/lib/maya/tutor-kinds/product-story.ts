// A product word problem the multiplication kind (multiply.ts) can match to its operation (D-345, pre-launch review B):
// both numbers in the text, a product's words, and a closed final question that asks for the product.
import type { OperationPackage } from "@/lib/question-package";
import { countedInText, finalQuestion, isGroup, THING } from "./asks";

const operandsOf = (pkg: OperationPackage) => pkg.operation.operands as [number, number];

/** The whole numbers a text holds as digits ("1,340" is 1340), never parts of a bigger number. */
function textNumbers(text: string): number[] {
  return [...text.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/(?<![\d.])\d+(?![\d.])/g)].map((m) => Number(m[0]));
}

/** Words of a story that shares, splits or measures out: a division, never a product. */
const DIVISION_STORY = /\b(?:cut|cuts|piece|pieces|share|shares|shared|sharing|split|splits|equally|equal groups|divide|divides|divided|left over|leftover|each (?:get|gets|receive|receives)|how many (?:groups|teams|bags|boxes|rows|packs|jars|bins|pieces|times))\b/i;
/** Words of a story that puts equal groups together: a product. */
const PRODUCT_STORY = /\b(?:each|every|per|in all|altogether|groups? of|rows? of|packs? of|boxes? of|bags? of|sets? of|jars? of|times as many)\b|\bcan \d+ [a-z]+ (?:carry|hold)\b/i;

/**
 * Words of a story with another step than the product (pre-launch review B, F13: "10 counters are removed"): something
 * taken away, added or compared, or a number said in words. Such a story is not one product, so it does not fit.
 */
const OTHER_STEP = /\b(?:removes?|removed|takes? away|took away|taken|left|leftover|remains?|remaining|gives?|gave|given|away|sells?|sold|spends?|spent|eats?|ate|eaten|loses?|lost|breaks?|broke|broken|uses?|used|more|fewer|less|plus|minus|adds?|added|extra|another|then|half|halves|double|twice|triple|dozens?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?)\b/i;

/**
 * A word problem the kind can match to its operation: both numbers stand in the text and no other number does, it is
 * not about dice or chance, and its words are a product's (equal groups put together, and nothing shared, cut, split,
 * taken away or added). The kind reads no division story: one fits only as a printed division or a printed missing
 * factor (fail closed).
 */
export function story(pkg: OperationPackage): boolean {
  if (pkg.operation.kind !== "multiply") return false;
  const [a, b] = operandsOf(pkg);
  const nums = textNumbers(pkg.text);
  if (/\b(?:die|dice|roll|rolls|spinner|likely|chance)\b/i.test(pkg.text)) return false;
  if (/[=?]\s*$/.test(pkg.text.trim()) && /[×x÷+\-−]\s*\d|\d\s*[×x÷+\-−]/.test(pkg.text)) return false;
  if (!/[a-z]{3,}/i.test(pkg.text) || !nums.includes(a) || !nums.includes(b)) return false;
  // Every clause of the story is part of the one product: no third number and no step of another operation (F13).
  if (!nums.every((n) => n === a || n === b) || /\d\.\d/.test(pkg.text) || OTHER_STEP.test(pkg.text)) return false;
  return PRODUCT_STORY.test(pkg.text) && !DIVISION_STORY.test(pkg.text) && asksProduct(pkg.text, a, b);
}

/** The closed question forms of a product story; a printed number in a form must be one of the two factors. */
const PRODUCT_ASKS = [
  new RegExp(String.raw`^how many ${THING} (?:are there )?(?:in all|altogether|in total)$`),
  new RegExp(String.raw`^how many ${THING} is that(?: in all)?$`),
  new RegExp(String.raw`^how many ${THING} (?:are )?in (\d+) ${THING}$`),
  new RegExp(String.raw`^how many ${THING} can (\d+) ${THING} (?:carry|hold)$`),
];

/**
 * Pre-launch check 2: a product story's final question asks for the product, in a closed form, about the things the
 * groups hold (counted after a printed number, and not a group itself). "How many counters are in each box?" asks for
 * a factor, and "How many boxes in all?" counts the groups: both keep the controller.
 */
function asksProduct(text: string, a: number, b: number): boolean {
  const q = finalQuestion(text);
  if (q === null) return false;
  for (const re of PRODUCT_ASKS) {
    const m = re.exec(q);
    if (!m) continue;
    const n = m[2] === undefined ? null : Number(m[2]);
    // "in 5 bins", "can 140 buses carry": the number counts groups.
    return countedInText(text, m[1]) && !isGroup(m[1]) && (n === null || ((n === a || n === b) && isGroup(m[3])));
  }
  return false;
}
