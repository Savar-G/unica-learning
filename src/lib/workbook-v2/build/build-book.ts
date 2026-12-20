import type { DayPlan } from "../assemble/physical-schedule";
import { plainCopy } from "../bank/plain";
import { validateSnapshot, type Snapshot, type SnapshotOptions, type TemplateLibrary } from "../bank/snapshot";
import { checkBook, formatFinding, type BookCheckInput, type BookCheckOptions, type BookFinding, type CheckedSheet } from "../checks/book-checks";
import { tailOf } from "../checks/blank";
import { finder, itemPlaces, pagePlace, placeNamer, withoutPage } from "../checks/findings";
import { pageCountFindings } from "../checks/layout-check";
import { checkLevel } from "../checks/level-check";
import { levelEightFacingStoryProblems, levelEightPinProblems } from "../checks/level-eight-print";
import { levelFivePageProblems } from "../checks/level-five-pages";
import { checkPage } from "../checks/page-rules";
import { missingUnitTokens, regionalizeItem, regionalizePage, regionalWording, sourceReader } from "../themes/regional-wording";
import { answerFormProblem, checkAnswerForms, checkPrintedAnswers, printedAnswerChecker } from "../checks/printed-answers";
import { ENGINE_VERSION, type BookItem, type PageModel, type Position, type Side } from "../contract";
import { buildPages, type PlannedSheet } from "../layout/build-pages";
import { fitDrawnWorkbookPages } from "../layout/row-fit";
import { levelFivePages } from "../layout/level-five-pages";
import { referenceAlignedSheets } from "../layout/reference-label-gap";
import { printedMathPages } from "../layout/printed-maths";
import { TEMPLATES } from "../layout/templates";
import { RenderError, type Renderer, type Rendering } from "../renderer";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { bindSheet } from "../themes/sheets";
import { bookExposure, historyItems, seenPhrasingIds, type BookHistory } from "./book-history";
import { bookInputHash, LEVEL_5_PAGE_LAYOUT, readBookRequest, REFERENCE_PAGE_ALIGNMENT } from "./book-input";
import { repeatFindings } from "../checks/repeat-rule";
import { rowMembership } from "../checks/membership";
import { pinnedItems } from "./pinned-questions";
import { excludesFixedSolution, repeatNotices, sheetItems } from "./items";

export { PART_OF_BOOK, wholeBook, type BookCheckOptions } from "../checks/book-checks";

export interface BuildInput { snapshot: unknown; book: unknown; whole?: { id: string; hash: string; partHash: string } }

export type BookRecord = Renderer["identity"] & {
  bookId: string;
  engine: string;
  snapshot: { id: string; hash: string };
  inputHash: string;
};

export interface BuiltBook {
  status: "built";
  record: BookRecord;
  pdf: Uint8Array;
  pages: { model: PageModel; image: Uint8Array }[];
  positions: Position[];
  items: BookItem[];
  notices: string[];
}

export type BuildResult = BuiltBook | { status: "failed"; problems: string[]; findings?: BookFinding[] };

const failed = (problems: string[], findings: readonly BookFinding[] = []): BuildResult =>
  (findings.length > 0 ? { status: "failed", problems: [...new Set(findings.map(formatFinding))], findings: [...findings] } : { status: "failed", problems });

async function draw(renderer: Renderer, pages: readonly PageModel[]): Promise<{ pages: readonly PageModel[]; drawn: Rendering } | string> {
  try {
    const fitted = await fitDrawnWorkbookPages(renderer, pages);
    return { pages: fitted, drawn: await renderer.render(printedMathPages(fitted)) };
  } catch (error) {
    if (error instanceof RenderError) return error.message;
    throw error;
  }
}

export interface BookPlan {
  ok: true;
  levelFiveLayout?: true;
  bookId: string;
  snapshot: { id: string; hash: string };
  inputHash: string;
  items: BookItem[];
  pages: PageModel[];
  notices: string[];
  source: { snapshot: Snapshot; region?: string; sheets: CheckedSheet[]; history: BookHistory | null; dayPlan?: DayPlan };
}

type Stopped = { ok: false; problems: string[]; findings?: BookFinding[] };
type PagePlan = { ok: true; pages: PageModel[] } | Stopped;

function pageFindings(pages: readonly PageModel[], items: readonly BookItem[], shapes: ShapeLibrary, startsDay: (page: PageModel) => boolean, readBack?: (text: string) => string): BookFinding[] {
  const found: BookFinding[] = [];
  const placeOf = itemPlaces(pages, items);
  const check = printedAnswerChecker(pages, shapes, undefined, readBack);
  for (const item of items) {
    const problem = check(item);
    if (problem) finder("source", found)("answer-twice", placeOf(item), `question ${item.number} (${problem.rows.join(" ")}): ${problem.problem}`);
  }
  const named = placeNamer(pages);
  for (const page of pages) for (const problem of checkPage(page, items)) finder("layout", found)("page-rule", named(problem, page), withoutPage(problem));
  for (const page of pages) {
    const log = page.captures.find((c) => c.kind === "time-log");
    if (startsDay(page) && !log) finder("level", found)("day-start", pagePlace(page), "the first page of a day has no time log");
    if (!startsDay(page) && log) finder("level", found)("day-start", pagePlace(page, tailOf(log.id)), "a page that does not start a day has a time log");
  }
  return found;
}

