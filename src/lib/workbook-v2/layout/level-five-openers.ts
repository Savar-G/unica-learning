// A Level 5 practice page that is the first page of its topic in a book, when the child repeats it and also when the child
// meets it for the first time. It prints a worked Solution above the questions it always had. The panel, its type and the questions are the approved ones; the rows start below the panel.
import type { AuthoredExample } from "../bank/authored-example";
import type { SnapshotSheet } from "../bank/snapshot";
import { answerLine, faceTokenText, LEVEL_FIVE_OPENERS, MIXED_DIVISION_OPENER, type Answer, type BookItem, type Face, type LevelFiveOpener } from "../contract";
import { seedFrom } from "../hash";
import { askedFacts, givesAway } from "./asked-facts";
import { ROWS_BOTTOM } from "./beside-frame";
import { divisionReview } from "./division-review";
import { authoredExampleFits, workedExample, type Worked } from "./example";
import type { ItemPlace, PageTemplate } from "./template-types";
import { exampleBox, movedDown, type CompactPanel } from "./variants";

/** The clear space between the panel and the first row, before the rows are fitted to the drawn text. */
const BELOW_PANEL = 8;
/** Leaves the answer boxes of a bracket row clear of the writing space above them. */
const BRACKET_ROW_GAP = 12;
/** The first row of a mixed page starts this far below the panel. */
const BELOW_DENSE_PANEL = 1.5;

/** The same page with a Solution panel on its front. The rows keep their boxes, and share the space that is left. */
export function underSolution(template: PageTemplate, id: LevelFiveOpener): PageTemplate {
  const example = exampleBox("front", LEVEL_FIVE_OPENERS[id].panel);
  const top = example.y + example.h + BELOW_PANEL;
  const front = template.sides.front;
  const rows = [...new Set(front.places.map(({ slot }) => slot.y))];
  const pitch = (ROWS_BOTTOM - top) / rows.length;
  const below = (place: ItemPlace): ItemPlace => {
    const moved = movedDown(place, top + rows.indexOf(place.slot.y) * pitch - place.slot.y);
    if (!("rewrite" in moved)) return moved;
    // The slot of a rewrite is its row, so it takes the new height of a row.
    const slot = { ...moved.slot, h: Math.min(moved.slot.h, pitch) };
    return { ...moved, slot, question: slot };
  };
  // The writing space of a bracket runs to the next row, so those places are laid out again from the new first row.
  const places = id === "example-book-division-review-2x3" ? divisionReview(false, top, BRACKET_ROW_GAP).sides.front.places
    : id === MIXED_DIVISION_OPENER ? movedDown(front.places, example.y + example.h + BELOW_DENSE_PANEL - front.places[0].slot.y)
    : front.places.map(below);
  return { ...template, id, sides: { ...template.sides, front: { ...front, example, places } } };
}

const PLACES = ["Ones", "Tens", "Hundreds"];

/** The written method: each digit times the one-digit number, with the carry of the place before it. */
function multiplySteps(number: string, times: number): string {
  let carry = 0;
  return [...number].reverse().map((digit, place) => {
    const total = Number(digit) * times + carry;
    const line = `${PLACES[place]}: ${digit} × ${times}${carry ? ` + ${carry}` : ""} = ${total}`;
    const last = place === number.length - 1;
    carry = Math.floor(total / 10);
    return `${line}${!last && carry ? `, carry ${carry}` : ""}.`;
  }).join(" ");
}

/** Long division: divide, keep what is left, then bring down the next digit. */
function divideSteps(inside: string, divisor: number): string {
  const lines: string[] = [];
  let left = 0;
  for (const [i, digit] of [...inside].entries()) {
    const part = 10 * left + Number(digit);
    if (lines.length === 0 && part < divisor && i < inside.length - 1) { left = part; continue; }
    left = part % divisor;
    lines.push(`${lines.length ? `Bring down ${digit}: ` : ""}${part} ÷ ${divisor} = ${Math.floor(part / divisor)}${left ? `, ${left} left` : ""}.`);
  }
  // One step says no more than the answer, so it shows the fact that the answer comes from.
  const quotient = Math.floor(Number(inside) / divisor);
  return lines.length > 1 ? lines.join(" ")
    : `${divisor} × ${quotient} = ${divisor * quotient}${left ? `. ${inside} - ${divisor * quotient} = ${left} left over` : `, so ${inside} ÷ ${divisor} = ${quotient}`}.`;
}

const printed = (face: Face): string => face.kind === "equation" ? face.tokens.flatMap(token => "blank" in token ? ["□"] : [faceTokenText(token)]).join("").replace(/\s/g, "") : "";

/** The Solution of a whole-number or rewrite question, with every number worked out from the question. */
export function practiceSolution({ face, answer }: Pick<Worked, "face" | "answer">): AuthoredExample | null {
  if (face.kind === "bracket") {
    const [quotient, remainder] = answer.parts.map(part => part.value);
    return { equation: `${face.inside} ÷ ${face.outside} = ${quotient}${Number(remainder) ? ` R ${remainder}` : ""}`, explanation: divideSteps(face.inside, Number(face.outside)) };
  }
  const line = printed(face);
  const result = answerLine(answer);
  const product = /^(\d{2,3})×(\d)=□$/.exec(line);
  if (product) return { equation: `${product[1]} × ${product[2]} = ${result}`, explanation: multiplySteps(product[1], Number(product[2])) };
  const fact = /^(\d+)÷(\d+)=□$/.exec(line);
  if (fact) return { equation: `${fact[1]} ÷ ${fact[2]} = ${result}`, explanation: `${fact[2]} × ${result} = ${fact[1]}, so ${fact[1]} ÷ ${fact[2]} = ${result}.` };
  const check = /^(\d+)×(\d)\+(\d)=□$/.exec(line);
  if (check) {
    const multiplied = Number(check[1]) * Number(check[2]);
    return { equation: `${check[1]} × ${check[2]} + ${check[3]} = ${result}`, explanation: `Multiply first: ${check[1]} × ${check[2]} = ${multiplied}. Then add: ${multiplied} + ${check[3]} = ${result}.` };
  }
  const rewrites = [...line.matchAll(/(\d+)\/(\d+)=□\/(\d+?)(?=$|\d+\/\d+=)/g)];
  return rewrites.length === answer.parts.length && rewrites.length > 0 ? rewriteSolution(face, answer) : null;
}

