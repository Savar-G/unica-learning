import { withTrueMinus } from "../layout/true-minus";
import { practiceCopiesSolution, practiceVariety, varietyPrompt } from "../checks/practice-variety";
import type { DayPlan } from "../assemble/physical-schedule";
import { plainCopy } from "../bank/plain";
import { validateSnapshot, type Snapshot, type SnapshotOptions, type TemplateLibrary } from "../bank/snapshot";
import { checkBook, formatFinding, type BookCheckInput, type BookCheckOptions, type BookFinding, type CheckedSheet } from "../checks/book-checks";
import { tailOf } from "../checks/blank";
import { finder, itemPlaces, pagePlace, placeNamer, withoutPage } from "../checks/findings";
import { pageCountFindings } from "../checks/layout-check";
import { physicalPageNumber } from "../assemble/physical-schedule";
import { checkLevel } from "../checks/level-check";
import { levelFivePageProblems } from "../checks/level-five-pages";
import { levelSevenPrintProblems } from "../checks/level-seven-print";
import { checkPage } from "../checks/page-rules";
import { practiceProblems, practicePrompt } from "../checks/practice-quality";
import { answerFormProblem, checkAnswerForms, checkPrintedAnswers, printedAnswerChecker } from "../checks/printed-answers";
import { ENGINE_VERSION, type BookItem, type PageModel, type Position, type Side } from "../contract";
import { buildPages, type PlannedSheet } from "../layout/build-pages";
import { fitDrawnWorkbookPages } from "../layout/row-fit";
import { levelFivePages } from "../layout/level-five-pages";
import { referenceAlignedSheets } from "../layout/reference-label-gap";
import { TEMPLATES } from "../layout/templates";
import { RenderError, type Renderer, type Rendering } from "../renderer";
import { SHAPES, type ShapeLibrary } from "../shapes";
import type { SnapshotSide } from "../bank/snapshot";
import { DEFAULT_INTEREST } from "../themes/types";
import { bindSheet } from "../themes/sheets";
import { bookExposure, historyItems, seenPhrasingIds, type BookHistory } from "./book-history";
import { canonicalJson } from "../hash";
import { bookInputHash, LEVEL_5_PAGE_LAYOUT, LEVEL_7_PAGE_LAYOUT, readBookRequest, REFERENCE_PAGE_ALIGNMENT } from "./book-input";
import { rowMembership } from "../checks/membership";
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
  bookId: string;
  snapshot: { id: string; hash: string };
  inputHash: string;
  items: BookItem[];
  pages: PageModel[];
  notices: string[];
  source: { snapshot: Snapshot; sheets: CheckedSheet[]; history: BookHistory | null; dayPlan?: DayPlan };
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
  if (problems.length === 0) {
    const symbolSides = new Set(sheets.flatMap(({ sheet }) => (["front", "back"] as const)
      .filter(side => sheet[side].mathSymbols === "true-minus").map(side => `${sheet.id}/${side}`)));
    return { ok: true, pages: pages.map(page => symbolSides.has(`${page.sheetId}/${page.side}`) ? withTrueMinus(page) : page) };
  }
  const wantsLog = (page: PageModel) => page.side === "front" && startsDay.get(`${page.sheetId}/${page.attempt}`) === true;
  return { ok: false, problems, findings: pageFindings(pages, items, shapes, wantsLog) };
}

function fixedPracticeDuplicates(sheets: readonly PlannedSheet[]): string[] {
  if (!sheets[0]?.sheet.front.fixedPractice) return [];
  const earlier = new Map<string, string>();
  const findings: string[] = [];
  for (const { sheet, items } of sheets) {
    const own = new Set<string>();
    for (const item of items) {
      const prompt = practicePrompt(item.face) || canonicalJson(item.face);
      const priorSheet = earlier.get(prompt);
      if (own.has(prompt) || (priorSheet && priorSheet !== sheet.id)) {
        findings.push(`Sheet "${sheet.id}", ${item.side}, question ${item.number}: repeats a fixed practice question.`);
      }
      own.add(prompt);
      earlier.set(prompt, sheet.id);
    }
  }
  return findings;
}