function answerFormFindings(sheets: readonly PlannedSheet[], shapes: ShapeLibrary): BookFinding[] {
  const found: BookFinding[] = [];
  for (const { sheet, items } of sheets) {
    for (const item of items) {
      const problem = answerFormProblem(item, shapes);
      if (!problem) continue;
      const page = item.side === "front" ? sheet.firstPage : sheet.firstPage + 1;
      finder("source", found)("answer-form", { sheet: sheet.id, page, slot: `slot-${item.number}` }, `question ${item.number}: ${problem}`);
    }
  }
  return found;
}

export function planPages(sheets: readonly PlannedSheet[], shapes: ShapeLibrary, sides: readonly Side[] = ["front", "back"], wording: ReadonlyMap<string, string> = new Map()): PagePlan {
  const items = sheets.flatMap((s) => s.items);
  const formless = checkAnswerForms(items, shapes);
  if (formless.length > 0) return { ok: false, problems: formless, findings: answerFormFindings(sheets, shapes) };
  const layout = buildPages(sheets);
  if (!layout.ok) return { ok: false, problems: layout.problems, findings: layout.failures.map(({ problem, ...place }) => ({ check: "layout" as const, rule: "fit", ...place, message: withoutPage(problem) })) };
  const pages = layout.pages.filter((page) => sides.includes(page.side)).map((page) => regionalizePage(page, wording));
  const startsDay = new Map(sheets.map((s) => [`${s.sheet.id}/${s.attempt}`, s.startsDay === true]));
  const logProblems = pages.flatMap((page) => {
    const wanted = page.side === "front" && startsDay.get(`${page.sheetId}/${page.attempt}`) === true;
    const has = page.captures.some((c) => c.kind === "time-log");
    if (wanted && !has) return [`Page ${page.page}: the first page of a day must have a time log.`];
    if (!wanted && has) return [`Page ${page.page}: a page that does not start a day must not have a time log.`];
    return [];
  });
  const readBack = sourceReader(wording);
  const problems = [...checkPrintedAnswers(pages, items, shapes, readBack), ...pages.flatMap((page) => checkPage(page, items)), ...logProblems];
  if (problems.length === 0) return { ok: true, pages };
  const wantsLog = (page: PageModel) => page.side === "front" && startsDay.get(`${page.sheetId}/${page.attempt}`) === true;
  return { ok: false, problems, findings: pageFindings(pages, items, shapes, wantsLog, readBack) };
}

