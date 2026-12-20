import type { AuthoredExample } from "../bank/authored-example";
import { explicitDayPlanProblem, volumeSchedule } from "../assemble/physical-schedule";
import { dayLengths, endsLevel, isWholeDay } from "../assemble/plan-book";
import { FULL_WIDTH_WIDE_ANSWER, PRINT_RULES, tokenText, type BookItem, type Ink, type PageModel, type Rect, type Region, type RegionRole, type Side } from "../contract";
import type { SnapshotNote } from "../bank/snapshot";
import { regionalizeInk, regionalWording, sourceSpellingInk } from "../themes/regional-wording";
import { carryInk, itemRegions, noteInk } from "../layout/build-pages";
import { shiftInlineAnswerColumn } from "../layout/expression-places";
import { bookEquationRails } from "../layout/book-equation";
import { bookGuidedColumn } from "../layout/book-guided-fraction";
import { guidedFinalColumn } from "../layout/guided-fraction";
import { exampleInk, fixedWorkedExample, workedExample, type Worked } from "../layout/example";
import { canonicalJson } from "../hash";
import { carryPlaceOf } from "../layout/carry-place";
import { qrSquares } from "../layout/qr";
import { placeProblem, sidePlaces, type ColumnPlace, type ItemPlace, type PageTemplate } from "../layout/templates";
import { pagesPerDayOf, type BookCheckData, type BookCheckOptions, type CheckedSheet } from "./book-input";
import { tailOf } from "./blank";
import { finder, BOOK_PLACE, NONE, pagePlace, type BookFinding, type Place } from "./findings";
import { near } from "./rects";

const SIDES: readonly Side[] = ["front", "back"];
const timeLogOf = (page: PageModel) => page.captures.find((c) => c.kind === "time-log");

type LevelInput = Pick<BookCheckData, "snapshot" | "sheets" | "pages" | "items" | "dayPlan" | "region"> & BookCheckOptions;
type Wording = ReadonlyMap<string, string> | null;

function levelWording({ snapshot, region }: Pick<LevelInput, "snapshot" | "region">): Wording {
  return region !== undefined && snapshot.stories && snapshot.level.regionalSpelling ? regionalWording(snapshot.stories, region) : null;
}

