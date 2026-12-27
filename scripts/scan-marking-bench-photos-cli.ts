import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import { applyTransform, perspectiveTransform } from "@/lib/scan-calibration";
import { runScanCrops, scanPartPath } from "@/lib/scan-crops";
import { memoryScanCropStore } from "@/lib/scan-crops-memory";
import type { BenchItem, BenchPage, BenchSet, Condition, WrittenRegion } from "@/lib/scan-marking-bench";
import { between, glyphOf, normal, Page, pick, rng, scribble, strikeOut, writeText, type Colour, type Glyph, type Glyphs, type Pen, type Rng } from "@/lib/scan-marking-bench-ink";
import { gridPixel } from "@/lib/scan-synthetic";
import type { Box, Point } from "@/lib/workbook-print-contract";
import { matchAnswer } from "@/lib/workbook-v2/answer-kinds";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import type { AnswerPart } from "@/lib/workbook-v2/contract";
import { sha256 } from "@/lib/workbook-v2/hash";
import { LINE_GRAPH_TEMPLATE, type LineGraph } from "@/lib/workbook-v2/line-graph";
import { PINS } from "@/lib/workbook-v2/render/pins";
import { drawingFiles, openRenderer } from "@/lib/workbook-v2/render/typst";
import { upperAlgebraSide } from "@/lib/workbook-v2/testing/upper-algebra-side";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { writeBook } from "@/lib/workbook-v2-publish/contract-writer";
import type { CONFORMANCE_SNAPSHOT } from "@/lib/workbook-v2-publish/conformance-book.fixtures";
import { memory, PARENT, scanConformanceRequest } from "@/lib/workbook-v2-publish/publish.fixtures";
import fixtures from "@/lib/scan-marking-comparison.test-fixtures.json";

// External (NIST): EMNIST ByClass is United States government data written by census staff and high school students, with no names attached.
const [out, emnist, typst] = process.argv.slice(2, 5).map(p => resolve(p)), only = process.argv[5];
if (!out || !emnist || !typst) throw Error("usage: scan-marking-bench.mjs photos OUT EMNIST_FOLDER TYPST_PROGRAM [screen|confirm|again]");

const SCALE = 2, WIDTH = 1275, HEIGHT = 1650;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const LETTERS_USED = "acdehinorstuvxy";
type Bank = Map<string, { clear: Glyph[]; messy: Glyph[] }>;

async function samples(kind: "train" | "test") {
  const read = async (name: string) => gunzipSync(await readFile(join(emnist, `emnist-byclass-${kind}-${name}.gz`)));
  return { images: (await read("images-idx3-ubyte")).subarray(16), labels: (await read("labels-idx1-ubyte")).subarray(8) };
}
const charOf = (label: number) => label < 10 ? String(label) : label >= 36 ? LETTERS[label - 36] : null;
function upright(images: Uint8Array, n: number): Uint8Array {
  const flat = new Uint8Array(784);
  for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) flat[y * 28 + x] = images[n * 784 + x * 28 + y];
  return flat;
}

async function glyphBanks(): Promise<{ screen: Bank; confirm: Bank }> {
  const cache = join(out, "glyphs.json");
  const saved = await readFile(cache, "utf8").catch(() => null);
  const test = await samples("test");
  let chosen: { n: number; char: string; agree: number }[];
  if (saved) chosen = JSON.parse(saved);
  else {
    const train = await samples("train");
    chosen = [];
    for (const family of [[..."0123456789"], [...LETTERS_USED]]) {
      const perChar = family.length === 10 ? 2400 : 900, wanted = 420;
      const rows: Float32Array[] = [], names: string[] = [], count = new Map<string, number>();
      for (let n = 0; n < train.labels.length; n++) {
        const char = charOf(train.labels[n]);
        if (!char || !family.includes(char) || (count.get(char) ?? 0) >= perChar) continue;
        count.set(char, (count.get(char) ?? 0) + 1); names.push(char); rows.push(Float32Array.from(upright(train.images, n), v => v / 255));
      }
      const got = new Map<string, number>();
      for (let n = 0; n < test.labels.length; n++) {
        const char = charOf(test.labels[n]);
        if (!char || !family.includes(char) || (got.get(char) ?? 0) >= wanted) continue;
        got.set(char, (got.get(char) ?? 0) + 1);
        const one = Float32Array.from(upright(test.images, n), v => v / 255);
        const near: { d: number; char: string }[] = [];
        for (let i = 0; i < rows.length; i++) {
          let d = 0;
          const row = rows[i], limit = near.length < 15 ? Infinity : near[14].d;
          for (let k = 0; k < 784 && d < limit; k++) { const diff = row[k] - one[k]; d += diff * diff; }
          if (d < limit) { near.push({ d, char: names[i] }); near.sort((a, b) => a.d - b.d); near.length = Math.min(near.length, 15); }
        }
        chosen.push({ n, char, agree: near.filter(x => x.char === char).length });
      }
    }
    await writeFile(cache, JSON.stringify(chosen));
  }
  const banks = { screen: new Map() as Bank, confirm: new Map() as Bank };
  chosen.forEach(({ n, char, agree }, i) => {
    const glyph = agree >= 10 ? glyphOf(upright(test.images, n)) : null;
    if (!glyph) return;
    const bank = i % 4 === 0 ? banks.screen : banks.confirm;
    if (!bank.has(char)) bank.set(char, { clear: [], messy: [] });
    if (agree >= (/\d/.test(char) ? 15 : 13)) bank.get(char)!.clear.push(glyph);
    else if (agree <= 13) bank.get(char)!.messy.push(glyph);
  });
  for (const char of "0123456789" + LETTERS_USED) for (const bank of [banks.screen, banks.confirm]) if ((bank.get(char)?.clear.length ?? 0) < 3) throw Error(`too few clear samples of ${char}`);
  return banks;
}

