// The only module that calls Typst, behind the `Renderer` interface. It is not pure: it reads files, writes a new private
// folder and starts a program. None of that reaches the result: the same pages, program, drawing file, type tokens and fonts
// give the same bytes. The drawing file and the fonts are read and checked once; each drawing uses that copy and nothing
// else. The drawing file reads the type tokens (design/tokens.json) as the file tokens.json beside it.
import { execFile } from "node:child_process";
import { access, chmod, constants, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { IMAGE_PIXELS_PER_INCH, type DrawnText, type PageModel } from "../contract";
import { notationText, readNotation } from "../notation";
import { sha256 } from "../hash";
import { INK_GREYS } from "../line-graph";
import { RenderError, type Renderer, type Rendering, type Report } from "../renderer";
import { isRecord } from "../shapes/shape";
import { tokensFile } from "../type-roles";
import { PINS, type Pins } from "./pins";
import { readRegularFile } from "./regular-file";

export const TIME_LIMIT_MS = 60_000;
const OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
export const EXECUTABLE_MODE = 0o755;

export interface RenderAssets {
  /** The installed Typst program. */
  program: string;
  /** The computer that the program is for, as Typst names it. */
  target: string;
  fontsDir: string;
  /** The drawing file. */
  template: string;
  /** Copy verified program bytes into each render's private temp folder when the program is not executable. */
  copyIfNotExecutable?: boolean;
}

export interface OpenRendererOptions {
  timeoutMs?: number;
}

const TARGETS: Readonly<Record<string, string>> = {
  "darwin arm64": "aarch64-apple-darwin",
  "darwin x64": "x86_64-apple-darwin",
  "linux x64": "x86_64-unknown-linux-musl",
  "linux arm64": "aarch64-unknown-linux-musl",
};

/** The name that Typst gives this kind of computer. */
export function typstTarget(platform: string, arch: string): string {
  const target = TARGETS[`${platform} ${arch}`];
  if (target === undefined) throw new RenderError(`The workbook engine has no pinned Typst for ${platform} ${arch}.`);
  return target;
}

/** Where the install script puts Typst: outside every checkout, so that all worktrees share it. */
export const typstProgram = (home: string, target: string, version: string): string => join(home, ".cache", "unica-learning", "typst", version, target, "typst");

/** The fonts and the drawing file of a checkout. */
export function drawingFiles(root: string): Pick<RenderAssets, "fontsDir" | "template"> {
  const render = join(root, "src", "lib", "workbook-v2", "render");
  return { fontsDir: join(render, "fonts"), template: join(render, "page.typ") };
}

/** The files of a checkout and the installed Typst of a computer. */
export function projectAssets(root: string, home: string, platform: string, arch: string): RenderAssets {
  const target = typstTarget(platform, arch);
  return { target, program: typstProgram(home, target, PINS.version), ...drawingFiles(root) };
}

/** Everything that draws a book. The program stays in its place, because it is large; the rest is held here. */
interface DrawingKit {
  pins: Pins;
  /** The full path, which no working folder changes. */
  program: string;
  programSha256: string;
  copyIfNotExecutable: boolean;
  template: Uint8Array;
  fonts: readonly { file: string; bytes: Uint8Array }[];
}

interface CheckedProgram {
  sha256: string;
  stageBytes: Uint8Array | null;
}

/**
 * The program starts from the place that was checked. Someone who can change that file between the check and the start
 * can change this code too, and a copy for each drawing would be checked again by macOS, which takes seconds.
 */
export async function checkProgram(
  program: string,
  hash: string | undefined,
  version: string,
  target: string,
  copyIfNotExecutable: boolean,
): Promise<CheckedProgram> {
  const bytes = await readRegularFile(program);
  if (!bytes) throw new RenderError(`Typst ${version} is not at ${program}. Run "npm run typst:install" once.`);
  if (hash === undefined || sha256(bytes) !== hash) throw new RenderError(`The program ${program} is not the pinned Typst ${version} for ${target}.`);
  const executable = await access(program, constants.X_OK).then(() => true, () => false);
  if (!executable) {
    if (!copyIfNotExecutable) throw new RenderError(`The program ${program} may not run. Run "npm run typst:install" once.`);
    return { sha256: hash, stageBytes: bytes };
  }
  return { sha256: hash, stageBytes: null };
}

/** Reads each font of `pinned` from the folder and checks it against its hash. */
export async function readFonts(fontsDir: string, pinned: Readonly<Record<string, string>>): Promise<DrawingKit["fonts"]> {
  const fonts: { file: string; bytes: Uint8Array }[] = [];
  for (const [file, hash] of Object.entries(pinned)) {
    const bytes = await readFile(join(fontsDir, file)).catch(() => null);
    if (!bytes) throw new RenderError(`The font ${file} is not in ${fontsDir}.`);
    if (sha256(bytes) !== hash) throw new RenderError(`The font ${file} is not the pinned file.`);
    fonts.push({ file, bytes });
  }
  return fonts;
}

async function readKit(assets: RenderAssets, pins: Pins): Promise<DrawingKit> {
  const program = resolve(assets.program);
  const copyIfNotExecutable = assets.copyIfNotExecutable === true;
  const checked = await checkProgram(program, pins.targets[assets.target]?.programSha256, pins.version, assets.target, copyIfNotExecutable);
  const template = await readFile(assets.template).catch(() => null);
  if (!template) throw new RenderError(`The drawing file ${assets.template} is not there.`);
  return { pins, program, programSha256: checked.sha256, copyIfNotExecutable, template, fonts: await readFonts(assets.fontsDir, pins.fonts) };
}

/** Runs Typst with no environment of the computer, so that no setting reaches it. Any warning is a failure. */
export function runTypst(program: string, folder: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((done, fail) => {
    execFile(program, args, { cwd: folder, env: { NODE_ENV: "production" }, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: OUTPUT_LIMIT_BYTES }, (error, stdout, stderr) => {
      if (error || stderr.trim() !== "") fail(new RenderError(`Typst reported: ${stderr.trim() || error?.message || "nothing"}`));
      else done(stdout);
    });
  });
}

const REPORT = "(positions: query(<position>), texts: query(<drawn>), starts: query(<start>), ends: query(<end>)).pairs().map(((name, all)) => (name, all.map(it => it.value))).to-dict()";
/** How Typst names the weights of the fonts. */
const WEIGHTS: Readonly<Record<string, number>> = { light: 300, regular: 400, medium: 500, semibold: 600, bold: 700 };

/** What Typst says that it drew. A number that cannot be read becomes NaN, which matches no place in the model. */
function readReport(json: string): Report {
  const report: unknown = JSON.parse(json);
  const list = (name: string): Record<string, unknown>[] => {
    const values = isRecord(report) ? report[name] : null;
    if (!Array.isArray(values) || !values.every(isRecord)) throw new RenderError(`Typst reported ${name} that cannot be read.`);
    return values;
  };
  const number = (value: unknown) => (typeof value === "number" ? value : Number.NaN);
  const point = (value: unknown) => (isRecord(value) ? { x: number(value.x), y: number(value.y) } : { x: Number.NaN, y: Number.NaN });
  // Each text has one start and one end, in the order of the pages.
  const [starts, ends] = [list("starts"), list("ends")];
  return {
    positions: list("positions").map((p) => ({ id: String(p.id), sheet: number(p.sheet), rect: { x: number(p.x), y: number(p.y), w: number(p.w), h: number(p.h) } })),
    texts: list("texts").map((t, i): DrawnText => {
      const [start, end] = [point(starts[i]), point(ends[i])];
      const base = {
        sheet: number(t.sheet), x: number(t.x), y: number(t.y), font: String(t.font), size: number(t.size), weight: number(WEIGHTS[String(t.weight)]),
        tracking: number(t.appliedTracking), start, end,
        flow: isRecord(t.flow) ? { space: number(t.flow.space), rise: number(t.flow.rise), fall: number(t.flow.fall) } : null,
      };
      if (!("notation" in t)) return { ...base, text: String(t.text), natural: { w: number(t.width), capitals: number(t.capitals), above: number(t.above), below: number(t.below) } };
      // Notation reports the top of its box and its height; the line it stands on is where it starts.
      const read = readNotation(t.notation);
      if (!read.ok) throw new RenderError(`Typst reported notation that cannot be read: ${read.problem}`);
      const above = start.y - number(t.y);
      return { ...base, text: notationText(read.notation), notation: read.notation, natural: { w: number(t.width), capitals: 0, above, below: number(t.height) - above } };
    }),
  };
}

/** The folder of one drawing, with the checked files in it. */
interface Drawing { folder: string; run(args: readonly string[]): Promise<string>; pages: readonly PageModel[] }

export const FONT_ARGS = ["--ignore-system-fonts", "--ignore-embedded-fonts", "--font-path", "fonts"];
export const COMPILE = ["compile", ...FONT_ARGS, "--creation-timestamp", "0"];

async function drawPdf({ folder, run }: Drawing): Promise<Uint8Array> {
  await run([...COMPILE, "page.typ", "book.pdf"]);
  return readFile(join(folder, "book.pdf"));
}

async function drawImages({ folder, run, pages }: Drawing): Promise<Uint8Array[]> {
  await run([...COMPILE, "--ppi", String(IMAGE_PIXELS_PER_INCH), "page.typ", "page-{p}.png"]);
  const drawn = (await readdir(folder)).filter((f) => f.endsWith(".png")).length;
  if (drawn !== pages.length) throw new RenderError(`Typst drew ${drawn} pages and the book has ${pages.length}.`);
  return Promise.all(pages.map((_, i) => readFile(join(folder, `page-${i + 1}.png`))));
}

const drawReport = async ({ run }: Drawing): Promise<Report> => readReport(await run(["eval", ...FONT_ARGS, "--input", "report=yes", REPORT, "--in", "page.typ"]));

async function drawAll(drawing: Drawing): Promise<Rendering> {
  const runs = await Promise.allSettled([drawPdf(drawing), drawImages(drawing), drawReport(drawing)] as const);
  // All three have ended here, so a failed one leaves nothing that still writes to the folder.
  const failed = runs.find((r) => r.status === "rejected");
  const [pdf, images, report] = runs;
  if (failed || pdf.status === "rejected" || images.status === "rejected" || report.status === "rejected") throw failed?.reason;
  return { pdf: pdf.value, images: images.value, ...report.value };
}

/** Puts the checked files in the folder, with the program when it may not run in its own place. */
async function fillFolder({ pins, program, template, fonts }: DrawingKit, folder: string, pages: readonly PageModel[], stageBytes: Uint8Array | null): Promise<string> {
  let executable = program;
  if (stageBytes) {
    executable = join(folder, "typst");
    await writeFile(executable, stageBytes, { mode: EXECUTABLE_MODE });
    await chmod(executable, EXECUTABLE_MODE);
  }
  await writeFile(join(folder, "page.typ"), template);
  await writeFile(join(folder, "pages.json"), JSON.stringify({ typst: pins.version, greys: INK_GREYS, pages }));
  await writeFile(join(folder, "tokens.json"), tokensFile());
  await mkdir(join(folder, "fonts"));
  for (const { file, bytes } of fonts) await writeFile(join(folder, "fonts", file), bytes);
  return executable;
}

/** The hash of what the drawing file draws with: its own bytes, then the type tokens that it reads. */
export const drawingHash = (template: Uint8Array): string => sha256(Buffer.concat([template, Buffer.from(tokensFile(), "utf8")]));

/** Checks the program and the fonts against their pins, reads the drawing file, and gives the renderer that uses them. */
export async function openRenderer(assets: RenderAssets, pins: Pins = PINS, options: OpenRendererOptions = {}): Promise<Renderer> {
  const timeoutMs = options.timeoutMs ?? TIME_LIMIT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIME_LIMIT_MS) throw new RenderError(`The time limit must be a whole number of milliseconds from 1 to ${TIME_LIMIT_MS}.`);
  const kit = await readKit(assets, pins);
  const inFolder = async <T>(pages: readonly PageModel[], work: (drawing: Drawing) => Promise<T>): Promise<T> => {
    if (pages.length === 0) throw new RenderError("There is no page to draw.");
    // Another program in its place since the check would draw a book that its record does not name.
    const checked = await checkProgram(kit.program, kit.programSha256, pins.version, assets.target, kit.copyIfNotExecutable);
    const folder = await mkdtemp(join(tmpdir(), "workbook-v2-"));
    try {
      const executable = await fillFolder(kit, folder, pages, checked.stageBytes);
      return await work({ folder, pages, run: (args) => runTypst(executable, folder, args, timeoutMs) });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
  return {
    identity: { typst: pins.version, program: kit.programSha256, template: drawingHash(kit.template), fonts: { ...pins.fonts } },
    render: (pages) => inFolder(pages, drawAll),
    images: (pages) => inFolder(pages, drawImages),
    report: (pages) => inFolder(pages, drawReport),
  };
}
