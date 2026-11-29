import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { methodFileName } from "@/lib/reference-method/identity";
import { add, makeItem, makePage } from "@/lib/reference-method/test-records";
import type { ReferenceRecord } from "@/lib/reference-record";
import { FILES, runPrepCommand, type PrepCommandDeps } from "./cli";
import { demoLevel, demoMethods, titleOf, validLadder } from "./test-level";
import type { Ladder, TopicMap } from "./types";

let root: string;
let out: string[];
let err: string[];
let added: string[];
let deps: PrepCommandDeps;
const dir = (name: string): string => join(root, name);

function writeRecords(records: ReferenceRecord[], statuses: Map<string, string>): void {
  mkdirSync(dir("final"), { recursive: true });
  for (const r of records) writeFileSync(join(dir("final"), `${r.source_ref.replaceAll(":", "-")}.json`), JSON.stringify(r));
  writeFileSync(join(dir("final"), "status.json"), JSON.stringify(Object.fromEntries(statuses)));
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "unica-level-prep-cli-")));
  mkdirSync(join(dir("repo"), ".git"), { recursive: true });
  const level = demoLevel({ withoutOpener: [20] });
  writeRecords(level.records, level.statusByRef);
  mkdirSync(dir("methods"), { mode: 0o700 });
  for (const m of demoMethods(level)) writeFileSync(join(dir("methods"), methodFileName(m)), JSON.stringify(m), { mode: 0o600 });
  out = [];
  err = [];
  added = [];
  deps = { repoRoot: dir("repo"), out: (l) => out.push(l), err: (l) => err.push(l), addedLines: () => added };
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (...args: string[]): Promise<number> => runPrepCommand(args, deps);
const level = (): string[] => ["--records", dir("final"), "--methods", dir("methods"), "--source", "demo", "--level", "z", "--unica-level", "9"];
const build = (...more: string[]) => run("build-reports", ...level(), "--out", dir("out"), ...more);
const validate = (...more: string[]) => run("validate", ...level(), "--out", dir("out"), ...more);
const readOut = <T>(name: string): T => JSON.parse(readFileSync(join(dir("out"), name), "utf8")) as T;
const writeOut = (name: string, value: unknown): void => writeFileSync(join(dir("out"), name), JSON.stringify(value), { mode: 0o600 });

// Builds the reports, then a valid ladder, then the reports again with the ladder page.
async function buildAll(): Promise<Ladder> {
  expect(await build("--review-topics", "1,2")).toBe(0);
  const ladder = validLadder(readOut<TopicMap>(FILES.topicMap));
  writeOut(FILES.ladders, ladder);
  expect(await build("--review-topics", "1,2")).toBe(0);
  return ladder;
}