export function checkLevel(input: LevelInput): BookFinding[] {
  const { snapshot, sheets, pages, items } = input;
  const wording = levelWording(input);
  const pagesPerDay = pagesPerDayOf(input);
  const found: BookFinding[] = [];
  const tell = finder("level", found);
  const rank = new Map([...snapshot.sheets.keys()].map((id, i) => [id, i]));
  const frontAt = (k: number): PageModel | undefined => pages.find((p) => p.sheetId === sheets[k]?.sheet.id && p.attempt === sheets[k]?.attempt && p.side === "front");
  const placeAt = (k: number, slot = "page"): Place => {
    const page = frontAt(k);
    return page ? pagePlace(page, slot) : { sheet: sheets[k]?.sheet.id ?? NONE, page: NONE, slot };
  };
  const outside = `is not a sheet of the snapshot "${snapshot.id}" of the child's level`;

  sheets.forEach(({ sheet }, k) => { if (!rank.has(sheet.id)) tell("in-level", placeAt(k), `the sheet ${outside}`); });
  const told = new Set(sheets.map((s) => s.sheet.id));
  for (const page of pages) {
    if (rank.has(page.sheetId) || told.has(page.sheetId)) continue;
    told.add(page.sheetId);
    tell("in-level", pagePlace(page), `the page's sheet ${outside}`);
  }
  for (const item of items) {
    if (rank.has(item.sheetId) || told.has(item.sheetId)) continue;
    told.add(item.sheetId);
    tell("in-level", { sheet: item.sheetId, page: NONE, slot: `slot-${item.number}` }, `the question's sheet ${outside}`);
  }
  pageOrder(sheets, pages, items, tell, wording);
  if (pagesPerDay === undefined) return found;

  let newSeen = false;
  let lastRepeat = -1;
  let lastNew = -1;
  sheets.forEach(({ sheet, attempt, practice }, k) => {
    const at = rank.get(sheet.id);
    if (at === undefined || practice) return;
    if (attempt >= 2) {
      if (newSeen) tell("repeats-first", placeAt(k), `attempt ${attempt} of this sheet comes after a new sheet, and repeats come first`);
      if (at <= lastRepeat) tell("order", placeAt(k), "this repeat comes after a repeat of a sheet that is later in the level");
      lastRepeat = Math.max(lastRepeat, at);
    } else {
      newSeen = true;
      if (at <= lastNew) tell("order", placeAt(k), "this new sheet comes after a new sheet that is later in the level");
      lastNew = Math.max(lastNew, at);
    }
  });

  if (!Number.isSafeInteger(pagesPerDay) || pagesPerDay < 2) {
    tell("pages-a-day", BOOK_PLACE, `pages a day must be a whole number, 2 or more, and it is ${pagesPerDay}`);
    return found;
  }
  if (input.dayPlan !== undefined) {
    const problem = input.book === "whole" && input.volume !== undefined
      ? "an explicit day plan belongs to one book and cannot be used with a split volume"
      : explicitDayPlanProblem(input.dayPlan, sheets.map((s) => s.startsDay));
    if (problem) tell("pages-a-day", BOOK_PLACE, problem);
    return found;
  }
  sheets.forEach((one, k) => { if (k === 0 && !one.startsDay) tell("pages-a-day", placeAt(k), "the first sheet of the book must start a day"); });
  const lengths = dayLengths(sheets.map((s) => s.startsDay));
  if (input.book === "whole" && input.volume !== undefined) {
    const expected = volumeSchedule(pagesPerDay, input.volume)?.lengths;
    if (!expected || expected.length !== lengths.length || lengths.some((n, i) => n !== expected[i]))
      tell("pages-a-day", BOOK_PLACE, "the days do not match this volume of the schedule");
    return found;
  }
  const last = sheets[sheets.length - 1];
  const ends = endsLevel(last && { sheetId: last.sheet.id, practice: last.practice === true }, snapshot);
  let start = 0;
  lengths.forEach((length, d) => {
    const first = start;
    start += length;
    if (isWholeDay(length, d === lengths.length - 1, sheets.length, pagesPerDay, d, ends)) return;
    const front = frontAt(first);
    const log = front ? timeLogOf(front) : undefined;
    tell("pages-a-day", placeAt(first, log ? tailOf(log.id) : "page"), `day ${d + 1} has ${2 * length} pages, and this book has ${pagesPerDay} pages a day`);
  });
  return found;
}

const PLACED: ReadonlySet<RegionRole> = new Set(["slot", "label", "question", "answer", "reach", "work"]);
const show = ({ x, y, w, h }: Rect) => `(${x}, ${y}, ${w} by ${h})`;
const sameRect = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

type Side4 = keyof Rect;
const WHOLE: readonly Side4[] = ["x", "y", "w", "h"];
const sameOn = (a: Rect, b: Rect, sides: readonly Side4[]) => sides.every((k) => near(a[k], b[k]));
function fittedSides(role: RegionRole, ink?: Ink): readonly Side4[] {
  if (role === "label") return ["x", "w", "h"];
  if (role === "work") return ["x", "y", "w"];
  if (role === "question") return ink === undefined || ink.kind === "flow" ? ["x", "w"] : WHOLE;
  return WHOLE;
}
const inkKind = (ink: Ink): string => canonicalJson({ ...ink, rect: null });
const inkName = (ink: Ink): string => (ink.kind === "text" ? `"${ink.text}" in the role "${ink.role}"` : ink.kind === "math" || ink.kind === "flow" ? `${ink.kind === "math" ? "notation" : "flow text"} in the role "${ink.role}"` : `a ${ink.kind}`);

