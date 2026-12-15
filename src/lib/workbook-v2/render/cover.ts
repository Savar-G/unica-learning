// Draws the 4 cover pages of a v2 book (UNI-252) with the pinned Typst: the front cover, the inside front with the plan of
// the days, and the inside back and back, which are white. It is apart from the book's renderer: a cover has its own
// drawing file (cover.typ, beside page.typ) and fonts (COVER_FONTS), so nothing here changes a book's pages or the identity
// that a book's record and replay hold. Like typst.ts it reads files, writes a new private folder and starts a program, and
// none of that reaches the result.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { IMAGE_PIXELS_PER_INCH } from "../contract";
import { roleTextWidth } from "../layout/text-width";
import { RenderError } from "../renderer";
import { TYPE_ROLES, tokensFile, type TypeRoleName } from "../type-roles";
import { fontLetters } from "./font-letters";
import { COVER_FONTS, PINS, type Pins } from "./pins";
import { checkProgram, COMPILE, EXECUTABLE_MODE, FONT_ARGS, readFonts, runTypst, TIME_LIMIT_MS, type RenderAssets } from "./typst";

/** A cover is one sheet folded around the book: front, inside front, inside back, back. */
export const COVER_PAGE_COUNT = 4;

/**
 * One day of the plan table, as it prints: "Day 1", "3-4 · Multiplying by 5", "1–8". `short` is the topic cell of a plan
 * that needs the room: the codes of the day's topics and the first title ("3-1 · Number facts, 3-2, 3-3").
 */
export interface CoverPlanRow { day: string; topic: string; short: string; pages: string }

/** Every word of a cover. The drawing file writes no word of its own. */
export interface CoverModel {
  /** The child's first name as the cover prints it. The label and the paragraph hold it; it is not drawn on its own. */
  child: string;
  front: {
    brand: string;
    /** The big line, as "Level " and "3": the yellow line is under the digits of `mark`. */
    headline: { lead: string; mark: string };
    book: string;
    topic: string;
    label: string;
    paragraph: string;
    bullets: string[];
  };
  plan: {
    title: string;
    /** The title of a page that the table goes on to, when the days do not fit the inside front. */
    continued: string;
    head: { day: string; topic: string; pages: string };
    rows: CoverPlanRow[];
    howTitle: string;
    steps: { title: string; body: string }[];
    note: { lead: string; body: string };
  };
}

/** The role of each text of a cover (DESIGN.md section 2). The drawing file takes them from here, by these names. */
export const COVER_ROLES = {
  brand: "cover-brand", headline: "cover-level", book: "cover-book-number", topic: "cover-topic", label: "small-label", body: "body-large",
  planTitle: "plan-title", head: "small-label", day: "number-label", cell: "table-cell", pages: "table-number",
  stepTitle: "small-label", step: "plan-body", noteLead: "lead-in-label", note: "small-body",
} as const satisfies Record<string, TypeRoleName>;

/**
 * The advance and the left and right edges of the ink of each digit of Geist Light (render/fonts/Geist-Light.ttf), in
 * font units of 1000 an em: the yellow line under the digits of the front cover is as wide as their ink.
 */
export const LIGHT_DIGITS: Readonly<Record<string, readonly [advance: number, left: number, right: number]>> = {
  "0": [658, 53, 605], "1": [373, 43, 260], "2": [618, 63, 555], "3": [612, 53, 558], "4": [610, 33, 557],
  "5": [622, 63, 558], "6": [591, 53, 548], "7": [512, 20, 512], "8": [603, 43, 559], "9": [591, 43, 538],
};

/** Where the ink of some digits starts after their first advance, and how wide it is, in points at the headline role. */
export function digitInk(digits: string): { left: number; width: number } {
  const role = TYPE_ROLES[COVER_ROLES.headline];
  if (!/^\d+$/.test(digits)) throw new RenderError(`The yellow line of the cover goes under digits, and "${digits}" is not digits.`);
  const em = (units: number) => (units / 1000) * role.size;
  let x = 0;
  let left = 0;
  let right = 0;
  [...digits].forEach((digit, i) => {
    const [advance, inkLeft, inkRight] = LIGHT_DIGITS[digit];
    if (i === 0) left = x + em(inkLeft);
    right = x + em(inkRight);
    x += em(advance) + role.tracking;
  });
  return { left, width: right - left };
}

/** What the drawing file says of one text or box: the room it takes and the room it has, in points (or lines). */
export interface CoverFit { name: string; used: number; room: number }