function hand(bank: Bank, r: Rng, messy: () => boolean): Glyphs {
  const own = new Map<string, Glyph[]>();
  return (char) => {
    const found = bank.get(char.toLowerCase());
    if (!found) throw Error(`no handwriting for ${char}`);
    if (messy() && found.messy.length) return pick(r, found.messy);
    if (!own.has(char)) own.set(char, Array.from({ length: 4 }, () => pick(r, found.clear)));
    return pick(r, own.get(char)!);
  };
}

const LOOK_ALIKE: Record<string, string> = { 0: "6", 1: "7", 2: "7", 3: "8", 4: "9", 5: "6", 6: "0", 7: "1", 8: "3", 9: "4" };
function wrongFor(r: Rng, part: AnswerPart, key: string): string {
  for (let i = 0; i < 200; i++) {
    let text = key;
    if (part.kind === "place-name") text = pick(r, ["tenths", "hundredths", "thousandths"]);
    else {
      const at = [...key].flatMap((c, n) => /\d/.test(c) ? [n] : []), n = pick(r, at);
      const digit = r() < 0.55 ? LOOK_ALIKE[key[n]] : pick(r, [..."0123456789"]);
      text = key.slice(0, n) + digit + key.slice(n + 1);
      if (r() < 0.12 && key.startsWith("-") && part.kind === "signed-number") text = key.slice(1);
      if (/(^|\D)0\d/.test(text) && !/\./.test(text)) continue;
    }
    if (text !== key && matchAnswer(text, part)?.result === "wrong") return text;
  }
  throw Error(`no wrong answer for ${key}`);
}
function rightFor(r: Rng, part: AnswerPart): string {
  if (part.name === "x" && part.kind === "signed-number" && r() < 0.3) return `x = ${part.value}`;
  return part.value;
}

const PENS: Record<"pencil" | "faint" | "blue" | "black", Pen> = {
  pencil: { colour: [70, 70, 76], strength: 0.86, grain: 0.4, width: 2.6 },
  faint: { colour: [110, 110, 116], strength: 0.52, grain: 0.5, width: 2.2 },
  blue: { colour: [28, 44, 140], strength: 0.95, grain: 0.08, width: 2.6 },
  black: { colour: [24, 24, 28], strength: 0.95, grain: 0.08, width: 2.8 },
};

type Case = "right" | "wrong" | "blank" | "replaced" | "overwritten" | "scribbled" | "messy";
function caseOf(r: Rng): Case {
  const v = r();
  return v < 0.58 ? "right" : v < 0.8 ? "wrong" : v < 0.87 ? "blank" : v < 0.91 ? "replaced" : v < 0.93 ? "overwritten" : v < 0.95 ? "scribbled" : "messy";
}