export function planBook(input: BuildInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES, { sealedProofSides = false }: Pick<SnapshotOptions, "sealedProofSides"> = {}): BookPlan | Stopped {
  const stop = (problems: string[]) => ({ ok: false as const, problems });
  const bank = validateSnapshot(input.snapshot, shapes, templates, { sealedProofSides });
  if (!bank.ok) return bank;
  const request = plainCopy("The book", input.book);
  if (!request.ok) return request;
  const book = readBookRequest(request.value, bank.snapshot);
  if (Array.isArray(book)) return stop(book);
  const { whole } = input;
  if (whole && (whole.id !== bank.snapshot.id || !/^[0-9a-f]{64}$/.test(whole.hash))) return stop([`The part of snapshot "${bank.snapshot.id}" names another whole snapshot.`]);
  if (whole && whole.partHash !== bank.hash) return stop([`The part of snapshot "${bank.snapshot.id}" is not the part that was read and checked against it.`]);
  const snapshot = whole ? { id: whole.id, hash: whole.hash } : { id: bank.snapshot.id, hash: bank.hash };

  const { stories } = bank.snapshot;
  const regional = stories && book.stories && bank.snapshot.level.regionalSpelling ? { stories, region: book.stories.region } : null;
  const wording = regional ? regionalWording(regional.stories, regional.region) : new Map<string, string>();
  const { history } = book;
  const seen = seenPhrasingIds(history);
  const exposure = history && bookExposure(history);
  const has = rowMembership();
  const sheets: PlannedSheet[] = [];
  for (const s of book.sheets) {
    const sheet = stories && book.stories ? bindSheet(s.sheet, stories, book.stories, seen) : s.sheet;
    for (const side of ["front", "back"] as const) {
      if (sheet[side].proofOnly && !s.pins?.[side]) return stop([`Sheet "${sheet.id}", ${side}: the proof-only side needs its exact pins.`]);
    }
    const own = exposure?.forSheet(s.sheet.id, s.attempt) ?? null;
    const planned = s.pins || sheet.front.fixedQuestions ? [] : sheetItems(sheet, book.childId, s.attempt, own, own?.bookWide ? seen : undefined);
    const items: BookItem[] = [];
    for (const side of ["front", "back"] as const) {
      const pins = s.pins?.[side] ?? sheet[side].fixedQuestions;
      if (!pins) items.push(...planned.filter((item) => item.side === side));
      else {
        const exact = pinnedItems(sheet, s.attempt, side, pins, has);
        if ("problems" in exact) return stop(exact.problems);
        if (bank.snapshot.level.strictFixedPractice) {
          const excludes = excludesFixedSolution(sheet, side);
          const repeated = excludes && exact.items.find(item => excludes(item.face, item.answer));
          if (repeated) {
            return stop([`Sheet "${sheet.id}", ${side}: question ${repeated.number} repeats the fixed Solution's question or answer.`]);
          }
        }
        if (bank.snapshot.level.printedPinRules) {
          const problems = levelEightPinProblems(sheet, side, exact.items);
          if (problems.length) return stop(problems);
        }
        items.push(...exact.items);
      }
    }
    if (bank.snapshot.level.printedPinRules && items.some(item => item.face.kind === "story" || item.shape.startsWith("word."))) {
      const problems = levelEightFacingStoryProblems(sheet, items);
      if (problems.length) return stop(problems);
    }
    if (own?.bookWide) exposure?.afterSheet(historyItems(items, shapes));
    sheets.push({ ...s, sheet, items: items.map(item => regionalizeItem(item, wording)), levelName: bank.snapshot.level.name });
  }
  const levelFive = book.pageLayout === LEVEL_5_PAGE_LAYOUT;
  const presented = levelFive ? levelFivePages(sheets, templates)
    : book.pageLayout === REFERENCE_PAGE_ALIGNMENT ? referenceAlignedSheets(sheets) : sheets;
  const layout = planPages(presented, shapes, undefined, wording);
  if (!layout.ok) return layout;
  const unitProblems = regional ? layout.pages.flatMap(page => missingUnitTokens(regional.stories, regional.region, page)) : [];
  if (unitProblems.length) return stop(unitProblems);
  const items = presented.flatMap((s) => s.items);
  const presentationProblems = levelFive ? levelFivePageProblems(layout.pages) : [];
  if (presentationProblems.length) return stop(presentationProblems);
  const inputHash = bookInputHash(snapshot.hash, request.value);
  return {
    ok: true, ...(levelFive && { levelFiveLayout: true as const }), bookId: book.bookId, snapshot, inputHash, items, pages: layout.pages, notices: sheets.flatMap((s) => repeatNotices(s.sheet, s.items)),
    source: { snapshot: bank.snapshot, ...(regional ? { region: regional.region } : {}), sheets: presented.map(({ sheet, attempt, startsDay }, i) => ({ sheet, attempt, startsDay: startsDay === true, ...(book.sheets[i].practice ? { practice: true } : {}) })), history,
      ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }) },
  };
}

export function wholeBookFindings(plan: BookPlan, pagesPerDay: number, volume?: import("../assemble/physical-schedule").Volume): BookFinding[] {
  const { snapshot, region, sheets, dayPlan } = plan.source;
  const repeats = sheets.some(({ sheet }) => sheet.front.fixedQuestions)
    ? repeatFindings({ ...plan.source, items: plan.items, book: "whole" }, itemPlaces(plan.pages, plan.items), rowMembership())
    : [];
  return [...pageCountFindings(plan.pages, true), ...checkLevel({ snapshot, ...(region === undefined ? {} : { region }), sheets, pages: plan.pages, items: plan.items, dayPlan, book: "whole", pagesPerDay, volume }), ...repeats];
}

export function bookCheckInput(plan: BookPlan, drawn: Rendering, options: BookCheckOptions, shapes: ShapeLibrary = SHAPES): BookCheckInput {
  return { ...plan.source, items: plan.items, pages: plan.pages, drawn, shapes, ...options };
}

export async function buildBook(
  input: BuildInput, renderer: Renderer, checks: BookCheckOptions, shapes: ShapeLibrary = SHAPES,
  { sealedProofSides = false }: Pick<SnapshotOptions, "sealedProofSides"> = {},
): Promise<BuildResult> {
  const plan = planBook(input, shapes, TEMPLATES, { sealedProofSides });
  if (!plan.ok) return failed(plan.problems, plan.findings);
  if (checks.book === "whole") {
    const findings = wholeBookFindings(plan, checks.pagesPerDay, checks.volume);
    if (findings.length > 0) return failed([], findings);
  }
  const { items } = plan;
  const drawing = await draw(renderer, plan.pages);
  if (typeof drawing === "string") return failed([drawing]);
  const { pages, drawn } = drawing;
  const presentationProblems = plan.levelFiveLayout ? levelFivePageProblems(pages, drawn.texts) : [];
  if (presentationProblems.length) return failed(presentationProblems);
  const findings = checkBook({ ...bookCheckInput(plan, drawn, checks, shapes), pages });
  if (findings.length > 0) return failed([], findings);

  return {
    status: "built",
    record: {
      bookId: plan.bookId,
      engine: ENGINE_VERSION,
      ...renderer.identity,
      snapshot: plan.snapshot,
      inputHash: plan.inputHash,
    },
    pdf: drawn.pdf,
    pages: pages.map((model, i) => ({ model, image: drawn.images[i] })),
    positions: drawn.positions,
    items,
    notices: plan.notices,
  };
}
