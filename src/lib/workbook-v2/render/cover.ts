// Draws the 4 cover pages of a v2 book (UNI-252) with the pinned Typst: the front cover, the inside front with the plan of
// the days, and the inside back and back, which are white. It is apart from the book's renderer: a cover has its own
// drawing file (cover.typ, beside page.typ) and fonts (COVER_FONTS), so nothing here changes a book's pages or the identity
// that a book's record and replay hold. Like typst.ts it reads files, writes a new private folder and starts a program, and
// none of that reaches the result.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { IMAGE_PIXELS_PER_INCH } from "../contract";
import { RenderError } from "../renderer";
import { TYPE_ROLES, tokensFile, type TypeRoleName } from "../type-roles";
import { COVER_FONTS, PINS, type Pins } from "./pins";
import { checkProgram, COMPILE, EXECUTABLE_MODE, FONT_ARGS, readFonts, runTypst, TIME_LIMIT_MS, type RenderAssets } from "./typst";

/** A cover is one sheet folded around the book: front, inside front, inside back, back. */
export const COVER_PAGE_COUNT = 4;

/** One day of the plan table, as it prints: "Day 1", "3-4 · Multiplying by 5", "1–8". */
export interface CoverPlanRow { day: string; topic: string; pages: string }

/** Every word of a cover. The drawing file writes no word of its own. */
export interface CoverModel {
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
  "label": "the label of the box", "paragraph-word": "a word of the paragraph", "bullet-word": "a word of a bullet", "box": "the white box (its bottom)",
  "plan-title": "the plan title", "day": "a day of the plan", "row-word": "a word of a topic of the plan", "pages": "the pages of a day",
  "step-title": "a heading of How each day works", "step-word": "a word of How each day works", "note-word": "a word of the note", "plan": "the plan page (its bottom)",
};

/** The texts and boxes that take more room than they have, in plain words. Empty when the cover fits. */
export function coverFitProblems(fits: readonly CoverFit[]): string[] {
  const round = (n: number) => Math.round(n * 10) / 10;
  return fits.filter((f) => !(Number.isFinite(f.used) && Number.isFinite(f.room) && f.used <= f.room + 0.01))
    .map((f) => `The cover does not fit: ${FIT_WORDS[f.name] ?? f.name} needs ${round(f.used)} and has room for ${round(f.room)}.`);
}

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

/** The words of the model with what the drawing file needs besides: its pinned version, the roles, and the ink of the digits. */
const pagesFile = (model: CoverModel, pins: Pins) => JSON.stringify({ typst: pins.version, roles: COVER_ROLES, mark: digitInk(model.front.headline.mark), ...model });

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
    render: (model) => inFolder(model, async (run, folder) => {
      const [, report] = await Promise.all([
        run([...COMPILE, "cover.typ", "cover.pdf"]),
        run(["eval", ...FONT_ARGS, "--input", "report=yes", REPORT, "--in", "cover.typ"]),
      ]);
      const fits = readFits(report);
      return { pdf: await readFile(join(folder, "cover.pdf")), fits, problems: coverFitProblems(fits) };
    }),
    images: (model) => inFolder(model, async (run, folder) => {
      await run([...COMPILE, "--ppi", String(IMAGE_PIXELS_PER_INCH), "cover.typ", "cover-{p}.png"]);
      const drawn = (await readdir(folder)).filter((f) => f.endsWith(".png")).length;
      if (drawn !== COVER_PAGE_COUNT) throw new RenderError(`Typst drew ${drawn} cover pages, and a cover has ${COVER_PAGE_COUNT}.`);
      return Promise.all(Array.from({ length: COVER_PAGE_COUNT }, (_, i) => readFile(join(folder, `cover-${i + 1}.png`))));
    }),
  };
}
