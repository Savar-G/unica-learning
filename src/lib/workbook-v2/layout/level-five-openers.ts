// A Level 5 practice page that comes back as the first page of its topic in a book. It prints a worked Solution above the
// questions it always had. The panel, its type and the questions are the approved ones; the rows start below the panel.
import type { AuthoredExample } from "../bank/authored-example";
import type { SnapshotSheet } from "../bank/snapshot";
import { answerLine, faceTokenText, LEVEL_FIVE_OPENERS, MIXED_DIVISION_OPENER, type Answer, type BookItem, type Face, type LevelFiveOpener } from "../contract";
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

/** The sums of a Solution, each in one spelling: 3 × 12 and 12 × 3 ask the same question. */
const sumsOf = ({ equation }: AuthoredExample): string[] => equation.split(" and ").map(sum => {
  const [work, result] = sum.split(" = ");
  return `${work.split(" × ").sort().join(" × ")} = ${result}`;
});

/** A multiplication that the low panel of a mixed page can teach: three different digits, none of them 0, and a carry. */
const showsCarry = ({ equation, explanation }: AuthoredExample): boolean => {
  const number = /^([1-9]{3}) × \d = /.exec(equation)?.[1];
  return number !== undefined && new Set(number).size === 3 && explanation.includes("carry");
};

/** Pages with so many small one-number answers that every other question can share one. There only the question must be new. */
const SMALL_ANSWERS = new Set(["book-facts-2x8", "fraction-rewrite-singles-2x6"]);

/** One more question of the page as its Solution. */
export function repeatedPageSolution(sheet: SnapshotSheet, asked: readonly BookItem[], panel: CompactPanel): AuthoredExample | null {
  const onPage = new Set(asked.flatMap(item => { const solution = practiceSolution(item); return solution ? sumsOf(solution) : []; }));
  const box = exampleBox("front", panel);
  const solve = (worked: Worked): AuthoredExample | null => {
    const solution = practiceSolution(worked);
    if (!solution || sumsOf(solution).some(sum => onPage.has(sum))) return null;
    if (panel !== "dense-fraction") return solution;
    return showsCarry(solution) && authoredExampleFits(box, solution) ? solution : null;
  };
  const accept = (worked: Worked) => solve(worked) !== null;
  const worked = workedExample(sheet, "front", asked, { accept }) ??
    (SMALL_ANSWERS.has(sheet.front.template.id) ? workedExample(sheet, "front", asked, { allowSharedAnswer: true, accept }) : null);
  return worked && solve(worked);
}
