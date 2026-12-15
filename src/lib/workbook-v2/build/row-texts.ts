// Every text that a question of a row can print, at every place of its template, for the fit check of the bank. The widest
// question of a row has the most digits. It need not have the widest ones: "20" is wider than "10", and a row can print both.
import type { SnapshotRow } from "../bank/snapshot";
import { WORKING_MIXED, type Answer, type Face, type Ink, type Side } from "../contract";
import { fractionRowPlaces, type AssignedFractionSlots } from "../layout/authored-fraction-slots";
import { itemRegions } from "../layout/build-pages";
import { isGuidedFractionTemplate } from "../layout/guided-fraction";
import { matchesWorkingPlace } from "../layout/template-fit";
import { needsOf, placeProblem, questionText, type ItemPlace, type PageTemplate } from "../layout/templates";
import type { FlowInk, MathInk, TextInk } from "../checks/texts";
import { fillNotation } from "../notation";
import { divCheck } from "../shapes/div-check";
import { fractionAdd, fractionAddCarryOrReduce } from "../shapes/fraction-add";
import { fractionAddBothGuided, fractionAddGuided } from "../shapes/fraction-add-guided";
import { mulLine } from "../shapes/mul-line";
import { mulLineRecall } from "../shapes/mul-line-recall";
import { formsOf, type Shape, type ShapeSpace } from "../shapes/shape";
import { TYPE_ROLES } from "../type-roles";

/** A text in the place of one rectangle, as a problem names it. */
export interface RowText { ink: Ink; name: string; side: Side }
export interface RowTexts { texts: RowText[]; problems: string[] }

interface RowPlace { side: Side; place: ItemPlace; number: number }

interface Asked { face: Face; answer: Answer }
/** Questions that print in the same rectangles of a place, and what they print in each of them. */
interface Group extends Asked { texts: Set<string>[] }

const SIDES: readonly Side[] = ["front", "back"];
const DIGITS = [..."0123456789"];
// These spaces enumerate every printed form, independently of the selection seed.
const INLINE_INK_SPACES = new Set<Shape>([divCheck, mulLine, mulLineRecall]);
const FRACTION_INK_SPACES = new Set<Shape>([fractionAdd, fractionAddCarryOrReduce, fractionAddGuided, fractionAddBothGuided]);
// Large pools and layouts using a single math object keep their conservative width witnesses.
const MAX_EXACT_INK_CASES = 100_000;
/** How much wider than their sum two digits side by side can be, in parts of the size of the text, with the fonts of the engine. */
export const DIGIT_KERNING = 0.021;

/** The texts of one question at one place, with the names of their rectangles. Its number is not one of them. */
function printed(place: ItemPlace, asked: Asked, number: number): { name: string; ink: TextInk | MathInk | FlowInk }[] {
  return itemRegions(place, { id: "", number, ...asked }, (name) => name)
    .filter((r) => r.role !== "label")
    .flatMap((r) => r.ink.flatMap((ink) => (ink.kind === "text" || ink.kind === "math" || ink.kind === "flow" ? [{ name: r.id, ink }] : [])));
}

/** A text with each digit in the place of its digits. A number can have as many digits as the longest one of its question. */
function withEachDigit(text: string, longest: number): string[] {
  if (!/\d/.test(text)) return [text];
  const digits = /^\d+$/.test(text) ? "0".repeat(Math.max(text.length, longest)) : text;
  return DIGITS.map((d) => digits.replace(/\d/g, d));
}

/** A stack that fills its digit places in both lines: its widest question can have fewer digits in one line than another has. */
function fullest(face: Face, answer: Answer): Face {
  const places = needsOf(face, answer)["digit places"];
  return face.kind === "column" && places > face.sign.length ? { ...face, top: "0".repeat(places), bottom: "0".repeat(places - face.sign.length) } : face;
}

function* indexedInk(shape: Shape, space: ShapeSpace<unknown>): Iterable<Asked> {
  for (let i = 0; i < space.count; ++i) {
    const { question, answer } = space.at(i, "bank-text-width");
    yield { face: shape.face(question), answer };
  }
}