function writeAnswer(page: Page, bank: Bank, own: Glyphs, r: Rng, part: AnswerPart, box: Box, kind: Case, stacked: boolean): WrittenRegion {
  const right = rightFor(r, part), wrong = wrongFor(r, part, part.value), size = between(r, 38, 56);
  const inside = { x: box.x + 5, y: box.y + 5, width: box.width - 10, height: box.height - 10 };
  const done = (text: string): WrittenRegion => ({ regionId: part.name, text });
  if (kind === "blank") return done("");
  if (kind === "scribbled") { scribble(page, r, writeText(page, own, r, wrong, inside, { size, stacked })); return { regionId: part.name, text: null }; }
  if (kind === "replaced") {
    const half = inside.width / 2;
    strikeOut(page, r, writeText(page, own, r, wrong, { ...inside, width: half - 4 }, { size: size * 0.85, stacked }));
    writeText(page, own, r, right, { ...inside, x: inside.x + half + 4, width: half - 4 }, { size: size * 0.85, stacked });
    return done(right);
  }
  if (kind === "overwritten") {
    const at = r();
    writeText(page, own, r, wrong, inside, { size: 48, at, stacked });
    writeText(page, own, r, right, inside, { size: 48, at, stacked });
    return { regionId: part.name, text: null, last: right };
  }
  const text = kind === "wrong" || (kind === "messy" && r() < 0.35) ? wrong : right;
  const over = kind !== "messy" && box.width < 200 && r() < 0.06;
  writeText(page, kind === "messy" ? hand(bank, r, () => r() < 0.6) : own, r, text, over ? { ...inside, x: inside.x + inside.width * 0.14, width: inside.width * 0.98 } : inside, { size, stacked, ...(over ? { align: "end" as const } : {}) });
  return done(text);
}

function drawLines(page: Page, own: Glyphs, box: Box, graph: LineGraph, kind: "right" | "wrong" | "blank"): WrittenRegion {
  if (kind === "blank") return { regionId: "drawing", text: "" };
  const rows: string[] = [];
  graph.lines.forEach((line, i) => {
    let [a, b] = [line[0], line[line.length - 1]];
    const dx = b.x - a.x, dy = b.y - a.y, fits = (p: Point) => p.x >= graph.left + 0.4 && p.x <= graph.left + graph.cells - 0.4 && p.y >= graph.bottom + 0.4 && p.y <= graph.bottom + graph.cells - 0.4;
    if (kind === "wrong" && i === graph.lines.length - 1) {
      const move = [2, -2].find(m => fits({ x: a.x, y: a.y + m }) && fits({ x: b.x, y: b.y + m }))!;
      a = { x: a.x, y: a.y + move }; b = { x: b.x, y: b.y + move };
    }
    for (const t of [0.5, 0.25]) {
      if (fits({ x: a.x - dx * t, y: a.y - dy * t })) a = { x: a.x - dx * t, y: a.y - dy * t };
      if (fits({ x: b.x + dx * t, y: b.y + dy * t })) b = { x: b.x + dx * t, y: b.y + dy * t };
    }
    page.stroke([gridPixel(box, graph, a), gridPixel(box, graph, b)], 3, 0.4);
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, show = (p: Point) => `${Number(p.x.toFixed(2))},${Number(p.y.toFixed(2))}`;
    let label = "";
    if (graph.lines.length > 1) {
      const step = box.width / graph.cells, length = Math.hypot(b.x - a.x, b.y - a.y), away = 15 / step;
      const at = { x: a.x + (b.x - a.x) * 0.86 - (b.y - a.y) / length * away, y: a.y + (b.y - a.y) * 0.86 + (b.x - a.x) / length * away }, c = gridPixel(box, graph, at);
      page.glyph(own(String(i + 1)), c.x - 3, c.y - 6, 12);
      page.stroke(Array.from({ length: 13 }, (_, k) => ({ x: c.x + 9 * Math.cos(k * Math.PI / 6), y: c.y + 9 * Math.sin(k * Math.PI / 6) })), 1.6, 0.15);
      label = " " + show(at);
    }
    rows.push(`${i + 1} ${show(a)} ${show(middle)} ${show(b)}${label}`);
  });
  return { regionId: "drawing", text: rows.join("\n") };
}

const CONDITIONS: readonly [Condition, number][] = [["clean", 0.34], ["shadow", 0.18], ["faint-pencil", 0.14], ["dim", 0.12], ["curl", 0.08], ["print-through", 0.06], ["soft", 0.08]];
function conditionAt(n: number, total: number): Condition {
  let v = (n + 0.5) / total;
  for (const [name, share] of CONDITIONS) { if (v < share) return name; v -= share; }
  return "clean";
}
function shuffled<T>(r: Rng, list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
}
const penFor = (r: Rng, condition: Condition, drawing: boolean): Pen => drawing ? PENS.black : condition === "faint-pencil" ? PENS.faint : pick(r, [PENS.pencil, PENS.pencil, PENS.pencil, PENS.blue, PENS.black]);