/** Equal fractions: the bottom number is multiplied, so the top number is multiplied by the same number. */
function rewriteSolution(face: Face, { parts }: Answer): AuthoredExample | null {
  if (face.kind !== "equation") return null;
  const terms = parts.map((part, i) => {
    const [source, , , , target] = face.tokens.slice(5 * i, 5 * i + 5);
    if (!("text" in source) || !target || !("text" in target)) return null;
    const [top, bottom] = source.text.split("/").map(Number);
    return { top, bottom, target: Number(target.text), factor: Number(target.text) / bottom, result: part.value };
  }).filter(term => term !== null);
  if (terms.length !== parts.length) return null;
  const equation = terms.map(({ top, bottom, target, result }) => `${top}/${bottom} = ${result}/${target}`).join(" and ");
  const [first] = terms;
  const explanation = terms.length === 1
    ? `${first.bottom} × ${first.factor} = ${first.target}, so multiply the top by ${first.factor} too: ${first.top} × ${first.factor} = ${first.result}.`
    : terms.map(({ top, bottom, target, factor, result }) => factor === 1 ? `${top}/${bottom} already has ${target} at the bottom.` : `${bottom} × ${factor} = ${target}, so ${top} × ${factor} = ${result}.`).join(" ");
  return { equation, explanation };
}

/** A multiplication that the low panel of a mixed page can teach: three different digits, none of them 0, and a carry. */
const showsCarry = ({ equation, explanation }: AuthoredExample): boolean => {
  const number = /^([1-9]{3}) × \d = /.exec(equation)?.[1];
  return number !== undefined && new Set(number).size === 3 && explanation.includes("carry");
};

/**
 * A page with so many small one-number answers that every other question can share one. Only there, and on a page of single
 * rewrites, may the Solution have the same answer as a question, and still never the same fact: 40 ÷ 5 = 8 can stand
 * above 32 ÷ 4, but not above 40 ÷ 8.
 */
const SMALL_ANSWERS = "book-facts-2x8";
/** A page of small facts can use most of them, so its Solution needs more tries than a page of large numbers. */
const TRIES = 200;

/** One more question of the page as its Solution. No line of it shows a fact that the book asks (`asked`). */
export function repeatedPageSolution(sheet: SnapshotSheet, items: readonly BookItem[], asked: ReadonlySet<string>, panel: CompactPanel): AuthoredExample | null {
  const box = exampleBox("front", panel);
  const solve = (worked: Worked): AuthoredExample | null => {
    const solution = practiceSolution(worked);
    if (!solution || givesAway(solution, asked) || !authoredExampleFits(box, solution)) return null;
    return panel !== "dense-fraction" || showsCarry(solution) ? solution : null;
  };
  const accept = (worked: Worked) => solve(worked) !== null;
  const worked = workedExample(sheet, "front", items, { accept, tries: TRIES }) ??
    (sheet.front.template.id === SMALL_ANSWERS ? workedExample(sheet, "front", items, { allowSharedAnswer: true, accept, tries: TRIES }) : null);
  return worked ? solve(worked) : null;
}

/** The page of single rewrites of topic 5-4. It has only 26 questions, and a book that repeats the topic can ask them all. */
export const isSingleRewrites = ({ topic, front }: SnapshotSheet): boolean => topic.code === "5-4" && front.template.id === "fraction-rewrite-singles-2x6";

/**
 * The Solution of a page of single rewrites, from all of its questions. `pages` holds the questions of each page of the
 * book in order, and `page` is the place of this one. A question whose facts no page asks comes first. When there is none,
 * it is the one whose nearest use is the furthest away, and never one of this page or of a page beside it. The facing page
 * is one of those two. The bottom numbers stay those of the page.
 */
export function singleRewriteSolution(sheet: SnapshotSheet, pages: readonly (readonly BookItem[])[], page: number): AuthoredExample | null {
  const { shape, limits } = sheet.front.rows[0], box = exampleBox("front", "fraction");
  const asked = pages.map(items => new Set(items.flatMap(askedFacts)));
  const answers = new Set(pages[page].map(({ answer }) => answerLine(answer)));
  const choices = (shape.list?.(limits) ?? []).map(question => ({ face: shape.face(question), answer: shape.answer(question) })).flatMap(worked => {
    const solution = practiceSolution(worked);
    if (!solution || !authoredExampleFits(box, solution)) return [];
    const away = Math.min(...asked.flatMap((facts, i) => givesAway(solution, facts) ? [Math.abs(i - page)] : []));
    return away > 1 ? [{ solution, away, shared: answers.has(answerLine(worked.answer)), order: seedFrom(sheet.id, "solution", solution.equation) }] : [];
  });
  choices.sort((a, b) => a.away === b.away ? Number(a.shared) - Number(b.shared) || (a.order < b.order ? -1 : 1) : b.away - a.away);
  return choices[0]?.solution ?? null;
}