function qrProblems(page: PageModel, template: PageTemplate): { slot: string; message: string }[] {
  const qr = page.regions.filter((r) => r.role === "qr");
  if (qr.length !== 1) return [];
  const [{ rect, ink }] = qr;
  const box = template.sides[page.side].frame.qr;
  const problem = (message: string) => [{ slot: "qr", message: `the QR code ${message}` }];
  if (!sameRect(rect, box)) return problem(`is at ${show(rect)}, and the template "${template.id}" puts it at ${show(box)}`);
  const squares = qrSquares(box, page.qr);
  if (typeof squares === "string") return problem(`cannot print its payload: ${squares}`);
  const same = ink.length === squares.length && squares.every((want, i) => inkKind(ink[i]) === inkKind(want) && sameRect(ink[i].rect, want.rect));
  return same ? [] : problem(`does not print the squares of its payload where the template "${template.id}" puts them`);
}

function partProblem(got: Region, want: Region, dy: number, fitted: boolean, template: string): string | null {
  const name = tailOf(want.id);
  const moved = (r: Rect): Rect => ({ ...r, y: r.y + dy });
  const sides = fitted ? fittedSides(want.role) : WHOLE;
  const b = moved(want.rect);
  if (!sameOn(got.rect, b, sides)) return `has "${name}" at ${show(got.rect)}, and its place on the template "${template}" puts it at ${show(b)}`;
  if (want.role !== "label" && want.role !== "question" && want.role !== "work") return null;
  if (got.ink.length !== want.ink.length) return `prints ${got.ink.length} inks in "${name}", and its place on the template "${template}" prints ${want.ink.length}`;
  for (const [i, wanted] of want.ink.entries()) {
    const ink = got.ink[i];
    if (inkKind(ink) !== inkKind(wanted)) return `prints ${inkName(ink)} in "${name}" where its place on the template "${template}" prints ${inkName(wanted)}`;
    const at = moved(wanted.rect);
    if (!sameOn(ink.rect, at, fitted ? fittedSides(want.role, wanted) : WHOLE)) return `prints ${inkName(ink)} of "${name}" at ${show(ink.rect)}, and its place on the template "${template}" puts it at ${show(at)}`;
  }
  return null;
}

function panelProblems(page: PageModel, template: PageTemplate, method: string | null, worked?: Worked | null, authoredExample?: AuthoredExample, wording: Wording = null): { slot: string; message: string }[] {
  const example = template.sides[page.side].example;
  const panels = page.regions.filter((r) => r.role === "example");
  const problem = (message: string) => [{ slot: "example", message: `the example panel ${message}` }];
  if (panels.length !== (example ? 1 : 0)) return problem(`prints ${panels.length} times, and the ${page.side} of the template "${template.id}" has ${example ? 1 : 0}`);
  const [panel] = panels;
  if (!panel || !example) return [];
  if (!sameRect(panel.rect, example)) return problem(`is at ${show(panel.rect)}, and the template "${template.id}" puts it at ${show(example)}`);
  const wanted = method === null ? exampleInk(example, null) : exampleInk(example, null, method);
  const inPlace = panel.ink.length >= wanted.length && wanted.every((want, i) => panel.ink[i].kind === want.kind && sameRect(panel.ink[i].rect, want.rect));
  if (!inPlace) return problem(`does not print its border and its label where the template "${template.id}" puts them`);
  const caption = panel.ink[1], want = wanted[1];
  const said = (ink: typeof caption) => (ink?.kind === "text" ? ink.text : "");
  if (said(caption) !== said(want)) return problem(`has the caption "${said(caption)}", and its side has "${said(want)}"`);
  if (worked === undefined && !authoredExample) return [];
  const all = exampleInk(example, worked ?? null, method ?? undefined, authoredExample);
  const same = wording ? canonicalJson(panel.ink) === canonicalJson(regionalizeInk(all, wording)) : canonicalJson(sourceSpellingInk(panel.ink)) === canonicalJson(sourceSpellingInk(all));
  return same ? [] : problem("does not print the working of the worked question of its side");
}

