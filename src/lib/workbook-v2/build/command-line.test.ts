import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { canonicalJson, sha256 } from "../hash";
import { planBook } from "./build-book";
import { answerLine, type Answer, type Step } from "../contract";
import rawSnapshot from "../fixtures/snapshot.json";
import { identityFreeFactsSnapshot } from "../testing/identity-free-facts";
import { SHAPES } from "../shapes";
import { fixture, skipTypstTests } from "../testing/typst";

/** The facts fixture with in-order tables past × 1 (rule: no identity exercises in a new book). */
const factsSnapshot = identityFreeFactsSnapshot();

let folder = "";
const run = (args: string[], env: Record<string, string> = {}): Promise<{ code: number; output: string }> => new Promise((resolve) => {
  execFile(process.execPath, args, { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
    resolve({ code: typeof error?.code === "number" ? error.code : error ? 1 : 0, output: stdout + stderr }));
});

/** A snapshot of one question on each side, for the tests that look at the files and not at the pages. */
let short = "";
function writeShort(): void {
  const snapshot = structuredClone(rawSnapshot);
  for (const side of [snapshot.sheets[0].front, snapshot.sheets[0].back]) side.rows = [{ ...side.rows[0], items: 1 }];
  short = join(folder, "short.json");
  writeFileSync(short, JSON.stringify(snapshot));
}

/** The command as npm runs it, which makes its bundle each time. */
const WHOLE = "scripts/workbook-v2.mjs";
/** The same command with a bundle that is made one time for this file: what npm runs, without its first step. */
let bundled = "";
/** The bank check and the freeze in the same way. */
let bundledCheck = "";
let bundledFreeze = "";
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "workbook-v2-cli-"));
  writeShort();
  const make = join(folder, "make.mjs");
  const runner = JSON.stringify(pathToFileURL(resolve("scripts/run-script.mjs")).href);
  const bundle = (script: string) => join(folder, `${script}-bundle.mjs`);
  const scripts = ["workbook-v2", "workbook-v2-check", "workbook-v2-freeze"];
  writeFileSync(make, `import { bundleScript } from ${runner}; ${scripts.map((s) => `await bundleScript("scripts/${s}.ts", ${JSON.stringify(bundle(s))});`).join(" ")}`);
  [bundled, bundledCheck, bundledFreeze] = scripts.map((s) => {
    const file = join(folder, `${s}.mjs`);
    writeFileSync(file, `import { runBundle } from ${runner}; await runBundle(${JSON.stringify(bundle(s))});`);
    return file;
  });
  expect(await run([make])).toEqual({ code: 0, output: "" });
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Runs the command in a process of its own. `hook` is code that runs there first. */
function command(args: string[], env: Record<string, string> = {}, hook = "", script = bundled) {
  const first = hook ? ["--import", `data:text/javascript,${encodeURIComponent(hook)}`] : [];
  return run([...first, script, ...args], env);
}
const build = (out: string, env?: Record<string, string>, { snapshot = fixture("snapshot.json"), book = fixture("book.json"), hook = "", script = bundled } = {}) =>
  command(["--snapshot", snapshot, "--book", book, "--out", join(folder, out)], env, hook, script);
/** Changes one function of node:fs/promises in the process of the command. */
const hookOn = (name: string, body: string) =>
  `import fs from "node:fs/promises"; import { existsSync, writeFileSync } from "node:fs"; import { syncBuiltinESMExports } from "node:module"; const real = fs.${name}; fs.${name} = async (...args) => { ${body}; return real(...args); }; syncBuiltinESMExports();`;
const files = (out: string) => readdirSync(join(folder, out)).sort();
const bytes = (out: string, file: string) => readFileSync(join(folder, out, file));
const json = (out: string, file: string): unknown => JSON.parse(bytes(out, file).toString());

describe.concurrent("the command, before it builds", () => {
  it.each<[string, string[], RegExp]>([
    ["no argument", [], /Usage: npm run workbook:v2 -- --snapshot FILE --book FILE --out FOLDER/],
    ["an unknown argument", ["--snapshots", "a", "--book", "b", "--out", "c"], /Usage/],
    ["an argument twice", ["--out", "a", "--out", "b", "--book", "c"], /Usage/],
    ["a file that is not there", ["--snapshot", "gone.json", "--book", fixture("book.json"), "--out", "x"], /gone\.json/],
  ])("stops on %s", async (_name, args, message) => {
    const { code, output } = await command(args);
    expect(code).toBe(1);
    expect(output).toMatch(message);
  });
});

