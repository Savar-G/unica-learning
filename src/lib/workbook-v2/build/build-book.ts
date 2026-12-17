// One input becomes one book, or a list of problems. Everything that decides the book is in the input and in the
// renderer's pinned program and fonts: no network, database, clock, random source or AI. The renderer is the edge: only
// it touches files and starts a program (render/typst.ts). Every check runs before anything is returned.
import type { DayPlan } from "../assemble/physical-schedule";
import { plainCopy } from "../bank/plain";
import { validateSnapshot, type Snapshot, type SnapshotOptions, type SnapshotSheet, type SnapshotSide, type TemplateLibrary } from "../bank/snapshot";
import { checkBook, formatFinding, type BookCheckInput, type BookCheckOptions, type BookFinding, type CheckedSheet } from "../checks/book-checks";
import { contentProblems, contentRulesFor, identityExerciseProblem, linkedRewriteProblems, printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "../checks/content-rules";
import { requiredSolutions, solutionCoverageProblems } from "../checks/solution-coverage";
import { presentRequiredSolutions, type SolutionSheet } from "./required-examples";
import { solutionOverlapProblems } from "../checks/solution-operands";
import { printedSolutionProblems } from "../checks/solution-rules";
import { firstBookRepeatHistory, matchesEarlierSheetRepeat, type EarlierSheetRepeat } from "../checks/earlier-sheet-repeats";
import { tailOf } from "../checks/blank";
import { finder, itemPlaces, pagePlace, placeNamer, withoutPage } from "../checks/findings";
import { pageCountFindings } from "../checks/layout-check";
import { checkLevel } from "../checks/level-check";
import { levelFivePageProblems } from "../checks/level-five-pages";
import { levelFiveRowCountFindings } from "../checks/level-five-row-count";
import { checkPage } from "../checks/page-rules";
import { answerFormProblem, checkAnswerForms, checkPrintedAnswers, printedAnswerChecker } from "../checks/printed-answers";
import { ENGINE_VERSION, type BookItem, type PageModel, type Position, type Side } from "../contract";
import { buildPages, type PlannedSheet } from "../layout/build-pages";
import { fitDrawnWorkbookPages } from "../layout/row-fit";
import { levelFivePages } from "../layout/level-five-pages";
import { referenceAlignedSheets } from "../layout/reference-label-gap";
import { sourceLibrary } from "../layout/source-layout";
import { TEMPLATES } from "../layout/templates";
import { RenderError, type Renderer, type Rendering } from "../renderer";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { bindSheet } from "../themes/sheets";
import { bookExposure, historyItems, historyKey, seenPhrasingIds, type BookHistory } from "./book-history";
import { bookInputHash, LEVEL_5_PAGE_LAYOUT, readBookRequest, REFERENCE_PAGE_ALIGNMENT } from "./book-input";
import { rowMembership } from "../checks/membership";
import { authoredExampleKeys, uniqueWorkedExamples } from "./content-examples";
import { heldQuestions, type HeldQuestions } from "./held-questions";
import { pinnedItems } from "./pinned-questions";
import { repeatNotices, sheetItems } from "./items";

export { PART_OF_BOOK, wholeBook, type BookCheckOptions } from "../checks/book-checks";

/**
 * Both parts are data from a file or a store; the build reads and checks them. `whole` is given only when `snapshot` is
 * the part of a stored snapshot that one book needs, read and checked item by item against that snapshot: it is the id
 * and hash of the whole snapshot, so the book records the same snapshot as a book built from the whole file, and
 * `partHash` is the hash of the part that was checked. Any other part (a changed instruction, say) is refused.
 */
export interface BuildInput { snapshot: unknown; book: unknown; whole?: { id: string; hash: string; partHash: string } }

/** What made a book. A replay compares it. */
export type BookRecord = Renderer["identity"] & {
  bookId: string;
  engine: string;
  snapshot: { id: string; hash: string };
  /** Covers the hash of the snapshot and the book request. */
  inputHash: string;
};

export interface BuiltBook {
  status: "built";
  record: BookRecord;
  pdf: Uint8Array;
  pages: { model: PageModel; image: Uint8Array }[];
  positions: Position[];
  /** Every printed question with its answer. */
  items: BookItem[];
  /** What a person should know of a book that is good: the rows that had to repeat a question. */
  notices: string[];
}

/**
 * A book that stops: its problems in plain words, and the findings when a check of its pages stopped it (each names its
 * check, sheet, page and slot, and the problems are these findings in plain words).
 */
export type BuildResult = BuiltBook | { status: "failed"; problems: string[]; findings?: BookFinding[] };

const failed = (problems: string[], findings: readonly BookFinding[] = []): BuildResult =>
  (findings.length > 0 ? { status: "failed", problems: [...new Set(findings.map(formatFinding))], findings: [...findings] } : { status: "failed", problems });

async function draw(renderer: Renderer, pages: readonly PageModel[]): Promise<{ pages: readonly PageModel[]; drawn: Rendering } | string> {
  try {
    const fitted = await fitDrawnWorkbookPages(renderer, pages);
    return { pages: fitted, drawn: await renderer.render(fitted) };
  } catch (error) {
    if (error instanceof RenderError) return error.message;
    throw error;
  }
}

/** What a book prints, before a typesetter draws it. */
export interface BookPlan {
  ok: true;
  levelFiveLayout?: true;
  bookId: string;
  snapshot: { id: string; hash: string };
  inputHash: string;
  items: BookItem[];
  pages: PageModel[];
  notices: string[];
  /** What the three checks of each book read of the input: the snapshot, the sheets in printed order, and the history. */
  source: { snapshot: Snapshot; sheets: CheckedSheet[]; history: BookHistory | null; dayPlan?: DayPlan } & Pick<BookCheckInput, "contentRules" | "held">;
}

/** A plan that stops has its problems in plain words and, when its pages were made, the findings that name each place. */
type Stopped = { ok: false; problems: string[]; findings?: BookFinding[] };
type PagePlan = { ok: true; pages: PageModel[] } | Stopped;

/**
 * The checks of `planPages` that read made pages, as findings that name their check, sheet, page and slot: the second
 * computation of each answer, the rules of each page, and the time log of the first page of each day.
 */
function pageFindings(pages: readonly PageModel[], items: readonly BookItem[], shapes: ShapeLibrary, startsDay: (page: PageModel) => boolean): BookFinding[] {
  const found: BookFinding[] = [];
  const placeOf = itemPlaces(pages, items);
  const check = printedAnswerChecker(pages, shapes);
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

/** An answer of a wrong form, as a finding of the source check at the place that its question has on the page. */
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

/** The page models of some sheets with their questions, with every check that needs no drawing. `sides` are the sides to look at. */
export function planPages(sheets: readonly SolutionSheet[], shapes: ShapeLibrary, sides: readonly Side[] = ["front", "back"]): PagePlan {
  const items = sheets.flatMap((s) => s.items);
  const formless = checkAnswerForms(items, shapes);
  if (formless.length > 0) return { ok: false, problems: formless, findings: answerFormFindings(sheets, shapes) };
  const layout = buildPages(sheets);
  if (!layout.ok) return { ok: false, problems: layout.problems, findings: layout.failures.map(({ problem, ...place }) => ({ check: "layout" as const, rule: "fit", ...place, message: withoutPage(problem) })) };
  const bySheet = new Map(sheets.map(entry => [entry.sheet.id + "/" + entry.attempt, entry]));
  const pages = layout.pages.filter((page) => sides.includes(page.side)).map(page => {
    const entry = bySheet.get(page.sheetId + "/" + page.attempt);
    const solutionPanel = entry?.solutionPanels?.[page.side];
    const workedSolutionForms = entry?.workedSolutionForms?.[page.side];
    return solutionPanel || workedSolutionForms ? { ...page, ...(solutionPanel && { solutionPanel }),
      ...(workedSolutionForms && { workedSolutionForms }) } : page;
  });
  const startsDay = new Map(sheets.map((s) => [`${s.sheet.id}/${s.attempt}`, s.startsDay === true]));
  const logProblems = pages.flatMap((page) => {
    const wanted = page.side === "front" && startsDay.get(`${page.sheetId}/${page.attempt}`) === true;
    const has = page.captures.some((c) => c.kind === "time-log");
    if (wanted && !has) return [`Page ${page.page}: the first page of a day must have a time log.`];
    if (!wanted && has) return [`Page ${page.page}: a page that does not start a day must not have a time log.`];
    return [];
  });
  const problems = [...checkPrintedAnswers(pages, items, shapes), ...pages.flatMap((page) => checkPage(page, items)), ...logProblems];
  if (problems.length === 0) return { ok: true, pages };
  const wantsLog = (page: PageModel) => page.side === "front" && startsDay.get(`${page.sheetId}/${page.attempt}`) === true;
  return { ok: false, problems, findings: pageFindings(pages, items, shapes, wantsLog) };
}

/**
 * The questions and the page models of a book, with every check that needs no drawing. `sealedProofSides` replans a book
 * the native publisher already made (SnapshotOptions); a plan of a new book leaves it out.
 */
export interface BookPlanOptions extends Pick<SnapshotOptions, "sealedProofSides"> {
  /** Only a reader of an existing unversioned allocation uses its historical content rules. */
  legacyContent?: true;
  /** Verified exact grants supplied by the trusted publisher or reconstructed from a bound saved input. */
  approvedEarlierSheetRepeats?: readonly EarlierSheetRepeat[];
}

/** The sheet with the templates of the rules of its book. They differ from those of its level only when a saved book is read again. */
function sheetLayout(sheet: SnapshotSheet, sourceContent: boolean, library: TemplateLibrary): SnapshotSheet {
  if (Boolean(sheet.front.template.sourceLayout) === sourceContent) return sheet;
  const side = (value: SnapshotSide): SnapshotSide => ({ ...value, template: library.get(value.template.id)! });
  return { ...sheet, front: side(sheet.front), back: side(sheet.back) };
}

export function planBook(input: BuildInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES,
  { sealedProofSides = false, legacyContent, approvedEarlierSheetRepeats = [] }: BookPlanOptions = {}, held?: HeldQuestions): BookPlan | Stopped {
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
  const { history } = book;
  const seen = seenPhrasingIds(history);
  const exposure = history && bookExposure(history);
  const has = rowMembership();
  const sheets: PlannedSheet[] = [];
  const scopedRules = contentRulesFor(bank.snapshot.level);
  // Stored replay follows an explicit rule version in the saved request. New books follow the version of the level they are made from.
  if (!sealedProofSides && book.contentRules && !scopedRules) return stop([`The book names content rules that "${bank.snapshot.id}" does not have.`]);
  const sourceContent = sealedProofSides ? book.contentRules === WORKBOOK_CONTENT_RULES
    : scopedRules !== undefined && (book.contentRules === scopedRules || !legacyContent);
  const library = sourceContent ? sourceLibrary(templates) : templates;
  const asked = book.sheets.map(s => ({ ...s, sheet: sheetLayout(s.sheet, sourceContent, library) }));
  const banIdentities = sourceContent;
  const reserved = sourceContent ? authoredExampleKeys(book.sheets.map(entry => entry.sheet)) : null;
  if (reserved?.problems.length) return stop(reserved.problems);
  const bookKeys = reserved?.keys;
  const repeatGrants = bookKeys && approvedEarlierSheetRepeats.length ? approvedEarlierSheetRepeats : undefined;
  const unmatchedGrants = "the repeat grants do not match the ordered occurrences and predecessors of this first book";
  if (repeatGrants && (!firstBookRepeatHistory(history) || book.sheets.some(sheet => sheet.attempt !== 1 || !sheet.pins))) {
    return stop([unmatchedGrants]);
  }
  const previousPrints = new Map<string, BookItem>();
  let grantIndex = 0;
  for (const s of asked) {
    const sheet = stories && book.stories ? bindSheet(s.sheet, stories, book.stories, seen) : s.sheet;
    for (const side of ["front", "back"] as const) {
      if (sheet[side].proofOnly && !s.pins?.[side]) return stop([`Sheet "${sheet.id}", ${side}: the proof-only side needs its exact pins.`]);
    }
    const own = exposure?.forSheet(s.sheet.id, s.attempt) ?? null;
    let planned: BookItem[];
    try {
      planned = s.pins ? [] : sheetItems(sheet, book.childId, s.attempt, own, own?.bookWide ? seen : undefined, bookKeys, banIdentities, held);
    } catch (error) {
      if (!banIdentities) throw error;
      // A row that ran out gets one more plan, with its questions kept from the earlier sheets. If that stops too, this reason stands.
      const kept = bookKeys && !held && heldQuestions(error, sheet, s.attempt, sheets, bookKeys);
      const again = kept && planBook(input, shapes, templates, { sealedProofSides, legacyContent, approvedEarlierSheetRepeats }, kept);
      if (again && again.ok) return again;
      return stop([`Sheet "${sheet.id}": ${error instanceof Error ? error.message : String(error)}.`]);
    }
    const items: BookItem[] = [];
    for (const side of ["front", "back"] as const) {
      const pins = s.pins?.[side];
      if (!pins) items.push(...planned.filter((item) => item.side === side));
      else {
        const exact = pinnedItems(sheet, s.attempt, side, pins, has);
        if ("problems" in exact) return stop(exact.problems);
        items.push(...exact.items);
      }
    }
    if (bookKeys) {
      let accepted: EarlierSheetRepeat | undefined;
      const allowsEarlierRepeat = repeatGrants && ((item: BookItem, key: string) => {
        const grant = accepted?.itemId === item.id ? accepted : repeatGrants[grantIndex];
        const [identity] = historyItems([item], shapes);
        if (!identity || !matchesEarlierSheetRepeat(grant, item, historyKey(identity.shape, identity.key), previousPrints.get(key))) return false;
        if (grant !== accepted) {
          accepted = grant;
          grantIndex++;
        }
        return true;
      });
      const problems = contentProblems(sheet, items, bookKeys, allowsEarlierRepeat);
      if (problems.length) return stop(problems);
      for (const item of items) for (const key of printedExerciseKeys(item.face, item.shape, item.question)) {
        bookKeys.add(key);
        if (repeatGrants) previousPrints.set(key, item);
      }
    } else if (banIdentities) {
      const trivial = items.find(item => identityExerciseProblem(item.face, false));
      if (trivial) return stop([`Sheet "${sheet.id}", ${trivial.side}, question ${trivial.number} ${identityExerciseProblem(trivial.face, false)}.`]);
    }
    if (own?.bookWide) exposure?.afterSheet(historyItems(items, shapes));
    sheets.push({ ...s, sheet, items, levelName: bank.snapshot.level.name });
  }
  if (repeatGrants && grantIndex !== repeatGrants.length) return stop([unmatchedGrants]);
  const ready = bookKeys ? uniqueWorkedExamples(sheets, bookKeys) : sheets;
  const levelFive = book.pageLayout === LEVEL_5_PAGE_LAYOUT;
  // Under the old rules a page that opens its topic takes its Solution from its own panel. Under the new rules the
  // required Solutions below already cover each opener.
  const wholeLevel = () => [...bank.snapshot.sheets.values()].map(sheet => sheetLayout(sheet, sourceContent, library))
    .map(sheet => stories && book.stories ? bindSheet(sheet, stories, book.stories) : sheet);
  const openers = levelFive ? levelFivePages(ready, library, sourceContent ? undefined : wholeLevel) : null;
  if (openers?.problems.length) return stop(openers.problems);
  const presented = openers ? openers.sheets
    : book.pageLayout === REFERENCE_PAGE_ALIGNMENT ? referenceAlignedSheets(ready) : ready;
  const requirements = bookKeys ? requiredSolutions(sheets, bank.snapshot.level.solutionForms, new Set(book.taughtForms)) : new Map();
  const solutions = bookKeys ? presentRequiredSolutions(presented, sheets, requirements, bookKeys, library) : { ok: true as const, sheets: presented };
  if (!solutions.ok) return solutions;
  const layout = planPages(solutions.sheets, shapes);
  if (!layout.ok) return layout;
  if (bookKeys) {
    const problems = [...solutionCoverageProblems(requirements, layout.pages),
      ...printedSolutionProblems(layout.pages), ...solutionOverlapProblems(solutions.sheets),
      ...solutions.sheets.flatMap(({ sheet, items }) => linkedRewriteProblems(sheet, items))];
    if (problems.length) return stop(problems);
  }
  const items = solutions.sheets.flatMap(entry => entry.items);
  const presentationProblems = levelFive ? levelFivePageProblems(layout.pages) : [];
  if (presentationProblems.length) return stop(presentationProblems);
  const inputHash = bookInputHash(snapshot.hash, request.value);
  return {
    ok: true, ...(levelFive && { levelFiveLayout: true as const }), bookId: book.bookId, snapshot, inputHash, items, pages: layout.pages, notices: sheets.flatMap((s) => repeatNotices(s.sheet, s.items)),
    source: { snapshot: bank.snapshot, sheets: solutions.sheets.map(({ sheet, attempt, startsDay }, i) => ({
      sheet, attempt, startsDay: startsDay === true, ...(book.sheets[i].practice ? { practice: true } : {}),
    })), history,
      ...(sourceContent && { contentRules: WORKBOOK_CONTENT_RULES, ...(held && { held }) }),
      ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }) },
  };
}