/** Group the row's texts by the geometry and typography that its questions draw. */
function groupsOf(cases: Iterable<Asked>, exact: boolean, template: PageTemplate, placesFor: (face: Face) => RowPlace[], problems: string[]): Group[] {
  const groups = new Map<string, Group>();
  for (const asked of cases) {
    const places = placesFor(asked.face);
    const problem = places.length === 0 ? "has no assigned places"
      : places.map(({ place, number }) => placeProblem(template, place, asked.face, asked.answer, number)).find(Boolean);
    if (problem) {
      if (problems.length === 0) problems.push(`the question ${questionText(asked.face, asked.answer)} ${problem}.`);
      continue;
    }
    const texts = printed(places[0].place, asked, places[0].number);
    const longest = needsOf(asked.face, asked.answer)["characters in a number"] ?? 0;
    const key = JSON.stringify(texts.map(({ ink }) => (ink.kind === "text" ? { ...ink, text: "" } : ink)));
    const group = groups.get(key) ?? { ...asked, texts: texts.map(() => new Set<string>()) };
    groups.set(key, group);
    texts.forEach(({ ink }, i) => {
      if (ink.kind !== "text") return;
      for (const text of exact ? [ink.text] : withEachDigit(ink.text, longest)) group.texts[i].add(text);
    });
  }
  return [...groups.values()];
}

export function rowTexts(row: SnapshotRow, template: PageTemplate, assigned?: AssignedFractionSlots | { side: Side; first: number }): RowTexts {
  const all = SIDES.flatMap(side => template.sides[side].places.map((place, i): RowPlace => ({ side, place, number: i + 1 })));
  const placesFor = (face: Face): RowPlace[] => template.id === WORKING_MIXED ? all.filter(({ place }) => matchesWorkingPlace(place, face))
    : assigned && "start" in assigned
    ? fractionRowPlaces(template, face, assigned).map(place => ({ ...place, side: assigned.side }))
    : assigned ? template.sides[assigned.side].places.slice(assigned.first, assigned.first + row.items)
    .map((place, i): RowPlace => ({ side: assigned.side, place, number: assigned.first + i + 1 }))
    : all;
  const problems: string[] = [];
  const texts: RowText[] = [];
  const { shape, limits } = row;
  const listed = shape.list?.(limits).map((question): Asked => ({ face: shape.face(question), answer: shape.answer(question) }));
  const printedAsFragments = INLINE_INK_SPACES.has(shape)
    || (FRACTION_INK_SPACES.has(shape) && isGuidedFractionTemplate(template.id));
  const space = !listed && printedAsFragments ? shape.space?.(limits) : undefined;
  const indexed = space && space.count <= MAX_EXACT_INK_CASES ? indexedInk(shape, space) : undefined;
  const exact = listed !== undefined || indexed !== undefined;
  const cases = listed ?? indexed ?? formsOf(shape, limits).map(({ question, answer }) => ({ face: fullest(shape.face(question), answer), answer }));
  for (const group of groupsOf(cases, exact, template, placesFor, problems)) {
    for (const { side, place, number } of placesFor(group.face)) {
      printed(place, group, number).forEach(({ name, ink }, i) => {
        if (ink.kind === "flow") {
          texts.push({ side, name, ink });
          return;
        }
        if (ink.kind === "math") {
          if (exact) texts.push({ side, name, ink });
          else for (const digit of DIGITS) {
            const notation = fillNotation(ink.notation, (text) => text.replace(/\d/g, digit));
            if (typeof notation === "string") problems.push(notation);
            else texts.push({ side, name, ink: { ...ink, notation } });
          }
          return;
        }
        // The list has the texts themselves. A text that stands for others leaves room for what their digits add.
        const room = exact ? 0 : DIGIT_KERNING * TYPE_ROLES[ink.role].size;
        for (const text of group.texts[i]) texts.push({ side, name, ink: { ...ink, text, rect: { ...ink.rect, w: ink.rect.w - room * Math.max(0, text.length - 1) } } });
      });
    }
  }
  return { texts, problems };
}