const FIT_WORDS: Readonly<Record<string, string>> = {
  "headline": "the level line", "book": "the book number", "topic-lines": "the cover topic (lines)", "topic-word": "a word of the cover topic",
  "label-word": "a word of the label of the box", "paragraph-word": "a word of the paragraph", "bullet-word": "a word of a bullet", "box": "the white box (its bottom)",
  "plan-title": "the plan title", "day": "a day of the plan", "row-word": "a word of a topic of the plan", "pages-word": "the pages of a day",
  "step-title": "a heading of How each day works", "step-word": "a word of How each day works", "note-word": "a word of the note", "plan": "the plan page (its bottom)",
  "plan-more": "a later page of the plan (its bottom)",
};

/** The texts and boxes that take more room than they have, in plain words. Empty when the cover fits. */
export function coverFitProblems(fits: readonly CoverFit[]): string[] {
  const round = (n: number) => Math.round(n * 10) / 10;
  return fits.filter((f) => !(Number.isFinite(f.used) && Number.isFinite(f.room) && f.used <= f.room + 0.01))
    .map((f) => `The cover does not fit: ${FIT_WORDS[f.name] ?? f.name} needs ${round(f.used)} and has room for ${round(f.room)}.`);
}

/**
 * The places of the plan pages (FigJam "Plan-final") that a layout is chosen by, in px of the 816 by 1056 frame. The
 * drawing file takes them from here, so the choice and the drawing use the same numbers.
 */
export const PLAN_BOX = {
  /** The top of the plan title, and of How each day works on a page of its own. */
  top: 56,
  /** The top of the table and the height of its head. */
  table: 135.3,
  head: 34.7,
  /** The lowest that a plan page may reach. */
  bottom: 1008,
  topicWidth: 455,
  pagesWidth: 85,
  stepWidth: 205.3,
  /** The note is as wide as the table, less its padding on each side. */
  noteWidth: 646.7 - 2 * 16,
  /** The room above and below the lines of a row: as approved, and the least that still reads as a row. */
  approvedPad: 9.335,
  tightPad: 4,
  /** From the bottom of the table to How each day works, to its step titles and to its step texts; above the note; inside the note. */
  howGap: 56,
  stepTitles: 36,
  stepBodies: 64,
  noteGap: 27,
  notePad: 10.7,
} as const;

/**
 * How the plan of a book is laid out. `tables` is the count of day rows on each page from the inside front (page 2): one
 * entry while the table fits there, more when it goes on to the inside back and the back. `steps` is the page of How each
 * day works and the note.
 */
export interface PlanLayout { pad: number; short: boolean; tables: number[]; steps: 2 | 3 | 4 }

const toPx = (pt: number) => pt / 0.75;

/** The lines of a text set `width` points wide, breaking at spaces: never fewer than Typst draws, as each word is measured a little wide. */
export function linesOf(text: string, role: TypeRoleName, width: number): number {
  let lines = 1;
  let line = "";
  for (const word of text.split(" ")) {
    // A word breaks after a hyphen or a dash too, as Typst breaks it ("1001–" and "1012"): its parts join with no space.
    (word.match(BREAK_AFTER) ?? [word]).forEach((part, i) => {
      const next = line ? `${line}${i === 0 ? " " : ""}${part}` : part;
      if (line && roleTextWidth(next, role) > width) {
        lines += 1;
        line = part;
      } else line = next;
    });
  }
  return lines;
}

/** The parts of a word that a line cannot break: up to and with each hyphen or dash, then the rest. As unbroken in cover.typ. */
export const BREAK_AFTER = /[^-–—]*[-–—]|[^-–—]+$/gu;

/** The height in px of How each day works and its note, from the top of its heading. */
function stepsHeight(plan: CoverModel["plan"]): number {
  const steps = Math.max(...plan.steps.map((step) => linesOf(step.body, COVER_ROLES.step, 0.75 * PLAN_BOX.stepWidth)));
  // The lead of the note is bold: measuring all of it in the bold role is a little wide, never narrow.
  const note = linesOf(`${plan.note.lead} ${plan.note.body}`, COVER_ROLES.noteLead, 0.75 * PLAN_BOX.noteWidth);
  return PLAN_BOX.stepBodies + steps * toPx(TYPE_ROLES[COVER_ROLES.step].lineHeight) + PLAN_BOX.noteGap + note * toPx(TYPE_ROLES[COVER_ROLES.note].lineHeight) + PLAN_BOX.notePad;
}

/**
 * The layout of the plan: the first of these that fits, so that every book has every day and its pages. 1. As approved.
 * 2. Rows with less room above and below. 3. A day of several topics shows their codes and its first title. 4. How each day
 * works and the note move to the inside back (page 3). 5. The table goes on to the inside back, and to the back for the
 * longest books, with How each day works after its last row, or on the next page. Rows are measured a little wide, so the
 * drawing is never taller than this; the drawing file still measures each page and refuses one that does not fit.
 */