describe("npm run reference:prep", () => {
  it("builds the private reports and validates them with the ladder", async () => {
    await buildAll();
    expect(readdirSync(dir("out")).sort()).toEqual(["ladders.json", "ladders.md", "missing-pages.json", "missing-pages.md", "shape-map.json", "shape-map.md", "topic-map.json", "topic-map.md"]);
    expect(statSync(dir("out")).mode & 0o777).toBe(0o700);
    for (const name of readdirSync(dir("out"))) expect(statSync(join(dir("out"), name)).mode & 0o777).toBe(0o600);
    expect(out.at(-1)).toMatch(/^20 topics; \d+ steps with no method, 1 missing openers, 161 fronts and 200 backs with no verified photo; \d+ of \d+ questions print with a B2 shape$/);
    out.length = 0;
    expect(await validate()).toBe(0);
    expect(out).toEqual([expect.stringMatching(/^valid: 20 topics, 400 ladder lines, \d+ missing steps, \d+ questions in \d+ forms\. 0 errors$/)]);
    expect(readOut<{ reviewTopics: number[] }>(FILES.missing).reviewTopics).toEqual([1, 2]);
    expect(err).toEqual([]);
  });

  it.each([
    ["an edited report", () => writeOut(FILES.missing, { ...readOut<object>(FILES.missing), bSides: [] }), /missing-pages\.json: 0 b sides are listed[\s\S]*missing-pages\.json is not what code builds/],
    ["an edited page", () => writeFileSync(join(dir("out"), "shape-map.md"), "# edited\n"), /shape-map\.md is not the page of its JSON file/],
    ["a broken ladder", () => writeOut(FILES.ladders, { ...readOut<Ladder>(FILES.ladders), lines: readOut<Ladder>(FILES.ladders).lines.slice(1) }), /ladders: 9-1 sheet 1a has no line/],
    ["a missing report", () => rmSync(join(dir("out"), FILES.shapes)), /shape-map\.json: missing file\. Run build-reports/],
  ])("validate stops on %s", async (_name, edit, problem) => {
    await buildAll();
    edit();
    expect(await validate()).toBe(1);
    expect(err.join("\n")).toMatch(problem);
  });

  it("validate stops when a page record changed after the method records were drafted", async () => {
    await buildAll();
    writeFileSync(join(dir("final"), "demo-Z-5a.json"), JSON.stringify(makePage("5a", { title: titleOf(1), items: [makeItem(1, add(41, 7))] })));
    expect(await validate()).toBe(1);
    expect(err.join("\n")).toMatch(/demo:Z:topic-1: page record demo:Z:5a changed/);
  });

  it("validate compares the ladder with a reviewed pilot", async () => {
    const ladder = await buildAll();
    const line = ladder.lines[0];
    const reviewed = { topics: [{ topic: 1, basis_lines: [{ sheet: 1, side: "a", page: 1, kind: "example", basis: line.kind, teaching_step: "Another step.", source_refs: line.cites, evidence_or_reason: line.reason }] }] };
    writeFileSync(dir("reviewed.json"), JSON.stringify(reviewed));
    expect(await validate("--reviewed", dir("reviewed.json"))).toBe(1);
    expect(err.join("\n")).toMatch(/reviewed: topic 1: the ladder has 20 lines[\s\S]*topic 1 sheet 1a: step is not the reviewed step/);
  });

  it("writes nothing when the ladder breaks a rule", async () => {
    writeFileSync(dir("ladders.json"), JSON.stringify({ kind: "level_ladder", source: "demo", level: "Z", unicaLevel: "9", lines: [] }));
    expect(await build("--ladders", dir("ladders.json"))).toBe(1);
    expect(err.join("\n")).toMatch(/ladders: 9-1 sheet 1a has no line[\s\S]*Nothing was written/);
    expect(existsSync(dir("out"))).toBe(false);
  });

  it.each([
    ["an --out folder in the checkout", () => ({ out: join(dir("repo"), "out") }), /Refusing --out .*outside every git checkout/],
    ["an --out folder inside --records", () => ({ out: join(dir("final"), "out") }), /Refusing --out .*must not be the --records folder/],
    ["a --ladders file in the checkout", () => ({ ladders: join(dir("repo"), "ladders.json") }), /Refusing --ladders/],
    ["--records in the checkout", () => ({ records: join(dir("repo"), "final") }), /Refusing --records/],
  ])("refuses %s before it reads or writes anything", async (_name, over, problem) => {
    const options = { records: dir("final"), methods: dir("methods"), source: "demo", level: "z", "unica-level": "9", out: dir("out"), ...over() };
    expect(await run("build-reports", ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]))).toBe(1);
    expect(err.join("\n")).toMatch(problem);
    expect(readdirSync(dir("repo"))).toEqual([".git"]);
    expect(existsSync(dir("out"))).toBe(false);
    expect(readdirSync(dir("final")).some((name) => name === "out")).toBe(false);
  });

  it("stops when a topic has no method record", async () => {
    rmSync(join(dir("methods"), "demo-Z-topic-7.json"));
    expect(await build()).toBe(1);
    expect(err.join("\n")).toMatch(/demo:Z:topic-7: there is no method record/);
    expect(existsSync(dir("out"))).toBe(false);
  });

  it.each([
    ["no options", () => ["build-reports"], /missing --records/],
    ["an unknown command", () => ["publish"], /there is no command "publish"/],
    ["an option of another command", () => ["validate", ...level(), "--out", dir("out"), "--review-topics", "1"], /validate has no option --review-topics/],
    ["topics outside the level", () => ["build-reports", ...level(), "--out", dir("out"), "--review-topics", "0,21"], /--review-topics must be topic numbers from 1 to 20/],
    ["a Unica level that is not a number", () => ["build-reports", ...level().slice(0, -1), "three", "--out", dir("out")], /unica-level must be a whole number/],
  ])("refuses %s", async (_name, args, problem) => {
    expect(await run(...args())).toBe(1);
    expect(err.join("\n")).toMatch(problem);
  });

  it("prints the help", async () => {
    expect(await run("--help")).toBe(0);
    expect(out[0]).toMatch(/^Usage: npm run reference:prep --/);
  });

  describe("check-private", () => {
    const check = () => run("check-private", "--out", dir("out"), "--source", "demo", "--methods", dir("methods"));

    it("passes a private folder when the checkout holds none of its text", async () => {
      await buildAll();
      added = ["+const total = rows.length;"];
      expect(await check()).toBe(0);
      expect(out.at(-1)).toMatch(/private markers, 1 added or untracked lines, 0 leaks$/);
    });

    it.each([
      ["a page ref", '+const ref = "demo:Z:41a";'],
      ["a title", `+title: "${titleOf(3)}"`],
      ["a teaching step", "+// Invented step 4b of 9-6."],
      ["a method sentence", "+// [1a] adds a small number to a number with tens."],
    ])("finds %s in the checkout", async (_name, line) => {
      await buildAll();
      added = [line];
      expect(await check()).toBe(1);
      expect(err.join("\n")).toMatch(/the checkout holds private text/);
    });

    it("finds a file that other users can read", async () => {
      await buildAll();
      chmodSync(join(dir("out"), FILES.topicMap), 0o644);
      expect(await check()).toBe(1);
      expect(err.join("\n")).toMatch(/topic-map\.json has mode 644; it must be 600/);
    });
  });
});