describe.concurrent("the bank check command, before it checks", () => {
  it.each<[string, string[], RegExp]>([
    ["no argument", [], /^Usage: npm run workbook:v2:check -- --snapshot FILE \[--require-full-page\]\n$/],
    ["a file that is not JSON", ["--snapshot", "README.md"], /^README\.md is not JSON\.\n$/],
  ])("stops on %s", async (_name, args, message) => {
    const { code, output } = await command(args, {}, "", bundledCheck);
    expect(code).toBe(1);
    expect(output).toMatch(message);
  });
});

/**
 * A draft of one sheet of long counts with one question a side, in a template of two places, so that little is drawn: the
 * invented level, a topic and a made-up source in a note of the sheet and of a row.
 */
function writeSmallDraft(name: string, change: (draft: Record<string, unknown>) => unknown = () => {}): string {
  const counts = factsSnapshot.sheets[4];
  const sideOf = (side: typeof counts.front, id: string) => ({ ...side, rows: [{ ...side.rows[0], id, items: 1, limits: { ...side.rows[0].limits, blanks: { min: 1, max: 1 }, places: { min: 3, max: 3 } } }] });
  const sheet = { ...counts, basis: "made-up-source-cli: page 9", front: sideOf(counts.front, "one"), back: { ...sideOf(counts.back, "two"), basis: { page: 9, source: "made-up-source-cli" } } };
  const draft: Record<string, unknown> = { ...factsSnapshot, basis: "made-up-source-cli", topics: [{ ...factsSnapshot.topics[0], sheets: [counts.id] }], sheets: [sheet] };
  change(draft);
  const file = join(folder, name);
  writeFileSync(file, JSON.stringify(draft));
  return file;
}
const freeze = (args: string[]) => command(args, {}, "", bundledFreeze);

describe.concurrent("the freeze command, before it checks", () => {
  // Its arguments are read as those of the other commands; one case says that they are read.
  it("stops with no output file", async () => expect(await freeze(["--draft", "a.json"])).toEqual({ code: 1, output: "Usage: npm run workbook:v2:freeze -- --draft FILE --out FILE\n" }));

  it("does not replace a file that is there, and does not start", async () => {
    const out = join(folder, "taken.json");
    writeFileSync(out, "an older snapshot");
    const { code, output } = await freeze(["--draft", "README.md", "--out", out]);
    expect({ code, output }).toEqual({ code: 1, output: `The file ${out} is there already.\n` });
    expect(readFileSync(out, "utf8")).toBe("an older snapshot");
  });
});