export function planLayout(plan: CoverModel["plan"]): PlanLayout {
  const line = toPx(TYPE_ROLES[COVER_ROLES.cell].lineHeight);
  const rowsTop = PLAN_BOX.table + PLAN_BOX.head;
  const room = PLAN_BOX.bottom - rowsTop;
  const steps = PLAN_BOX.howGap + stepsHeight(plan);
  const heights = (pad: number, short: boolean) => plan.rows.map((row) => {
    const lines = Math.max(linesOf(short ? row.short : row.topic, COVER_ROLES.cell, 0.75 * PLAN_BOX.topicWidth), linesOf(row.pages, COVER_ROLES.pages, 0.75 * PLAN_BOX.pagesWidth));
    return lines * line + 2 * pad;
  });
  const total = (rows: number[]) => rows.reduce((a, b) => a + b, 0);
  for (const [pad, short] of [[PLAN_BOX.approvedPad, false], [PLAN_BOX.tightPad, false], [PLAN_BOX.tightPad, true]] as const) {
    if (total(heights(pad, short)) + steps <= room) return { pad, short, tables: [plan.rows.length], steps: 2 };
  }
  const rows = heights(PLAN_BOX.tightPad, true);
  if (total(rows) <= room) return { pad: PLAN_BOX.tightPad, short: true, tables: [plan.rows.length], steps: 3 };
  const tables: number[] = [];
  let used = 0;
  let count = 0;
  for (const height of rows) {
    if (count > 0 && used + height > room && tables.length < 2) {
      tables.push(count);
      [used, count] = [0, 0];
    }
    used += height;
    count += 1;
  }
  tables.push(count);
  const after = 1 + tables.length;
  return { pad: PLAN_BOX.tightPad, short: true, tables, steps: (used + steps <= room ? after : Math.min(after + 1, 4)) as PlanLayout["steps"] };
}

/** Each text of a cover with the role it prints in. */
export function coverTexts(model: CoverModel): { key: keyof typeof COVER_ROLES; text: string }[] {
  const { front, plan } = model;
  const each = (key: keyof typeof COVER_ROLES, ...texts: string[]) => texts.map((text) => ({ key, text }));
  return [
    ...each("brand", front.brand), ...each("headline", front.headline.lead, front.headline.mark), ...each("book", front.book), ...each("topic", front.topic),
    ...each("label", front.label), ...each("body", front.paragraph, ...front.bullets),
    ...each("planTitle", plan.title, plan.continued), ...each("head", ...Object.values(plan.head)),
    ...plan.rows.flatMap((row) => [...each("day", row.day), ...each("cell", row.topic, row.short), ...each("pages", row.pages)]),
    ...each("stepTitle", plan.howTitle, ...plan.steps.map((step) => step.title)), ...each("step", ...plan.steps.map((step) => step.body)),
    ...each("noteLead", plan.note.lead), ...each("note", plan.note.body),
  ];
}

/** A letter for a message: itself in quotes, and its code point, so that an invisible one can be found too. */
const shown = (letter: string) => `"${letter}" (U+${letter.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`;

/**
 * The letters of a cover that the font of their role does not have, in plain words: Typst would draw them as nothing.
 * Empty when every letter prints. The name comes first, as it is the text a family typed.
 */
export function missingLetterProblems(model: CoverModel, lettersOf: (fontFile: string) => ReadonlySet<number> | undefined): string[] {
  const name = new Set<string>();
  const other = new Set<string>();
  const nameLetters = new Set([...model.child]);
  for (const { key, text } of coverTexts(model)) {
    const letters = lettersOf(`${TYPE_ROLES[COVER_ROLES[key]].font}.ttf`);
    for (const letter of text) {
      if (letters?.has(letter.codePointAt(0)!)) continue;
      (nameLetters.has(letter) && text.includes(model.child) ? name : other).add(letter);
    }
  }
  return [
    ...(name.size > 0 ? [`The cover font cannot print some letters of this name: ${[...name].map(shown).join(", ")} in "${model.child}".`] : []),
    ...(other.size > 0 ? [`The cover font cannot print some letters of the cover: ${[...other].map(shown).join(", ")}.`] : []),
  ];
}

/** The PDF of a cover, with the room that each text took. When a letter cannot print, nothing is drawn: `pdf` is empty and `problems` says why. */
export interface CoverRendering { pdf: Uint8Array; fits: CoverFit[]; problems: string[] }

export interface CoverRenderer {
  /** The 4 pages as one PDF, with the room that each text took, and a problem for each text that does not fit. */
  render(model: CoverModel): Promise<CoverRendering>;
  /** One PNG a page, for a look at the cover. */
  images(model: CoverModel): Promise<Uint8Array[]>;
}

const REPORT = "(fits: query(<fit>).map(it => it.value), pages: query(<cover-page>).len())";

