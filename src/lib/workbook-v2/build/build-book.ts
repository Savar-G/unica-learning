import type { DayPlan } from "../assemble/physical-schedule";
import { plainCopy } from "../bank/plain";
import { hasSetQuestions } from "../bank/set-questions";
import { validateSnapshot, type Snapshot, type SnapshotOptions, type SnapshotSheet, type SnapshotSide, type TemplateLibrary } from "../bank/snapshot";
import { checkBook, formatFinding, type BookCheckInput, type BookCheckOptions, type BookFinding, type CheckedSheet } from "../checks/book-checks";
import { contentProblems, contentRulesFor, identityExerciseProblem, linkedRewriteProblems, printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "../checks/content-rules";
import { solutionOverlapProblems } from "../checks/solution-operands";
import { allowsSetQuestionRepeat } from "../checks/set-question-repeats";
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
import { levelSixPages } from "../layout/level-six-pages";
import { referenceAlignedSheets } from "../layout/reference-label-gap";
import { sourceLibrary } from "../layout/source-layout";
import { TEMPLATES } from "../layout/templates";
import { RenderError, type Renderer, type Rendering } from "../renderer";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { bindSheet } from "../themes/sheets";
import { bookExposure, historyItems, historyKey, seenPhrasingIds, type BookHistory } from "./book-history";
import { bookInputHash, LEVEL_5_PAGE_LAYOUT, LEVEL_6_PAGE_LAYOUT, readBookRequest, REFERENCE_PAGE_ALIGNMENT } from "./book-input";
import { rowMembership } from "../checks/membership";
import { authoredExampleKeys } from "./content-examples";
import { heldQuestions, type HeldQuestions } from "./held-questions";
import { pinnedItems } from "./pinned-questions";
import { repeatNotices, sheetItems } from "./items";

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
    return { pages: fitted, drawn: await renderer.render(fitted) };
  } catch (error) {
    if (error instanceof RenderError) return error.message;
    throw error;
  }
}

export interface BookPlan {
  ok: true;
  levelFiveLayout?: true;
  compactAnswerClearance?: true;
  bookId: string;
  snapshot: { id: string; hash: string };
  inputHash: string;
  items: BookItem[];
  pages: PageModel[];
  notices: string[];
  source: { snapshot: Snapshot; sheets: CheckedSheet[]; history: BookHistory | null; dayPlan?: DayPlan } & Pick<BookCheckInput, "contentRules" | "held">;
}

type Stopped = { ok: false; problems: string[]; findings?: BookFinding[] };
type PagePlan = { ok: true; pages: PageModel[] } | Stopped;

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

