// Each digit of a stack stands in the column of its place, ones under ones, and each digit in a bracket under its place of
// the answer area above. The places of a stack are those of the question, from its right end, and those of a bracket start
// at the left end of the area. Where the digits stand is what the typesetter reports.
import { BRACKET_SIGN, PRINT_RULES, type BookItem, type BracketFace, type ColumnFace, type DrawnText, type PageModel, type Region } from "../contract";
import { STACK_DIGIT_PITCH } from "../type-roles";
import { columnTrailingPlaces } from "../layout/decimal-stack-positions";
import { faceBlanks, STACK } from "./face-print";
import { EPSILON, near, right } from "./rects";
import { isDivisionReviewTemplate } from "../layout/division-continuations";
import type { PlacedText, PlacedTexts } from "./texts";

const PLACES = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];
const placeName = (place: number): string => `in the ${PLACES[place] ?? `place ${place + 1}`}`;
/** How far from the middle of its column a digit may stand, as a part of the width of a column. */
const ROOM = 0.02;

type Tell = (problem: string) => void;

/** The place of a drawn text, counted from the center of the ones, or null between two places. */
function placeOf({ start, end }: DrawnText, ones: number, width: number): number | null {
  const at = (ones - (start.x + end.x) / 2) / width;
  const place = Math.round(at);
  return Math.abs(at - place) <= ROOM && place >= 0 ? place : null;
}

const isLevel = (line: readonly PlacedText[]): boolean => line.length > 0 && line.every((t) => near(t.drawn.start.y, line[0].drawn.start.y));
const isLine = (line: readonly PlacedText[], wanted: readonly string[]): boolean => isLevel(line) && line.map((t) => t.drawn.text).join("\n") === wanted.join("\n");

function checkPlace(drawn: DrawnText, wanted: number, ones: number, pitch: number, name: string, tell: Tell): void {
  const place = placeOf(drawn, ones, pitch);
  if (place !== wanted) tell(`must have "${drawn.text}" of ${name} ${placeName(wanted)}, and it stands ${place === null ? "between two places" : placeName(place)}`);
}

/** The texts of a line from left to right, the last one in the ones. */
function checkLine(line: readonly PlacedText[], ones: number, pitch: number, name: string, tell: Tell, trailing = 0): void {
  line.forEach(({ drawn }, i) => checkPlace(drawn, line.length + trailing - 1 - i, ones, pitch, name, tell));
}

/**
 * The digits of a stack stand in the columns of their places, the ones `STACK.ones` left of the right end of the question,
 * at the pitch of a digit. The sign stands at the left of the lower line, left of every digit (Intro-final).
 */
function checkStack(face: ColumnFace, texts: readonly PlacedText[], tell: Tell): void {
  const { top, sign, bottom } = face;
  const [topTrailing, bottomTrailing] = columnTrailingPlaces(face);
  const lines = [[...top], [sign, ...bottom]];
  const [first, second] = [texts.slice(0, lines[0].length), texts.slice(lines[0].length)];
  if (!isLine(first, lines[0]) || !isLine(second, lines[1]) || !(first[0].drawn.start.y < second[0].drawn.start.y)) return tell(`must have its ${lines.flat().length} digits and signs in 2 lines, with each line level`);
  const ones = right(first[0].region.rect) - STACK.ones;
  const [operator, ...lower] = second;
  if ([...first, ...second].some((t) => !near(t.ink.rect.w, STACK_DIGIT_PITCH))) return tell("must use the digit pitch for its digits and its sign");
  checkLine(first, ones, STACK_DIGIT_PITCH, "its line 1", tell, topTrailing);
  checkLine(lower, ones, STACK_DIGIT_PITCH, "its line 2", tell, bottomTrailing);
  const leftmost = Math.min(...[...first, ...lower].map((t) => t.drawn.start.x));
  if (!(operator.drawn.end.x <= leftmost + EPSILON)) tell(`must have its sign "${sign}" left of every digit`);
}

/**
 * The digits inside a bracket stand in the first places of the area above, which begins over the first one. The number
 * outside and the sign stand left of them. The sign is a larger letter, so it has a line of its own.
 */
function checkBracket(face: BracketFace, texts: readonly PlacedText[], area: Region | undefined, tell: Tell, divisionReview = false): void {
  const inside = texts.slice(texts.length - face.inside.length);
  const [outside, sign] = texts.slice(texts.length - face.inside.length - 2);
  const isWhole = isLine(inside, [...face.inside]) && outside?.drawn.text === face.outside && sign?.drawn.text === BRACKET_SIGN && isLevel([outside, ...inside]);
  if (!isWhole || !area) return tell(`must have "${face.outside}" and the ${face.inside.length} digits of "${face.inside}" in one line below its answer area`);
  const { cell, bracket } = PRINT_RULES;
  const width = divisionReview ? area.rect.w / face.inside.length : cell.w;
  const left = area.rect.x;
  checkLine(inside, left + (face.inside.length - 0.5) * width, width, "its number inside", tell);
  const [signStart, signEnd] = [left - bracket.sign, left];
  if (!(outside.drawn.end.x <= signStart + EPSILON && sign.drawn.start.x >= signStart - EPSILON && sign.drawn.end.x <= signEnd + EPSILON)) tell(`must have "${face.outside}", then "${BRACKET_SIGN}", left of its number inside`);
  if (!(inside[0].drawn.start.y - inside[0].drawn.natural.above >= area.rect.y + area.rect.h)) tell("must have its number inside below its answer area");
}

/** The answer area of the first blank of a question. */
const areaOf = (page: PageModel, { id, face }: BookItem): Region | undefined => page.regions.find((r) => r.role === "answer" && r.item === id && r.part === faceBlanks(face)?.[0]);

export function checkPlaces(pages: readonly PageModel[], items: readonly BookItem[], { texts }: PlacedTexts): string[] {
  const problems: string[] = [];
  const ofItem = new Map<string | null, PlacedText[]>();
  for (const placed of texts) {
    if (placed.region.role === "question") ofItem.set(placed.region.item, [...(ofItem.get(placed.region.item) ?? []), placed]);
  }
  const itemOf = new Map<string | null, BookItem>(items.map((i) => [i.id, i]));
  for (const page of pages) {
    for (const { role, item: id } of page.regions) {
      const item = role === "question" ? itemOf.get(id) : undefined;
      if (!item) continue;
      const tell: Tell = (problem) => problems.push(`Page ${page.page}: question ${item.number} ${problem}.`);
      const texts = ofItem.get(id) ?? [];
      if (item.face.kind === "column") checkStack(item.face, texts, tell);
      if (item.face.kind === "bracket") checkBracket(item.face, texts, areaOf(page, item), tell, isDivisionReviewTemplate(page.template));
    }
  }
  return problems;
}