/** The fits of a report, or an error when Typst said something else. */
function readFits(json: string): CoverFit[] {
  const report: unknown = JSON.parse(json);
  const fits = typeof report === "object" && report !== null ? (report as { fits?: unknown; pages?: unknown }) : {};
  if (fits.pages !== COVER_PAGE_COUNT) throw new RenderError(`Typst drew ${String(fits.pages)} cover pages, and a cover has ${COVER_PAGE_COUNT}.`);
  if (!Array.isArray(fits.fits)) throw new RenderError("Typst reported fits that cannot be read.");
  return fits.fits.map((f: unknown) => {
    const r = (typeof f === "object" && f !== null ? f : {}) as Record<string, unknown>;
    return { name: String(r.name), used: typeof r.used === "number" ? r.used : Number.NaN, room: typeof r.room === "number" ? r.room : Number.NaN };
  });
}

/** The words of the model with what the drawing file needs besides: its pinned version, the roles, the ink of the digits and the plan's layout. */
const pagesFile = (model: CoverModel, pins: Pins) =>
  JSON.stringify({ typst: pins.version, roles: COVER_ROLES, mark: digitInk(model.front.headline.mark), planBox: PLAN_BOX, layout: planLayout(model.plan), ...model });

/**
 * Checks the program and the cover fonts against their pins, reads the drawing file (cover.typ beside the book's
 * page.typ in `assets`), and gives the renderer of covers.
 */
export async function openCoverRenderer(assets: RenderAssets, pins: Pins = PINS, fonts: Readonly<Record<string, string>> = COVER_FONTS): Promise<CoverRenderer> {
  const target = pins.targets[assets.target]?.programSha256;
  const copyIfNotExecutable = assets.copyIfNotExecutable === true;
  const templatePath = join(dirname(assets.template), "cover.typ");
  const checked = await checkProgram(assets.program, target, pins.version, assets.target, copyIfNotExecutable);
  const template = await readFile(templatePath).catch(() => null);
  if (!template) throw new RenderError(`The drawing file ${templatePath} is not there.`);
  const fontFiles = await readFonts(assets.fontsDir, fonts);
  const letters = new Map(fontFiles.map(({ file, bytes }) => [file, fontLetters(bytes)]));
  const missing = (model: CoverModel) => missingLetterProblems(model, (file) => letters.get(file));

  const inFolder = async <T>(model: CoverModel, work: (run: (args: readonly string[]) => Promise<string>, folder: string) => Promise<T>): Promise<T> => {
    const again = await checkProgram(assets.program, checked.sha256, pins.version, assets.target, copyIfNotExecutable);
    const folder = await mkdtemp(join(tmpdir(), "workbook-v2-cover-"));
    try {
      let executable = assets.program;
      if (again.stageBytes) {
        executable = join(folder, "typst");
        await writeFile(executable, again.stageBytes, { mode: EXECUTABLE_MODE });
        await chmod(executable, EXECUTABLE_MODE);
      }
      await writeFile(join(folder, "cover.typ"), template);
      await writeFile(join(folder, "pages.json"), pagesFile(model, pins));
      await writeFile(join(folder, "tokens.json"), tokensFile());
      await mkdir(join(folder, "fonts"));
      for (const { file, bytes } of fontFiles) await writeFile(join(folder, "fonts", file), bytes);
      return await work((args) => runTypst(executable, folder, args, TIME_LIMIT_MS), folder);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };

  return {
    render: async (model) => {
      const problems = missing(model);
      if (problems.length > 0) return { pdf: new Uint8Array(0), fits: [], problems };
      return inFolder(model, async (run, folder) => {
        const [, report] = await Promise.all([
          run([...COMPILE, "cover.typ", "cover.pdf"]),
          run(["eval", ...FONT_ARGS, "--input", "report=yes", REPORT, "--in", "cover.typ"]),
        ]);
        const fits = readFits(report);
        return { pdf: await readFile(join(folder, "cover.pdf")), fits, problems: coverFitProblems(fits) };
      });
    },
    images: (model) => {
      const problems = missing(model);
      if (problems.length > 0) throw new RenderError(problems.join(" "));
      return inFolder(model, async (run, folder) => {
        await run([...COMPILE, "--ppi", String(IMAGE_PIXELS_PER_INCH), "cover.typ", "cover-{p}.png"]);
        const drawn = (await readdir(folder)).filter((f) => f.endsWith(".png")).length;
        if (drawn !== COVER_PAGE_COUNT) throw new RenderError(`Typst drew ${drawn} cover pages, and a cover has ${COVER_PAGE_COUNT}.`);
        return Promise.all(Array.from({ length: COVER_PAGE_COUNT }, (_, i) => readFile(join(folder, `cover-${i + 1}.png`))));
      });
    },
  };
}