async function enlarged(png: Uint8Array): Promise<Colour> {
  const data = await sharp(png).flatten({ background: "#fff" }).toColourspace("srgb").removeAlpha().resize(WIDTH * SCALE, HEIGHT * SCALE, { kernel: "cubic" }).raw().toBuffer();
  return { width: WIDTH * SCALE, height: HEIGHT * SCALE, data: new Uint8Array(data) };
}

async function phonePhoto(sheet: Colour, r: Rng, condition: Condition, behind?: Uint8Array): Promise<Uint8Array> {
  if (condition === "print-through" && behind) {
    const back = await sharp(behind).flatten({ background: "#fff" }).toColourspace("srgb").removeAlpha().flop().resize(sheet.width, sheet.height).blur(2.2).raw().toBuffer();
    for (let i = 0; i < sheet.data.length; i++) sheet.data[i] = Math.max(0, sheet.data[i] - Math.round((255 - back[i]) * 0.13));
  }
  const width = 2100, height = 2800, tilt = between(r, -0.035, 0.035), fill = between(r, 0.84, 0.95), tall = height * fill, wide = tall * WIDTH / HEIGHT;
  const centre = { x: width / 2 + between(r, -25, 25), y: height / 2 + between(r, -25, 25) }, jitter = () => between(r, -26, 26);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = sx * wide / 2 + jitter(), y = sy * tall / 2 + jitter();
    return { x: centre.x + x * Math.cos(tilt) - y * Math.sin(tilt), y: centre.y + x * Math.sin(tilt) + y * Math.cos(tilt) };
  });
  const t = perspectiveTransform(corners, [{ x: 0, y: 0 }, { x: sheet.width, y: 0 }, { x: sheet.width, y: sheet.height }, { x: 0, y: sheet.height }])!;
  const desk = pick(r, [[112, 84, 60], [92, 96, 104], [150, 126, 96]] as const), warm = [between(r, 0.98, 1), between(r, 0.95, 0.99), between(r, 0.88, 0.97)];
  const level = condition === "dim" ? between(r, 0.5, 0.62) : between(r, 0.86, 0.98), slope = between(r, -0.16, 0.16), noise = condition === "dim" ? 9 : 3;
  const edge = { x: between(r, 0.25, 0.75) * width, angle: between(r, -0.7, 0.7), side: r() < 0.5 ? 1 : -1 }, curl = between(r, 8, 15) * SCALE, right = r() < 0.5;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = applyTransform(t, { x: x + 0.5, y: y + 0.5 }), at = (y * width + x) * 3;
    if (condition === "curl") {
      const from = (right ? sheet.width - p.x : p.x) / sheet.width, bend = curl * Math.exp(-from / 0.25);
      p.x += (right ? 1 : -1) * bend * Math.sin(Math.PI * p.y / sheet.height);
      p.y -= 0.4 * bend * Math.sin(2 * Math.PI * p.y / sheet.height);
    }
    let light = level * (1 + slope * (x / width - 0.5));
    if (condition === "shadow") {
      const d = ((x - edge.x) * Math.cos(edge.angle) + (y - height / 2) * Math.sin(edge.angle)) * edge.side;
      light *= 1 - 0.42 * Math.max(0, Math.min(1, 0.5 + d / 90));
    }
    const grain = noise * normal(r), on = p.x >= 0 && p.y >= 0 && p.x < sheet.width - 1 && p.y < sheet.height - 1;
    const x0 = Math.floor(p.x), y0 = Math.floor(p.y), fx = p.x - x0, fy = p.y - y0, i = (y0 * sheet.width + x0) * 3, j = i + sheet.width * 3;
    for (let c = 0; c < 3; c++) {
      const v = on ? (sheet.data[i + c] * (1 - fx) + sheet.data[i + 3 + c] * fx) * (1 - fy) + (sheet.data[j + c] * (1 - fx) + sheet.data[j + 3 + c] * fx) * fy : desk[c] + 7 * Math.sin(y / 9 + x / 160);
      data[at + c] = Math.max(0, Math.min(255, v * light * warm[c] + grain));
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).blur(condition === "soft" ? between(r, 2.2, 2.8) : between(r, 0.7, 1.1)).jpeg({ quality: Math.round(between(r, 80, 90)) }).toBuffer();
}