function localizedSide(side: SnapshotSide, spellings: ReadonlyMap<string, string>): SnapshotSide {
  const localize = (text: string) => text.replace(/\b[a-z]+\b/g, word => spellings.get(word) ?? word);
  const example = side.authoredExample;
  return { ...side, instruction: localize(side.instruction),
    ...(example && { authoredExample: { ...example, explanation: localize(example.explanation) } }) };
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
  const levelSeven = book.pageLayout === LEVEL_7_PAGE_LAYOUT;
  if (levelSeven) {
    const printProblems = levelSevenPrintProblems(new Set(book.sheets.map(({ sheet }) => sheet)));
    if (printProblems.length) return stop(printProblems);
  }

  const { stories } = bank.snapshot;
  const sourceSpelling = stories?.packs.get(stories.defaultRegion)?.spelling ?? {};
  const targetSpelling = book.stories && stories?.packs.get(book.stories.region)?.spelling;
  const spellings = new Map(Object.entries(sourceSpelling).flatMap(([key, word]) => {
    const local = targetSpelling && targetSpelling[key];
    return local && local !== word ? [[word, local] as const] : [];
  }));
  const { history } = book;
  const seen = seenPhrasingIds(history);
  const exposure = history && bookExposure(history);
  const has = rowMembership();
  const sheets: PlannedSheet[] = [];
  for (const s of book.sheets) {
    const fixed = Boolean(s.sheet.front.fixedPractice);
    const choice = book.stories && fixed ? { ...book.stories, interest: DEFAULT_INTEREST } : book.stories;
    const bound = stories && choice ? bindSheet(s.sheet, stories, choice, fixed ? [] : seen) : s.sheet;
    const sheet = levelSeven && spellings.size
      ? { ...bound, front: localizedSide(bound.front, spellings), back: localizedSide(bound.back, spellings) }
      : bound;
    for (const side of ["front", "back"] as const) {
      if (sheet[side].proofOnly && !fixed && !s.pins?.[side]) return stop([`Sheet "${sheet.id}", ${side}: the proof-only side needs its exact pins.`]);
    }
    const own = exposure?.forSheet(s.sheet.id, s.attempt) ?? null;
    const planned = fixed || s.pins ? [] : sheetItems(sheet, book.childId, s.attempt, own, own?.bookWide ? seen : undefined);
    const items: BookItem[] = [];
    for (const side of ["front", "back"] as const) {
      const fixedPins = sheet[side].fixedPractice?.[choice?.region ?? "default"];
      const requested = s.pins?.[side];
      if (fixedPins && requested && canonicalJson(fixedPins) !== canonicalJson(requested)) {
        return stop([`Sheet "${sheet.id}", ${side}: requested questions differ from fixed practice.`]);
      }
      const pins = fixedPins ?? requested;
      if (!pins) items.push(...planned.filter((item) => item.side === side));
      else {
        const exact = pinnedItems(sheet, s.attempt, side, pins, has);
        if ("problems" in exact) return stop(exact.problems);
        items.push(...exact.items);
      }
    }
    for (const side of ["front", "back"] as const) {
      if (sheet[side].variedPractice !== "all-pairs") continue;
      const current = items.filter(item => item.side === side);
      const copied = current.find(item => practiceCopiesSolution(item.face, sheet[side].authoredExample));
      if (copied) return stop([`Sheet "${sheet.id}", ${side}, question ${copied.number}: repeats its worked Solution.`]);
      const findings = practiceVariety(current.map(item => varietyPrompt(item.face)));
      if (findings.length) return stop(findings.map(({ rule, questions }) =>
        `Sheet "${sheet.id}", ${side}, questions ${questions.join(", ")}: ${rule}.`));
    }
    for (const item of items) {
      const rules = sheet[item.side].rows.find(row => row.id === item.rowId)?.practiceRules;
      if (!rules?.length) continue;
      const problems = practiceProblems(item.face, item.answer, rules);
      if (problems.length) return stop(problems.map(problem => `Sheet "${sheet.id}", ${item.side}, question ${item.number}: ${problem}.`));
    }
    if (own?.bookWide) exposure?.afterSheet(historyItems(items, shapes));
    sheets.push({ ...s, sheet, items, levelName: bank.snapshot.level.name });
  }
  const fixedFindings = fixedPracticeDuplicates(sheets);
  if (fixedFindings.length) return stop(fixedFindings);
  const levelFive = book.pageLayout === LEVEL_5_PAGE_LAYOUT;
  const aligned = levelSeven || book.pageLayout === REFERENCE_PAGE_ALIGNMENT ? referenceAlignedSheets(sheets, levelSeven) : sheets;
  const presented = levelFive ? levelFivePages(sheets, templates) : levelSeven
    ? aligned.map((entry, i) => ({ ...entry, printedFrontPage: physicalPageNumber(2 * i) }))
    : aligned;
  const layout = planPages(presented, shapes);
  if (!layout.ok) return layout;
  const items = presented.flatMap((s) => s.items);
  const presentationProblems = levelFive ? levelFivePageProblems(layout.pages) : [];
  if (presentationProblems.length) return stop(presentationProblems);
  const inputHash = bookInputHash(snapshot.hash, request.value);
  const pages = levelSeven ? layout.pages.map(page => page.regions.some(
    region => region.role === "question" && region.ink.some(mark => mark.kind === "flow"),
  ) ? { ...page, measuredStoryLayout: true as const } : page) : layout.pages;
  return {
    ok: true, ...(levelFive && { levelFiveLayout: true as const }), bookId: book.bookId, snapshot, inputHash, items, pages, notices: sheets.flatMap((s) => repeatNotices(s.sheet, s.items)),
    source: { snapshot: bank.snapshot, sheets: presented.map(({ sheet, attempt, startsDay }, i) => ({ sheet, attempt, startsDay: startsDay === true, ...(book.sheets[i].practice ? { practice: true } : {}) })), history,
      ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }) },
  };
}

export function wholeBookFindings(plan: BookPlan, pagesPerDay: number, volume?: import("../assemble/physical-schedule").Volume): BookFinding[] {
  const { snapshot, sheets, dayPlan } = plan.source;
  return [...pageCountFindings(plan.pages, true), ...checkLevel({ snapshot, sheets, pages: plan.pages, items: plan.items, dayPlan, book: "whole", pagesPerDay, volume })];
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
