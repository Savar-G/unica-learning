import { WORKBOOK_CONTENT_RULES, type WorkbookContentRules } from "../checks/content-rules";
// Reads what a book is made for: the child, the sheets and the QR text of each page. All of it comes from the caller;
// the engine makes no id, no token and no date of its own.
import { explicitDayPlanProblem, type DayPlan } from "../assemble/physical-schedule";
import { FieldReader } from "../bank/fields";
import type { Snapshot, SnapshotSheet } from "../bank/snapshot";
import type { Side } from "../contract";
import { canonicalJson, sha256 } from "../hash";
import { interestsOf } from "../themes/bind";
import { DEFAULT_INTEREST, type StoryChoice } from "../themes/types";
import { readPinnedQuestions, type PinnedQuestion } from "./pinned-questions";
import { readHistory, type BookHistory } from "./book-history";

/**
 * `startsDay` says that the sheet is the first of a day of the book, so that its front page has the time log. `practice`
 * marks the practice-only sheet of a book that ends its level (UNI-328): only the last sheet, at attempt 2 or later.
 */
export interface BookSheet { sheet: SnapshotSheet; attempt: number; qr: Record<Side, string>; startsDay: boolean; pins?: Record<Side, PinnedQuestion[]>; practice?: true }
/**
 * `stories` is the theme and the region of the word problems, or null for a snapshot with none. `history` is what the child
 * met in earlier books, or null when the request has none.
 */
export const LEVEL_5_PAGE_LAYOUT = "level-5-compact" as const;
export const REFERENCE_PAGE_ALIGNMENT = "reference-alignment" as const;
export type BookPageLayout = typeof LEVEL_5_PAGE_LAYOUT | typeof REFERENCE_PAGE_ALIGNMENT;

export interface BookRequest { pageLayout?: BookPageLayout; contentRules?: WorkbookContentRules; taughtForms?: readonly string[]; bookId: string; childId: string; sheets: BookSheet[]; dayPlan?: DayPlan; stories: StoryChoice | null; history: BookHistory | null }

/** The published identity of a plain book request and its snapshot. */
export const bookInputHash = (snapshot: string, book: unknown): string => sha256(canonicalJson({ snapshot, book }));

const isName = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value);
const isQrText = (value: unknown): value is string => typeof value === "string" && /^[!-~]+$/.test(value);

function readSheet(r: FieldReader, raw: unknown, index: number, snapshot: Snapshot): BookSheet | null {
  const place = `The book, sheet ${index + 1}`;
  const fields = r.object(place, raw, ["sheetId", "attempt", "qr"], ["startsDay", "pins", "practice"]);
  if (!fields) return null;
  const practice = Object.hasOwn(fields, "practice");
  if (practice && fields.practice !== true) r.problem(place, "practice must be true when it is given");
  const startsDay = Object.hasOwn(fields, "startsDay") ? fields.startsDay : false;
  if (typeof startsDay !== "boolean") r.problem(place, "startsDay must be true or false");
  const sheet = typeof fields.sheetId === "string" ? snapshot.sheets.get(fields.sheetId) : undefined;
  if (!sheet) r.problem(place, `the snapshot has no sheet ${JSON.stringify(fields.sheetId)}`);
  const attempt = r.count(place, fields, "attempt");
  const qr = r.object(`${place}, qr`, fields.qr, ["front", "back"]);
  if (!qr) return null;
  for (const side of ["front", "back"]) if (!isQrText(qr[side])) r.problem(place, `the QR text of the ${side} must be printable text with no space`);
  const { front, back } = qr;
  const composed = sheet?.front.exampleSource !== undefined;
  const hasPins = Object.hasOwn(fields, "pins");
  if (hasPins && !composed) r.problem(place, "only a composed sheet accepts question pins");
  if (composed && !hasPins) r.problem(place, "a composed sheet needs the approved pins for both faces");
  const rawPins = hasPins ? r.object(`${place}, pins`, fields.pins, ["front", "back"]) : null;
  const pins = rawPins && {
    front: readPinnedQuestions(r, `${place}, front pins`, rawPins, "front"),
    back: readPinnedQuestions(r, `${place}, back pins`, rawPins, "back"),
  };
  return sheet && attempt !== null && isQrText(front) && isQrText(back) && typeof startsDay === "boolean"
    ? { sheet, attempt, qr: { front, back }, startsDay, ...(pins && { pins }), ...(practice ? { practice: true as const } : {}) }
    : null;
}

/**
 * The region and the theme of the word problems: the default region of the snapshot and the default interest when the book
 * says none. An unknown one stops the book, and so does one for a snapshot with no word problems.
 */