type Snapshot = typeof CONFORMANCE_SNAPSHOT;
async function publishedBook() {
  const base = scanConformanceRequest(), snapshot = base.snapshot as Snapshot, fixed = (n: number) => ({ min: n, max: n });
  const graphs: Record<string, [number, number, number, number]> = { "times-facts-4": [1, 1, 0, 0], "times-facts-5": [-1, 0, 1, 1], "times-facts-6": [2, -1, -1, 0], "times-facts-7": [-2, 1, 1, -1], "times-facts-3": [1, -2, 0, 1] };
  const request = { ...base, snapshot: { ...snapshot, sheets: snapshot.sheets.map(sheet => {
    const g = graphs[sheet.id];
    if (!g) return sheet;
    return { ...sheet, front: { instruction: "Draw the lines. Fill the boxes.", template: LINE_GRAPH_TEMPLATE, rows: [
      { id: "one-line", shape: "line.intercept", items: 1, limits: { slope: fixed(g[0]), ordinate: fixed(g[1]) } },
      { id: "two-lines", shape: "graph.line-grid", items: 1, limits: { x: fixed(g[2]), y: fixed(g[3]) } },
    ] }, ...(["times-facts-4", "times-facts-6"].includes(sheet.id) ? { back: upperAlgebraSide } : {}) };
  }) } };
  const tokens = Array.from({ length: request.sheets.length * 2 }, (_, i) => `bench${String(i).padStart(19, "0")}`);
  const planned = allocationOf(request, { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT });
  if (!planned.ok) throw Error(planned.problems.join("\n"));
  const full = await memory().store.allocate(planned.candidate);
  if (full.status === "refused") throw Error(full.reason);
  const programSha256 = sha256(new Uint8Array(await readFile(typst)));
  const renderer = await openRenderer({ program: typst, target: "bench", ...drawingFiles(process.cwd()) }, { ...PINS, targets: { bench: { archiveSha256: "", programSha256 } } });
  const result = await buildBook({ snapshot: request.snapshot, book: full.allocation.book }, renderer, wholeBook(full.allocation.pagesPerDay));
  if (result.status !== "built") throw Error(result.problems.join("\n"));
  return { built: result, payload: writeBook(result, full).payload };
}

await mkdir(out, { recursive: true });
const book = await publishedBook(), banks = await glyphBanks();
await writeFile(join(out, "payload.json"), JSON.stringify(book.payload));
const { payload } = book, image = (n: number) => book.built.pages[n - 1].image;
const front = new Map(payload.sheets.map(s => [s.sheetId, s.frontPageNumber]));

function timeLog(page: Page, own: Glyphs, r: Rng, number: number): BenchPage["time"] {
  const capture = payload.pages[number - 1].printContract.captures?.[0];
  if (!capture) return undefined;
  if (r() < 0.12) return { start: "", finish: "" };
  const hour = 1 + Math.floor(r() * 12), minute = Math.floor(r() * 40), length = 6 + Math.floor(r() * 14);
  const texts = [[hour, minute], [hour, minute + length]].map(([h, m]) => `${h}:${String(m).padStart(2, "0")}`);
  texts.forEach((text, i) => {
    const { box } = capture.fields[i], [h, m] = text.split(":"), half = box.width / 2 - 6;
    writeText(page, own, r, h, { x: box.x, y: box.y, width: half, height: box.height }, { size: 27, align: "end" });
    writeText(page, own, r, m, { x: box.x + box.width / 2 + 6, y: box.y, width: half, height: box.height }, { size: 27, align: "start" });
  });
  return { start: texts[0], finish: texts[1] };
}