export function planPages(sheets: readonly PlannedSheet[], shapes: ShapeLibrary, sides: readonly Side[] = ["front", "back"]): PagePlan {
  const items = sheets.flatMap((s) => s.items);
  const formless = checkAnswerForms(items, shapes);
  if (formless.length > 0) return { ok: false, problems: formless, findings: answerFormFindings(sheets, shapes) };
  const layout = buildPages(sheets);
  if (!layout.ok) return { ok: false, problems: layout.problems, findings: layout.failures.map(({ problem, ...place }) => ({ check: "layout" as const, rule: "fit", ...place, message: withoutPage(problem) })) };
  const pages = layout.pages.filter((page) => sides.includes(page.side));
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

export interface BookPlanOptions extends Pick<SnapshotOptions, "sealedProofSides"> {
  legacyContent?: true;
  preserveAnswerDenominators?: true;
  approvedEarlierSheetRepeats?: readonly EarlierSheetRepeat[];
}

function sheetLayout(sheet: SnapshotSheet, sourceContent: boolean, library: TemplateLibrary): SnapshotSheet {
  if (Boolean(sheet.front.template.sourceLayout) === sourceContent) return sheet;
  const side = (value: SnapshotSide): SnapshotSide => ({ ...value, template: library.get(value.template.id)! });
  return { ...sheet, front: side(sheet.front), back: side(sheet.back) };
}

export function planBook(input: BuildInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES,
  options: BookPlanOptions = {}, held?: HeldQuestions): BookPlan | Stopped {
  const { sealedProofSides = false, legacyContent, preserveAnswerDenominators, approvedEarlierSheetRepeats = [] } = options;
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
  const setOwners = new Map<string, (BookItem | undefined)[]>(Array.from(bookKeys ?? [], key => [key, [undefined]]));
  const storyChoice = book.stories && { ...book.stories, localizeSolutions: bank.snapshot.level.checkPrintedSetQuestions === true };
  let grantIndex = 0;
  for (const s of asked) {
    const sheet = stories && storyChoice ? bindSheet(s.sheet, stories, storyChoice, seen) : s.sheet;
    for (const side of ["front", "back"] as const) {
      if (sheet[side].proofOnly && !s.pins?.[side]) return stop([`Sheet "${sheet.id}", ${side}: the proof-only side needs its exact pins.`]);
    }
    const own = exposure?.forSheet(s.sheet.id, s.attempt) ?? null;
    let planned: BookItem[];
    try {
      planned = s.pins ? [] : sheetItems(sheet, book.childId, s.attempt, own, own?.bookWide ? seen : undefined, bookKeys, banIdentities, held);
    } catch (error) {
      if (!banIdentities) throw error;
      const kept = bookKeys && !held && heldQuestions(error, sheet, s.attempt, sheets, bookKeys);
      const again = kept && planBook(input, shapes, templates, options, kept);
      if (again && again.ok) return again;
      return stop([`Sheet "${sheet.id}": ${error instanceof Error ? error.message : String(error)}.`,
        ...(again ? again.problems.map(problem => `The second plan, with questions kept for that row, also stopped: ${problem}`) : [])]);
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
      const fromSet = !s.pins && hasSetQuestions(sheet);
      const allowsEarlierRepeat = (item: BookItem, key: string) => {
        if (fromSet && allowsSetQuestionRepeat(bank.snapshot.level, key, item, setOwners.get(key) ?? [])) return true;
        if (!repeatGrants) return false;
        const grant = accepted?.itemId === item.id ? accepted : repeatGrants[grantIndex];
        const [identity] = historyItems([item], shapes);
        if (!identity || !matchesEarlierSheetRepeat(grant, item, historyKey(identity.shape, identity.key), previousPrints.get(key))) return false;
        if (grant !== accepted) {
          accepted = grant;
          grantIndex++;
        }
        return true;
      };
      const problems = contentProblems(sheet, items, bookKeys, {
        allowsEarlierRepeat, preserveAnswerDenominators: sealedProofSides || preserveAnswerDenominators,
      });
      if (problems.length) return stop(problems);
      for (const item of items) for (const key of printedExerciseKeys(item.face, item.shape, item.question)) {
        bookKeys.add(key);
        setOwners.set(key, [...setOwners.get(key) ?? [], fromSet ? item : undefined]);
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
  const levelFive = book.pageLayout === LEVEL_5_PAGE_LAYOUT;
  const levelSix = book.pageLayout === LEVEL_6_PAGE_LAYOUT;
  const wholeLevel = () => [...bank.snapshot.sheets.values()].map(sheet => sheetLayout(sheet, sourceContent, library))
    .map(sheet => stories && storyChoice ? bindSheet(sheet, stories, storyChoice) : sheet);
  const openers = levelFive ? levelFivePages(sheets, library, sourceContent ? undefined : wholeLevel) : null;
  if (openers?.problems.length) return stop(openers.problems);
  const presented = openers ? openers.sheets
    : levelSix ? levelSixPages(sheets)
    : book.pageLayout === REFERENCE_PAGE_ALIGNMENT ? referenceAlignedSheets(sheets) : sheets;
  const layout = planPages(presented, shapes);
  if (!layout.ok) return layout;
  if (bookKeys) {
    const problems = [...solutionOverlapProblems(presented),
      ...presented.flatMap(({ sheet, items }) => linkedRewriteProblems(sheet, items))];
    if (problems.length) return stop(problems);
  }
  const items = presented.flatMap(entry => entry.items);
  const presentationProblems = levelFive ? levelFivePageProblems(layout.pages) : [];
  if (presentationProblems.length) return stop(presentationProblems);
  const inputHash = bookInputHash(snapshot.hash, request.value);
  return {
    ok: true, ...(levelFive && { levelFiveLayout: true as const }), ...(levelSix && { compactAnswerClearance: true as const }), bookId: book.bookId, snapshot, inputHash, items, pages: layout.pages, notices: sheets.flatMap((s) => repeatNotices(s.sheet, s.items)),
    source: { snapshot: bank.snapshot, sheets: presented.map(({ sheet, attempt, startsDay }, i) => ({
      sheet, attempt, startsDay: startsDay === true, ...(book.sheets[i].practice ? { practice: true } : {}),
    })), history,
      ...(sourceContent && { contentRules: WORKBOOK_CONTENT_RULES, ...(held && { held }) }),
      ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }) },
  };
}

export function wholeBookFindings(plan: BookPlan, pagesPerDay: number, volume?: import("../assemble/physical-schedule").Volume): BookFinding[] {
  const { snapshot, sheets, dayPlan } = plan.source;
  return [
    ...pageCountFindings(plan.pages, true),
    ...(plan.levelFiveLayout && plan.pages.some(page => page.sourceLayout) ? levelFiveRowCountFindings(plan.pages, sheets) : []),
    ...checkLevel({ snapshot, sheets, pages: plan.pages, items: plan.items, dayPlan, book: "whole", pagesPerDay, volume }),
  ];
}

export function bookCheckInput(plan: BookPlan, drawn: Rendering, options: BookCheckOptions, shapes: ShapeLibrary = SHAPES): BookCheckInput {
  return { ...plan.source, items: plan.items, pages: plan.pages, drawn, shapes, compactAnswerClearance: plan.compactAnswerClearance, ...options };
}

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