/**
 * The rules of a whole book that need no drawing, as findings: its page count with the cover, the order of its sheets and
 * its days at `pagesPerDay`. A caller that publishes refuses a book with any before it writes anything; the build checks
 * them again with the drawing.
 */
export function wholeBookFindings(plan: BookPlan, pagesPerDay: number, volume?: import("../assemble/physical-schedule").Volume): BookFinding[] {
  const { snapshot, sheets, dayPlan } = plan.source;
  return [
    ...pageCountFindings(plan.pages, true),
    // A book on the old content rules keeps the rows it was made with, so only a book on the new rules must match the print.
    ...(plan.levelFiveLayout && plan.pages.some(page => page.sourceLayout) ? levelFiveRowCountFindings(plan.pages, sheets) : []),
    ...checkLevel({ snapshot, sheets, pages: plan.pages, items: plan.items, dayPlan, book: "whole", pagesPerDay, volume }),
  ];
}

/** What the three checks of each book read of a planned book and its drawing. */
export function bookCheckInput(plan: BookPlan, drawn: Rendering, options: BookCheckOptions, shapes: ShapeLibrary = SHAPES): BookCheckInput {
  return { ...plan.source, items: plan.items, pages: plan.pages, drawn, shapes, ...options };
}

/**
 * The book of an input, or every problem. Every check that needs no drawing runs first; then the three checks of each
 * book (source, layout, level) stop a wrong book. `checks` says what the input is: a whole planned book with its pages a
 * day (`wholeBook`), whose page count, order and days are checked too, or, only for fixtures and tests, a part of a book
 * (`PART_OF_BOOK`). There is no default: a caller that publishes must say that its book is whole. `sealedProofSides`
 * rebuilds a book the native publisher already made (replay.ts, `STORED_BOOK`); a new book leaves it out.
 */
export async function buildBook(
  input: BuildInput, renderer: Renderer, checks: BookCheckOptions, shapes: ShapeLibrary = SHAPES,
  options: BookPlanOptions = {},
): Promise<BuildResult> {
  const plan = planBook(input, shapes, TEMPLATES, options);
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