async function v2Page(id: string, number: number, bank: Bank, condition: Condition, seed: number): Promise<BenchPage | null> {
  const r = rng(seed), questions = payload.questions.filter(q => q.pageNumber === number), drawing = questions.some(q => q.regions.some(x => x.kind === "drawing"));
  const page = new Page(await enlarged(image(number)), SCALE, penFor(r, condition, drawing), r), own = hand(bank, r, () => false), items: BenchItem[] = [];
  const model = book.built.pages[number - 1].model;
  if (r() < 0.6) for (const work of model.regions.filter(x => x.role === "work")) {
    const box = { x: work.rect.x * WIDTH / model.size.w, y: work.rect.y * HEIGHT / model.size.h, width: work.rect.w * WIDTH / model.size.w, height: work.rect.h * HEIGHT / model.size.h };
    if (box.height > 50 && box.width > 90) writeText(page, own, r, String(Math.floor(between(r, 10, 990))), box, { size: 26 });
  }
  const stacked = r() < 0.7;
  for (const q of questions) {
    const answer = payload.itemAnswers.find(a => a.pageNumber === number && a.questionNumber === q.number)!, kind = caseOf(r), part = Math.floor(r() * answer.parts.length);
    const regions = answer.parts.map((p, n) => {
      const box = q.regions.find(x => x.id === p.name)!.box!, here = kind === "blank" || kind === "messy" || n === part ? kind : "right";
      return writeAnswer(page, bank, own, r, p, box, box.width < 90 && here === "replaced" ? "right" : here, stacked);
    });
    const grid = q.regions.find(x => x.kind === "drawing");
    if (grid?.box && grid.graph) regions.push(drawLines(page, own, grid.box, grid.graph, r() < 0.3 ? "wrong" : r() < 0.12 ? "blank" : "right"));
    items.push({ number: q.number, kind: answer.answerKind, case: kind, regions });
  }
  const time = timeLog(page, own, r, number);
  const photo = await phonePhoto(page.raster, r, condition, image(number % 2 ? number + 1 : number - 1));
  await writeFile(join(out, `${id}-photo.jpg`), photo);
  const clock = Date.parse("2026-11-27T12:00:00Z"), ref = { parent: PARENT, photo: id }, store = memoryScanCropStore({ now: () => clock }), printed = payload.pages[number - 1], revision = payload.workbook.printedRevision;
  store.printed.set(printed.image.path, image(number));
  store.photos.set(id, { parent: PARENT, state: "saved", createdAt: clock, expiresAt: clock + 100_000, bytes: photo, storedBytes: photo.length, frame: { book: { printedRevision: revision }, printedRevision: revision,
    page: { printContract: printed.printContract, qrToken: printed.qrToken, imagePath: printed.image.path, others: [], questions } } });
  const status = await runScanCrops(store.store, ref, "bench"), calibration = store.calibrations.get(id)?.result, straight = store.objects.get(scanPartPath(PARENT, id, "bench", "straight"));
  if (status.status === "refused") return null;
  if (status.status !== "ready" || !calibration || !straight) throw Error(`${id} page ${number} ${condition}: ${JSON.stringify(status)}`);
  await writeFile(join(out, `${id}.jpg`), straight);
  return { id, source: "v2", page: number, condition, image: `${id}.jpg`, sha256: sha256(straight), calibration: { ...calibration, crops: undefined }, items, ...(time ? { time } : {}) };
}

type LegacyPackage = { id: string; text: string; ref: Record<string, unknown>; item: { regions: { id: string; kind: string; label: string | null; choices?: string[]; mark?: string; answer?: unknown }[] } };
const PACKAGES = fixtures.packages as unknown as Record<string, LegacyPackage>;
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const METHODS: readonly (readonly [string, "solves" | "does-not-solve"])[] = [
  ["3440 ÷ 8 = 430", "solves"], ["8 × 400 = 3200\n8 × 30 = 240\n400 + 30 = 430", "solves"], ["3200 ÷ 8 = 400\n240 ÷ 8 = 30\n400 + 30 = 430", "solves"],
  ["8 × 430 = 3440", "does-not-solve"], ["3440 + 8 = 3448", "does-not-solve"], ["3440 - 8 = 3432", "does-not-solve"],
];