function readStoryChoice(r: FieldReader, fields: Record<string, unknown>, { stories }: Snapshot): StoryChoice | null {
  const [hasRegion, hasScenario] = [Object.hasOwn(fields, "region"), Object.hasOwn(fields, "scenario")];
  if (!stories) {
    if (hasRegion || hasScenario) r.problem("The book", "the snapshot has no word problems, so the book has no region or scenario");
    return null;
  }
  const choice = { region: hasRegion ? fields.region : stories.defaultRegion, interest: hasScenario ? fields.scenario : DEFAULT_INTEREST };
  if (typeof choice.region !== "string" || !stories.packs.has(choice.region)) r.problem("The book", `the snapshot has no region pack ${JSON.stringify(choice.region)}`);
  if (typeof choice.interest !== "string" || !interestsOf(stories).includes(choice.interest)) r.problem("The book", `the snapshot has no scenario of the interest ${JSON.stringify(choice.interest)}`);
  return typeof choice.region === "string" && typeof choice.interest === "string" ? { region: choice.region, interest: choice.interest } : null;
}

const isFormList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0
  && value.every((form, i) => typeof form === "string" && /^[a-z0-9.-]{1,100}$/.test(form) && (i === 0 || value[i - 1] < form));

export function readBookRequest(raw: unknown, snapshot: Snapshot): BookRequest | string[] {
  const r = new FieldReader();
  const place = "The book";
  const fields = r.object(place, raw, ["bookId", "childId", "sheets"], ["region", "scenario", "history", "dayPlan", "compositionHash", "pageLayout", "contentRules", "taughtForms"]);
  if (!fields) return r.problems;
  const history = Object.hasOwn(fields, "history") ? readHistory(r, fields.history) : null;
  const stories = readStoryChoice(r, fields, snapshot);
  const { bookId, childId } = fields;
  for (const name of ["bookId", "childId"]) if (!isName(fields[name])) r.problem(place, `${name} must use only letters, digits and dashes`);
  if (history?.childId !== undefined && history.childId !== childId) r.problem(place, "the history belongs to another child");
  const sheets = r.list(place, fields, "sheets").map((s, i) => readSheet(r, s, i, snapshot)).filter((s) => s !== null);
  const { compositionHash, ...request } = fields;
  const composed = sheets.some(({ sheet }) => sheet.front.exampleSource);
  if (composed && compositionHash !== sha256(canonicalJson(request))) {
    r.problem(place, "the composed request no longer matches its approved face binding");
  }
  if (!composed && compositionHash !== undefined) r.problem(place, "only a composed book has a face binding");
  r.unique("sheet and attempt", sheets.map((s) => `${s.sheet.id}, attempt ${s.attempt}`), place);
  // A practice-only sheet only evens a book that ends its level: its last sheet, a sheet the child met before.
  sheets.forEach((s, i) => {
    if (!s.practice) return;
    if (i !== sheets.length - 1) r.problem(`${place}, sheet ${i + 1}`, "a practice-only sheet must be the last sheet of the book");
    if (s.attempt < 2) r.problem(`${place}, sheet ${i + 1}`, "a practice-only sheet must be attempt 2 or later");
  });
  // Two pages with one QR text would send the scan of one page to the answers of the other.
  r.unique("QR text", sheets.flatMap((s) => [s.qr.front, s.qr.back]), place);
  const { dayPlan, pageLayout, contentRules, taughtForms } = fields;
  if (contentRules !== undefined && contentRules !== WORKBOOK_CONTENT_RULES) r.problem(place, "the book must use supported content rules");
  if (taughtForms !== undefined && (contentRules !== WORKBOOK_CONTENT_RULES || !isFormList(taughtForms))) {
    r.problem(place, "taughtForms must be a sorted list of different form names in a book with content rules");
  }
  const supportedLayout = pageLayout === LEVEL_5_PAGE_LAYOUT || pageLayout === REFERENCE_PAGE_ALIGNMENT;
  if (pageLayout !== undefined && (!supportedLayout || composed)) {
    r.problem(place, "the book must use a supported layout, and composed books keep their approved layout");
  }
  if (Object.hasOwn(fields, "dayPlan")) {
    const problem = explicitDayPlanProblem(dayPlan, sheets.map((s) => s.startsDay));
    if (problem) r.problem(place, problem);
  }
  return r.problems.length === 0 && isName(bookId) && isName(childId)
    ? { bookId, childId, sheets, stories, history, ...(contentRules === WORKBOOK_CONTENT_RULES && { contentRules }), ...(isFormList(taughtForms) && { taughtForms }), ...(supportedLayout && { pageLayout }), ...(dayPlan === undefined ? {} : { dayPlan: dayPlan as DayPlan }) }
    : r.problems;
}