function noteProblems(page: PageModel, at: Rect | null, note: SnapshotNote | null): { slot: string; message: string }[] {
  const words = note?.text ?? null;
  const panels = page.regions.filter((r) => r.role === "note");
  const problem = (message: string) => [{ slot: "note", message: `the note ${message}` }];
  if (panels.length !== (at ? 1 : 0)) return problem(`prints ${panels.length} times, and the side has ${at ? 1 : 0}`);
  const [panel] = panels;
  if (!panel || !at) return [];
  if (!sameRect(panel.rect, at)) return problem(`is at ${show(panel.rect)}, and its side puts it at ${show(at)}`);
  const printed = panel.ink.flatMap((ink) => (ink.kind === "flow" ? ink.tokens.map(tokenText) : [])).join(" ");
  const wanted = [PRINT_RULES.note.lead, ...(words ?? "").split(/\s+/).filter(Boolean)].join(" ");
  if (printed !== wanted) return problem(`prints "${printed}", and its side has "${wanted}"`);
  const want = noteInk(at, words ?? "", note?.pair);
  const textOf = (ink: (typeof want)[number] | undefined) => (ink?.kind === "text" ? ink.text : null);
  const same = panel.ink.length === want.length && want.every((w, i) => panel.ink[i].kind === w.kind && sameRect(panel.ink[i].rect, w.rect) && textOf(panel.ink[i]) === textOf(w));
  return same ? [] : problem(note?.pair ? "does not print its worked pair as its side has it" : "prints more than its words");
}

function carryProblems(page: PageModel, places: readonly ItemPlace[], worked?: Worked | null): { slot: string; message: string }[] {
  const regions = page.regions.filter((r) => r.role === "carry");
  if (worked !== undefined) {
    const want = carryInk(worked, places);
    const have = regions.flatMap((r) => r.ink);
    if (regions.length > 1 || canonicalJson(have) !== canonicalJson(want)) {
      return [{ slot: "carry", message: want.length === 0 ? "the page prints carry places, and the worked question of its side makes no carry" : "the carry places are not the places and the label that the worked question of its side asks for" }];
    }
  }
  const squares = regions.flatMap((r) => r.ink.filter((ink) => ink.kind === "fill"));
  const wanted = places.filter((p): p is ColumnPlace => typeof p === "object" && p !== null && "topCells" in p).flatMap((p) => carryPlaceOf(p) ?? []);
  const stray = squares.find((s) => !wanted.some((w) => sameRect(s.rect, w)));
  return stray ? [{ slot: "carry", message: `the carry place at ${show(stray.rect)} is over the tens of no stack of the page` }] : [];
}

export function placeProblems(page: PageModel, template: PageTemplate, onPage: readonly BookItem[], note: SnapshotNote | null = null, method: string | null = null, worked?: Worked | null, authoredExample?: AuthoredExample, wording: Wording = null): { slot: string; message: string }[] {
  const laid = sidePlaces(template, page.side, onPage.length, note, onPage.map((item) => item.face), page.fullAdvanceClearance, page.compactReview);
  if (typeof laid.note === "string") return [{ slot: "note", message: `the note has no room: ${laid.note}` }];
  const { places } = laid;
  const at = (name: string) => `${page.id}/${name}`;
  const used = places.slice(0, onPage.length);
  const rails = bookEquationRails(used, onPage);
  const finalColumn = guidedFinalColumn(used, onPage);
  const bookColumn = bookGuidedColumn(used, onPage);
  let inlineShift = 0;
  return [...panelProblems(page, template, method, worked, authoredExample, wording), ...noteProblems(page, laid.note, note), ...carryProblems(page, used, worked), ...onPage.flatMap((item, i) => {
    const problem = (message: string) => [{ slot: `slot-${item.number}`, message: `question ${item.number} ${message}` }];
    const place = places[i];
    if (!place) return problem(`has no place on the template "${template.id}"`);
    const misfit = placeProblem(template, place, item.face, item.answer, item.number);
    if (misfit) return problem(misfit);
    let wanted;
    try {
      const rail = "guidedFraction" in place ? (place.bookFraction ? bookColumn?.left : finalColumn) : rails.get(place.slot.x);
      wanted = itemRegions(place, item, at, !template.open, rail, page.fullAdvanceClearance, page.mathStyle === "stix").filter((r) => PLACED.has(r.role));
    } catch (error) {
      return problem(`cannot be laid out in its place on the template "${template.id}": ${error instanceof Error ? error.message : String(error)}`);
    }
    const printed = page.regions.filter((r) => r.item === item.id && PLACED.has(r.role));
    if (template.id === FULL_WIDTH_WIDE_ANSWER && page.fullAdvanceClearance) {
      if (i === 0) {
        const actual = printed.find(region => region.role === "question");
        const planned = wanted.find(region => region.role === "question");
        if (actual && planned) inlineShift = actual.rect.w - planned.rect.w;
      }
      wanted = wanted.map(region => shiftInlineAnswerColumn(region, inlineShift));
    }
    const answerY = printed.find((r) => r.role === "answer")?.rect.y;
    const baseY = wanted.find((r) => r.role === "answer")?.rect.y;
    const dy = page.rowFit && answerY !== undefined && baseY !== undefined ? answerY - baseY : 0;
    for (const want of wanted) {
      const got = printed.find((r) => r.id === want.id && r.role === want.role);
      const name = tailOf(want.id);
      if (!got) return problem(`has no ${want.role} "${name}", and its place on the template "${template.id}" has one`);
      const { rect: a } = got;
      const b = { ...want.rect, y: want.rect.y + dy };
      if (page.rowFit && want.role === "slot" && near(a.x, b.x) && near(a.w, b.w)) continue;
      const wrong = partProblem(got, want, dy, page.rowFit !== undefined, template.id);
      if (wrong) return problem(wrong);
    }
    return printed.length === wanted.length ? [] : problem(`has ${printed.length} slots, numbers, faces, answer areas, reaches and work areas, and its place on the template "${template.id}" has ${wanted.length}`);
  }), ...qrProblems(page, template)];
}