async function legacyPage(id: string, bank: Bank, condition: Condition, seed: number): Promise<BenchPage> {
  const r = rng(seed), rows = shuffled(r, ["tick-and-number", "circle", "spot-the-error", "write-words", "two-ways"]);
  const print: string[] = [], questions: unknown[] = [], todo: ((page: Page, own: Glyphs) => BenchItem)[] = [];
  const label = (text: string | null, x: number, y: number) => { if (text) print.push(`<text x="${x}" y="${y}" font-size="20" fill="#444">${escapeXml(text)}</text>`); };
  let y = 150;
  rows.forEach((format, n) => {
    const pkg = structuredClone(PACKAGES[format]), number = n + 1, twoWays = format === "two-ways", lines = [""];
    pkg.ref = { ...pkg.ref, page: seed % 1000 + 1, question: number };
    pkg.id = `bench-${id}-${number}`;
    print.push(`<text x="110" y="${y}" font-size="27" font-weight="700">${number}</text>`);
    for (const w of pkg.text.split(" ")) {
      if (lines[lines.length - 1].length + w.length > 68) lines.push("");
      lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + w;
    }
    lines.forEach((l, i) => print.push(`<text x="160" y="${y + i * 32}" font-size="26">${escapeXml(l)}</text>`));
    const top = y + lines.length * 32 + 4, kind = caseOf(r), item = pkg.item.regions, pair = twoWays ? shuffled(r, METHODS) : [];
    const regions: { id: string; kind: string; box: Box | null }[] = [], written: ((page: Page, own: Glyphs) => WrittenRegion)[] = [];
    const wrongHere = kind === "wrong" ? pick(r, item.filter(z => z.kind !== "work" || twoWays)).id : null;
    let x = 160, low = top + 118;
    const boxOf = (at: Point, width: number, height: number, text: string | null): Box => {
      label(text, at.x, at.y + 22);
      const box = { x: at.x, y: at.y + (text ? 32 : 8), width, height };
      print.push(`<rect x="${box.x}" y="${box.y}" width="${width}" height="${height}" rx="6" fill="none" stroke="#000" stroke-width="2"/>`);
      low = Math.max(low, box.y + height);
      return box;
    };
    item.forEach((region, k) => {
      if (region.kind === "choice") {
        const choices = region.choices!, spots: Box[] = [], left = x, line = top + 66;
        label(region.label, x, top + 22);
        for (const c of choices) {
          const wide = c.length * 15 + 10;
          if (region.mark === "tick") {
            print.push(`<rect x="${x}" y="${line - 24}" width="28" height="28" fill="none" stroke="#000" stroke-width="2"/>`, `<text x="${x + 38}" y="${line}" font-size="26">${escapeXml(c)}</text>`);
            spots.push({ x, y: line - 24, width: 28, height: 28 });
            x += 64 + wide;
          } else {
            print.push(`<text x="${x + 14}" y="${line}" font-size="28">${escapeXml(c)}</text>`);
            spots.push({ x, y: line - 32, width: wide + 26, height: 46 });
            x += wide + 66;
          }
        }
        regions.push({ id: region.id, kind: "choice", box: { x: left - 8, y: line - 44, width: x - left, height: 68 } });
        x += 20;
        written.push((page) => {
          if (kind === "blank") return { regionId: region.id, text: "" };
          const answer = region.answer as string, choice = wrongHere === region.id ? pick(r, choices.filter(c => c !== answer)) : answer, spot = spots[choices.indexOf(choice)];
          const mark = (at: Box) => region.mark === "tick"
            ? page.stroke(r() < 0.75 ? [{ x: at.x + 4, y: at.y + 14 }, { x: at.x + 12, y: at.y + 25 }, { x: at.x + 34, y: at.y - 8 }] : [{ x: at.x + 5, y: at.y + 6 }, { x: at.x + 22, y: at.y + 23 }, { x: at.x + 14, y: at.y + 14 }, { x: at.x + 22, y: at.y + 5 }, { x: at.x + 5, y: at.y + 24 }], 3)
            : page.stroke(Array.from({ length: 22 }, (_, i) => ({ x: at.x + at.width / 2 + (at.width / 2 + 3) * Math.cos(i * Math.PI / 10), y: at.y + at.height / 2 + (at.height / 2 + 2) * Math.sin(i * Math.PI / 10) })), 2.8, 0.8);
          mark(spot);
          if (kind !== "scribbled" && kind !== "overwritten") return { regionId: region.id, text: choice };
          mark(spots.find(z => z !== spot)!);
          return { regionId: region.id, text: null };
        });
      } else if (region.kind === "work" && !twoWays) regions.push({ id: region.id, kind: "work", box: null });
      else if (region.kind === "work") {
        const box = boxOf({ x: 160 + (k % 2) * 420, y: top }, 400, 215, region.label);
        regions.push({ id: region.id, kind: "work", box });
        written.push((page, own) => {
          if (kind === "blank") return { regionId: region.id, text: "" };
          const good = pair.filter(m => m[1] === "solves" && m[0].startsWith("3") === (k % 2 === 0)), [text, verdict] = wrongHere === region.id ? pair.find(m => m[1] === "does-not-solve")! : good[0];
          text.split("\n").forEach((row, i) => writeText(page, own, r, row, { x: box.x + 8, y: box.y + 6 + i * 66, width: box.width - 16, height: 62 }, { size: 40, align: "start" }));
          return { regionId: region.id, text, verdict };
        });
      } else {
        const key = String((region.answer as { value: number | string }).value), text = (region.answer as { type: string }).type === "text";
        const box = boxOf({ x: twoWays ? 1000 : x, y: top }, 200, 78, region.label);
        x += 240;
        regions.push({ id: region.id, kind: "box", box });
        written.push((page, own) => {
          if (kind === "blank") return { regionId: region.id, text: "" };
          const words = wrongHere !== region.id ? key : text ? "odd" : key.slice(0, -1) + LOOK_ALIKE[key.slice(-1)];
          const at = writeText(page, own, r, words, { x: box.x + 5, y: box.y + 5, width: box.width - 10, height: box.height - 10 }, { size: 46 });
          if (kind !== "scribbled" && kind !== "overwritten") return { regionId: region.id, text: words };
          scribble(page, r, at);
          return { regionId: region.id, text: null };
        });
      }
    });
    questions.push({ number, package: pkg, regions, teaching: null });
    todo.push((page, own) => ({ number, kind: format, case: kind, regions: written.map(w => w(page, own)) }));
    y = low + 78;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Arial"><rect width="100%" height="100%" fill="#fff"/>${print.join("")}</svg>`;
  const page = new Page(await enlarged(await sharp(Buffer.from(svg)).png().toBuffer()), SCALE, penFor(r, condition, false), r), own = hand(bank, r, () => false);
  const items = todo.map(write => write(page, own));
  const light = condition === "dim" ? 0.6 : condition === "shadow" ? 0.75 : 0.95;
  const straight = new Uint8Array(await sharp(page.raster.data, { raw: { width: page.raster.width, height: page.raster.height, channels: 3 } }).resize(WIDTH, HEIGHT).blur(condition === "soft" ? 2 : 0.7).linear(light, 0).jpeg({ quality: 78 }).toBuffer());
  await writeFile(join(out, `${id}.jpg`), straight);
  return { id, source: "legacy", page: seed % 1000 + 1, condition, image: `${id}.jpg`, sha256: sha256(straight), questions, items };
}

async function makeSet(name: "screen" | "confirm" | "again", pages: readonly number[], legacy: number, seed: number): Promise<void> {
  if (only && only !== name) return;
  const r = rng(seed), bank = banks[name === "screen" ? "screen" : "confirm"], order = shuffled(r, pages), made: BenchPage[] = [];
  for (const [n, number] of order.entries()) {
    const id = `${name}-${String(n + 1).padStart(2, "0")}`, condition = conditionAt(n, order.length);
    let page: BenchPage | null = null, refused = 0;
    while (!(page = await v2Page(id, number, bank, condition, seed * 1000 + number + refused * 100_000))) if (++refused === 5) throw Error(`${id}: the photo check refused five photos`);
    made.push(page);
    process.stdout.write(`${id} page ${number} ${condition}${refused ? ` (${refused} refused by the photo check)` : ""}\n`);
  }
  const kinds: Condition[] = ["clean", "faint-pencil", "shadow", "clean", "dim", "clean", "soft", "clean"];
  for (let n = 0; n < legacy; n++) made.push(await legacyPage(`${name}-old-${n + 1}`, bank, kinds[n % kinds.length], seed * 7000 + n));
  const set: BenchSet = { name, workbook: "payload.json", pages: made };
  await writeFile(join(out, `${name}.json`), JSON.stringify(set, null, 1));
}
const both = (id: string) => [front.get(id)!, front.get(id)! + 1];
await makeSet("screen", [...["times-facts", "add-and-take-away", "remainders-and-counts", "column-multiplication"].flatMap(both), front.get("times-facts-2")! + 1, front.get("division-facts")! + 1, front.get("times-facts-3")!, front.get("place-values-2")!, front.get("story-problems")!], 3, 11);
const confirming = [...["add-and-take-away-3", "division-facts-3", "remainders-and-counts-3", "column-multiplication-3", "times-facts-4", "add-and-take-away-4", "division-facts-4", "division-brackets-4", "remainders-and-counts-4",
  "times-facts-5", "add-and-take-away-5", "column-multiplication-5", "equal-groups-5", "story-problems-5", "times-facts-6", "add-and-take-away-6", "division-facts-6", "division-brackets-6", "remainders-and-counts-6", "times-facts-7", "add-and-take-away-7", "division-facts-7", "column-multiplication-7"].flatMap(both),
front.get("place-values-2")! + 1, front.get("times-facts-3")! + 1];
await makeSet("confirm", confirming, 8, 29);
await makeSet("again", confirming, 8, 53);