describe.skipIf(skipTypstTests()).concurrent("the freeze command, with the real Typst", () => {
  it("writes nothing for a draft with a problem, and lists the problems", async () => {
    const bad = writeSmallDraft("bad-draft.json", (d) => { Reflect.set(d, "sheets", [{ ...(d.sheets as object[])[0], firstPage: 2 }]); });
    const out = join(folder, "never.json");
    const { code, output } = await freeze(["--draft", bad, "--out", out]);
    expect(code).toBe(1);
    expect(output).toBe('Sheet "long-counts": firstPage must be odd, because the front of a sheet is a right-hand page.\n1 problem. Nothing was written.\n');
    expect(existsSync(out)).toBe(false);
    expect(readdirSync(folder).filter((f) => f.startsWith(".workbook-v2-freeze-"))).toEqual([]);
  });

  it("writes the snapshot with no note, says what it froze, and leaves nothing beside it", async () => {
    const draft = writeSmallDraft("small-draft.json");
    const out = join(folder, "frozen", "small.json");
    mkdirSync(join(folder, "frozen"));
    const { code, output } = await freeze(["--draft", draft, "--out", out]);
    expect(code).toBe(0);
    expect(output).toMatch(/^Frozen 1 sheets and 2 rows in \d+\.\d s: .*small\.json, SHA-256 [0-9a-f]{64}\.\nSheet "long-counts": \d+ attempts before a row repeats a question\.\n$/);
    const text = readFileSync(out, "utf8");
    expect(text).not.toContain("basis");
    expect(text).not.toContain("made-up-source-cli");
    expect(JSON.parse(text)).toMatchObject({ id: factsSnapshot.id, sheets: [{ id: "long-counts", front: { rows: [{ id: "one" }] } }] });
    expect(readdirSync(join(folder, "frozen"))).toEqual(["small.json"]);
  });

  it("verifies the staged file before linking it, and leaves no output file on a hash mismatch", async () => {
    const draft = writeSmallDraft("corrupt-draft.json");
    const dir = join(folder, "corrupt");
    mkdirSync(dir);
    const out = join(dir, "snapshot.json");
    const tamper = hookOn("writeFile", 'if (String(args[0]).endsWith("/snapshot.json")) args[1] = "{}";');
    const { code, output } = await command(["--draft", draft, "--out", out], {}, tamper, bundledFreeze);
    expect(code).toBe(1);
    expect(output).toMatch(/does not hold the snapshot that was checked/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("two processes that freeze into one output file at the same time: one wins, the other stops, and the file stays whole", async () => {
    const draftA = writeSmallDraft("race-a.json", (d) => { d.id = "race-snapshot-a"; });
    const draftB = writeSmallDraft("race-b.json", (d) => { d.id = "race-snapshot-b"; });
    const dir = join(folder, "freeze-race");
    mkdirSync(dir);
    const out = join(dir, "snapshot.json");
    const meet = (me: string, peer: string) =>
      hookOn("link", `if (String(args[1]).endsWith("/snapshot.json")) { writeFileSync(${JSON.stringify(join(folder, `freeze-${me}`))}, ""); for (let i = 0; i < 1000 && !existsSync(${JSON.stringify(join(folder, `freeze-${peer}`))}); i++) await new Promise((r) => setTimeout(r, 10)); }`);
    const both = await Promise.all([
      command(["--draft", draftA, "--out", out], {}, meet("a", "b"), bundledFreeze),
      command(["--draft", draftB, "--out", out], {}, meet("b", "a"), bundledFreeze),
    ]);
    expect(both.map((b) => b.code).sort()).toEqual([0, 1]);
    const [winner, loser] = both[0].code === 0 ? [0, 1] : [1, 0];
    expect(both[loser].output).toMatch(/is there already/);
    expect(existsSync(join(folder, "freeze-a")) && existsSync(join(folder, "freeze-b"))).toBe(true);
    expect(readdirSync(dir)).toEqual(["snapshot.json"]);
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({ id: ["race-snapshot-a", "race-snapshot-b"][winner] });
  });
});

describe.skipIf(skipTypstTests()).concurrent("the bank check command, with the real Typst", () => {
  // A template with two places on each side, and one form: each place and each form costs drawings.
  const counts = factsSnapshot.sheets[4];
  const sideOf = (side: typeof counts.front, id: string, items: number) => ({
    ...side, rows: [{ ...side.rows[0], id, items, limits: { ...side.rows[0].limits, blanks: { min: 1, max: 1 }, places: { min: 3, max: 3 } } }],
  });
  const snapshotOf = (items: number) => ({
    ...factsSnapshot, topics: [{ ...factsSnapshot.topics[0], sheets: [counts.id] }],
    sheets: [{ ...counts, front: sideOf(counts.front, "one", items), back: sideOf(counts.back, "two", items) }],
  });

  it("says what it checked, and stops with the list of problems", async () => {
    const snapshot = snapshotOf(1);
    const [few, wrong] = [join(folder, "few.json"), join(folder, "wrong-template.json")];
    writeFileSync(few, JSON.stringify(snapshot));
    writeFileSync(wrong, JSON.stringify(snapshot).replaceAll('"sequences-2x1"', '"columns-9x9"'));
    const [good, bad] = await Promise.all([command(["--snapshot", few], {}, "", bundledCheck), command(["--snapshot", wrong], {}, "", bundledCheck)]);
    expect(good).toMatchObject({ code: 0, output: expect.stringMatching(/^No problem in 1 sheets and 2 rows: 200 seeds, 400 questions, \d+ texts, 4 full pages and \d questions drawn alone, in \d+\.\d s\.\n$/) });
    expect(bad.code).toBe(1);
    expect(bad.output).toBe(["front", "back"].map((side) => `Sheet "long-counts", ${side} side: there is no template "columns-9x9".\n`).join("") + "2 problems.\n");
  });

  it("reports legacy layout findings and fails the command when full-page coverage is required", async () => {
    const file = join(folder, "sequence-coverage.json");
    // Two short counts in a template of four places do not reach both outer quarters of the page.
    const snapshot = snapshotOf(2);
    for (const side of [snapshot.sheets[0].front, snapshot.sheets[0].back]) {
      side.template = "sequences-2x2";
      side.rows = side.rows.map((row) => ({ ...row, limits: { ...row.limits, terms: { min: 5, max: 5 } } }));
    }
    writeFileSync(file, JSON.stringify(snapshot));

    const audit = await command(["--snapshot", file], {}, "", bundledCheck);
    expect(audit).toMatchObject({ code: 0, output: expect.stringContaining("Model-based page coverage findings") });
    expect(audit.output).toMatch(/template "sequences-2x2".*unused side margin/);

    const strict = await command(["--snapshot", file, "--require-full-page"], {}, "", bundledCheck);
    expect(strict).toMatchObject({ code: 1, output: expect.stringMatching(/template "sequences-2x2".*unused side margin/) });
  });
});

describe.skipIf(skipTypstTests()).concurrent("the command, with the real Typst", () => {
  /** The example book, made by the whole command in an empty folder and, with other settings, in a folder that is not there yet. */
  let example: Promise<{ code: number; output: string }[]> | undefined;
  const makeExample = () => example ??= (() => {
    const other = join(folder, "other-temporary-folder");
    mkdirSync(other);
    mkdirSync(join(folder, "empty", "book"), { recursive: true });
    const settings = { TMPDIR: other, TZ: "Asia/Tokyo", LANG: "de_DE.UTF-8", TYPST_FONT_PATHS: "/System/Library/Fonts", TYPST_ROOT: "/nowhere", SOURCE_DATE_EPOCH: "1234567890" };
    return Promise.all([build("empty/book", {}, { script: WHOLE }), build("new/deep/book", settings)]);
  })();
  const ALL_FILES = ["answers.json", "book.pdf", "page-1.png", "page-2.png", "pages.json", "positions.json", "record.json"];
  const [ONE, TWO] = ["empty/book", "new/deep/book"];

  it("writes a native book and its proof mappings only when a face plan is used", async () => {
    const source = structuredClone(rawSnapshot);
    const { id } = source.sheets[0];
    const bank = validateSnapshot(source);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const file = join(folder, "duplex-plan.json");
    const book = JSON.parse(readFileSync(fixture("book.json"), "utf8"));
    const approved = planBook({ snapshot: source, book });
    if (!approved.ok) throw new Error(approved.problems.join("\n"));
    const face = (side: "front" | "back") => ({
      sheetId: id, side, questions: approved.items.filter(item => item.side === side)
        .map(({ rowId, question, answer }) => ({ rowId, question, answers: answer.parts })),
    });
    writeFileSync(file, JSON.stringify({
      sourceHash: bank.hash, requestHash: sha256(canonicalJson(book)), snapshotId: "cli-composed", topics: [{
      id: source.topics[0].id, pairs: [{ id, front: face("front"), back: face("back") }],
    }] }));
    const args = ["--snapshot", fixture("snapshot.json"), "--book", fixture("book.json"), "--out", join(folder, "duplex-native")];
    expect(await command([...args, "--face-plan", file])).toMatchObject({ code: 0 });
    expect(files("duplex-native")).toEqual(expect.arrayContaining(["book.pdf", "book-input.json", "face-sources.json", "snapshot.json"]));
    expect(json("duplex-native", "face-sources.json")).toMatchObject({ sourceHash: bank.hash, requestHash: sha256(canonicalJson(book)), pairs: [{ id, topicId: source.topics[0].id, composedSheetId: expect.stringMatching(/^composed-/) }] });
  });

  it("writes the book, and a second fresh process on a computer with other settings writes the same bytes", async () => {
    const hash = expect.stringMatching(/^[0-9a-f]{64}$/) as unknown;
    const [one, two] = await makeExample();
    expect(one).toMatchObject({ code: 0, output: expect.stringMatching(/2 pages, 16 questions/) });
    expect(two.code).toBe(0);
    expect(files(ONE)).toEqual(ALL_FILES);
    expect(files(TWO)).toEqual(ALL_FILES);
    for (const file of ALL_FILES) expect(Buffer.compare(bytes(ONE, file), bytes(TWO, file)), file).toBe(0);
    expect(bytes(ONE, "book.pdf").subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes(ONE, "page-2.png").subarray(1, 4).toString()).toBe("PNG");
    expect(bytes(ONE, "page-2.png").readUInt32BE(16)).toBe(1275);
    const answers = json(ONE, "answers.json") as { shape: string; shapeVersion?: unknown; answer: Answer; steps: Step[] }[];
    expect(answers).toHaveLength(16);
    expect(answers.every((item) => typeof item.shapeVersion === "number" && item.shapeVersion === SHAPES.get(item.shape)?.version)).toBe(true);
    for (const { answer, steps } of answers) expect(steps.at(-1)).toEqual({ text: answerLine(answer), marks: [] });
    expect(json(ONE, "positions.json")).toEqual(expect.arrayContaining([{ id: "column-multiplication-1/1/front/answer-1", sheet: 1, rect: { x: 148, y: 173, w: 80.2075, h: 40 } }]));
    expect(json(ONE, "record.json")).toMatchObject({ bookId: "example-book", typst: "0.15.1", program: hash, template: hash, fonts: { "Geist-Regular.ttf": hash, "Geist-SemiBold.ttf": hash } });
  });

  it("says which rows of a good book repeat a question", async () => {
    const file = join(folder, "repeats.json");
    const snapshot = structuredClone(rawSnapshot);
    const row = (id: string) => ({ id, shape: "fact.mul", items: 1, limits: { tables: [3], second: { min: 2, max: 2 }, result: { min: 0, max: 100 }, order: "up" } });
    const [sheet] = snapshot.sheets;
    writeFileSync(file, JSON.stringify({ ...snapshot, sheets: [{ ...sheet, front: { ...sheet.front, template: "facts-2x10", rows: [row("one")] }, back: { ...sheet.back, template: "facts-2x10", rows: [row("two")] } }] }));
    const { code, output } = await build("repeats", {}, { snapshot: file });
    expect(code).toBe(0);
    expect(output).toContain('Notice: Sheet "column-multiplication-1", back side, row "two": 1 question is on the front side too.');
    expect((await makeExample())[0].output).not.toContain("Notice");
  });

  it("writes into an empty folder and into a folder that is not there yet, and leaves nothing beside it", async () => {
    await makeExample();
    expect([readdirSync(join(folder, "empty")), readdirSync(join(folder, "new/deep"))]).toEqual([["book"], ["book"]]);
    expect(statSync(join(folder, TWO)).mode & 0o777).toBe(statSync(join(folder, "new")).mode & 0o777);
  });

  it("writes nothing for a book that fails, and lists the problems", async () => {
    const bad = join(folder, "bad.json");
    writeFileSync(bad, readFileSync(fixture("snapshot.json"), "utf8").replace('"mul.column"', '"mul.colum"'));
    const { code, output } = await build("bad", {}, { snapshot: bad });
    expect(code).toBe(1);
    expect(output).toContain('Sheet "column-multiplication-1", front side, row "no-carry": there is no shape "mul.colum".');
    expect(() => files("bad")).toThrow();
  });

  it("does not write into a folder that holds something", async () => {
    mkdirSync(join(folder, "full"));
    writeFileSync(join(folder, "full", "page-3.png"), "an older book");
    const { code, output } = await build("full");
    expect(code).toBe(1);
    expect(output).toMatch(/is not empty/);
    expect(files("full")).toEqual(["page-3.png"]);
  });

  it.each<[string, (out: string) => void, RegExp]>([
    ["a file", (out) => writeFileSync(out, "a file"), /is not a folder/],
    ["a link to nothing", (out) => symlinkSync(join(folder, "nothing"), out), /is not a folder/],
  ])("does not write where there is %s", async (name, make, message) => {
    const place = join(folder, name.replaceAll(" ", "-"));
    mkdirSync(place);
    make(join(place, "book"));
    const { code, output } = await build(join(name.replaceAll(" ", "-"), "book"), {}, { snapshot: short });
    expect(code).toBe(1);
    expect(output).toMatch(message);
    expect(readdirSync(place)).toEqual(["book"]);
  });

  /** Independent single-process reference books for the race test (one for each book id). */
  let otherBookFile = "";
  let shortRefs: Promise<{ code: number; output: string }[]> | undefined;
  const makeShortRefs = () => shortRefs ??= (() => {
    otherBookFile = join(folder, "other-book.json");
    writeFileSync(otherBookFile, readFileSync(fixture("book.json"), "utf8").replace("example-book", "other-book").replace("example-child", "other-child"));
    return Promise.all([
      build("ref-a/book", {}, { snapshot: short }),
      build("ref-b/book", {}, { snapshot: short, book: otherBookFile }),
    ]);
  })();

  it.each(["new", "empty"])("two processes that publish into one %s folder at the same time: one book stays whole, and the other process stops", async (kind) => {
    const refs = await makeShortRefs();
    expect(refs.map((r) => r.code)).toEqual([0, 0]);
    const place = join(folder, `shared-${kind}`);
    mkdirSync(place);
    if (kind === "empty") mkdirSync(join(place, "book"));
    // Each process says that it is ready to publish and waits for the other one.
    const meet = (me: string, peer: string) => hookOn("rename", `if (String(args[1]).endsWith("/book")) { writeFileSync(${JSON.stringify(join(folder, `${kind}-${me}`))}, ""); for (let i = 0; i < 1000 && !existsSync(${JSON.stringify(join(folder, `${kind}-${peer}`))}); i++) await new Promise((r) => setTimeout(r, 10)); }`);
    const both = await Promise.all([
      build(`shared-${kind}/book`, {}, { snapshot: short, hook: meet("a", "b") }),
      build(`shared-${kind}/book`, {}, { snapshot: short, hook: meet("b", "a"), book: otherBookFile }),
    ]);
    expect(both.map((b) => b.code).sort()).toEqual([0, 1]);
    const [winner, loser] = both[0].code === 0 ? [0, 1] : [1, 0];
    expect(both[loser].output).toMatch(/is not empty/);
    expect(existsSync(join(folder, `${kind}-a`)) && existsSync(join(folder, `${kind}-b`))).toBe(true);
    expect(readdirSync(place)).toEqual(["book"]);
    expect(files(`shared-${kind}/book`)).toEqual(ALL_FILES);
    expect(json(`shared-${kind}/book`, "record.json")).toMatchObject({ bookId: ["example-book", "other-book"][winner] });
    const reference = winner === 0 ? "ref-a/book" : "ref-b/book";
    for (const file of ALL_FILES) expect(Buffer.compare(bytes(reference, file), bytes(`shared-${kind}/book`, file)), file).toBe(0);
  });

  it.each<[string, string, string]>([
    ["a page that cannot be written", "writeFile", 'if (String(args[0]).endsWith("/page-2.png")) throw Object.assign(new Error("the disk is full"), { code: "ENOSPC" })'],
    ["a last file that cannot be written", "writeFile", 'if (String(args[0]).endsWith("/record.json")) throw Object.assign(new Error("the disk is full"), { code: "ENOSPC" })'],
    ["a book that cannot be published", "rename", 'if (String(args[1]).endsWith("/book")) throw new Error("the disk is full")'],
  ])("%s leaves no part of a book and no other folder", async (_name, name, body) => {
    const place = mkdtempSync(join(folder, "error-"));
    const { code, output } = await build(join(basename(place), "book"), {}, { snapshot: short, hook: hookOn(name, body) });
    expect(code).toBe(1);
    expect(output).toContain("the disk is full");
    expect(readdirSync(place)).toEqual([]);
  });
});