function pageOrder(sheets: readonly CheckedSheet[], pages: readonly PageModel[], items: readonly BookItem[], tell: ReturnType<typeof finder>, wording: Wording): void {
  const wanted = sheets.flatMap((one) => SIDES.map((side) => ({ ...one, side })));
  if (pages.length !== wanted.length) tell("page-order", BOOK_PLACE, `the book has ${pages.length} pages, and its ${sheets.length} planned sheets have ${wanted.length}`);
  pages.forEach((page, i) => {
    const plan = wanted[i];
    if (!plan) return;
    if (page.sheetId !== plan.sheet.id || page.attempt !== plan.attempt || page.side !== plan.side) {
      tell("page-order", pagePlace(page), `page ${i + 1} of the book prints the ${page.side} of attempt ${page.attempt} of "${page.sheetId}", and the plan has the ${plan.side} of attempt ${plan.attempt} of "${plan.sheet.id}" there`);
      return;
    }
    const { template, rowFit, fullAdvanceClearance, compactReview } = plan.sheet[plan.side];
    if (page.fullAdvanceClearance !== fullAdvanceClearance) tell("page-template", pagePlace(page), "the equals clearance does not match its sheet");
    if (page.compactReview !== compactReview) tell("page-template", pagePlace(page), "the compact review does not match its sheet");
    if (page.rowFit !== rowFit) tell("page-template", pagePlace(page), "the page row placement does not match its sheet");
    if (page.template !== template.id) tell("page-template", pagePlace(page), `page ${i + 1} of the book prints the template "${page.template}", and the plan has the template "${template.id}" for the ${plan.side} of "${plan.sheet.id}"`);
    else {
      const onPage = items.filter((item) => item.sheetId === page.sheetId && item.side === page.side && item.id.startsWith(`${page.id}/`));
      const { note, method, authoredExample } = plan.sheet[plan.side];
      const worked = template.sides[plan.side].example && !authoredExample ? fixedWorkedExample(plan.sheet, plan.side) ?? workedExample(plan.sheet, plan.side, onPage) : null;
      for (const { slot, message } of placeProblems(page, template, onPage, note ?? null, method ?? null, worked, authoredExample, wording)) tell("page-template", pagePlace(page, slot), message);
    }
    const log = timeLogOf(page);
    const starts = plan.side === "front" && plan.startsDay;
    if (starts && !log) tell("day-start", pagePlace(page), "the first page of a day has no time log");
    if (!starts && log) tell("day-start", pagePlace(page, tailOf(log.id)), "a page that does not start a day has a time log");
  });
}
