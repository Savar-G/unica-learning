import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { methodFileName } from "@/lib/reference-method/identity";
import { add, makeItem, makePage } from "@/lib/reference-method/test-records";
import type { ReferenceRecord } from "@/lib/reference-record";
import { FILES, runPrepCommand, type PrepCommandDeps } from "./cli";
import type { ScannedLine } from "./leak";
import { demoLevel, demoMethods, titleOf, validLadder } from "./test-level";
import type { Ladder, MissingReport, TopicMap } from "./types";

let root: string;
let out: string[];
let err: string[];
// Added lines of the checkout; a plain string is a line of src/example.ts.
let added: Array<string | ScannedLine>;
let deps: PrepCommandDeps;
const dir = (name: string): string => join(root, name);

function writeRecords(records: ReferenceRecord[], statuses: Map<string, string>): void {
  mkdirSync(dir("final"), { recursive: true, mode: 0o700 });
  for (const r of records) writeFileSync(join(dir("final"), `${r.source_ref.replaceAll(":", "-")}.json`), JSON.stringify(r), { mode: 0o600 });
  writeFileSync(join(dir("final"), "status.json"), JSON.stringify(Object.fromEntries(statuses)), { mode: 0o600 });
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
  deps = { repoRoot: dir("repo"), out: (l) => out.push(l), err: (l) => err.push(l), addedLines: () => added.map((l) => (typeof l === "string" ? { path: "src/example.ts", text: l } : l)) };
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
  it("builds the private reports and validates them with the ladder and expected review-topics", async () => {
    await buildAll();
    expect(readdirSync(dir("out")).sort()).toEqual(["ladders.json", "ladders.md", "missing-pages.json", "missing-pages.md", "shape-map.json", "shape-map.md", "topic-map.json", "topic-map.md"]);
    expect(statSync(dir("out")).mode & 0o777).toBe(0o700);
    for (const name of readdirSync(dir("out"))) expect(statSync(join(dir("out"), name)).mode & 0o777).toBe(0o600);
    expect(out.at(-1)).toMatch(/^20 topics; \d+ steps with no method, 1 missing openers, 161 fronts and 200 backs with no verified photo; \d+ of \d+ items print with a B2 shape$/);
    out.length = 0;
    expect(await validate("--review-topics", "1,2")).toBe(0);
    expect(out).toEqual([expect.stringMatching(/^valid: 20 topics, 400 ladder lines, \d+ missing steps, \d+ items in \d+ forms\. 0 errors$/)]);
    expect(readOut<{ reviewTopics: number[] }>(FILES.missing).reviewTopics).toEqual([1, 2]);
    expect(err).toEqual([]);
  });

  it.each([
    ["an edited report", () => writeOut(FILES.missing, { ...readOut<object>(FILES.missing), bSides: [] }), /missing-pages\.json: 0 b sides are listed[\s\S]*missing-pages\.json is not what code builds/],
    ["a JSON null topic-map", () => writeOut(FILES.topicMap, null), /topic-map\.json must be a JSON object/],
    ["a JSON null shape-map", () => writeOut(FILES.shapes, null), /shape-map\.json must be a JSON object/],
    ["a JSON null missing-pages", () => writeOut(FILES.missing, null), /missing-pages\.json must be a JSON object/],
    ["an edited page", () => writeFileSync(join(dir("out"), "shape-map.md"), "# edited\n"), /shape-map\.md is not the page of its JSON file/],
    ["a broken ladder", () => writeOut(FILES.ladders, { ...readOut<Ladder>(FILES.ladders), lines: readOut<Ladder>(FILES.ladders).lines.slice(1) }), /ladders: 9-1 sheet 1a has no line/],
    ["a missing report", () => rmSync(join(dir("out"), FILES.shapes)), /shape-map\.json: missing file\. Run build-reports/],
  ])("validate stops on %s", async (_name, edit, problem) => {
    await buildAll();
    edit();
    expect(await validate("--review-topics", "1,2")).toBe(1);
    expect(err.join("\n")).toMatch(problem);
  });

  it("validate stops when review-topics policy differs from what the reports were built with", async () => {
    await buildAll();
    expect(await validate("--review-topics", "20")).toBe(1);
    expect(err.join("\n")).toMatch(/reviewTopics is \[1, 2\], expected \[20\]/);
  });

  it("fills only the approved example's topic and step and detects a stale report when the approval is removed", async () => {
    await buildAll();
    const registry = { kind: "level_worked_examples", unicaLevel: "9", examples: [] };
    writeOut(FILES.examples, registry);
    expect(await build("--review-topics", "1,2")).toBe(0);
    const before = readOut<MissingReport>(FILES.missing);
    const gap = before.steps.find((step) => step.topic === 20 && step.kind === "no_method");
    if (!gap) throw new Error("Expected a gap in the invented topic without an opener");
    const approval = { id: "9-20.1", topic: 20, step: gap.step, approvedOn: "2026-01-01" };
    writeOut(FILES.examples, { ...registry, examples: [approval] });
    expect(await build("--review-topics", "1,2")).toBe(0);
    const after = readOut<MissingReport>(FILES.missing);
    expect(after.steps).toEqual(before.steps.filter((step) => step !== gap));
    expect(after.filled).toEqual([expect.objectContaining({ topic: 20, step: gap.step, example: approval.id })]);
    expect(after.openers).toEqual(before.openers);
    expect(await validate("--review-topics", "1,2")).toBe(0);

    writeOut(FILES.examples, { ...registry, examples: [{ ...approval, approvedOn: undefined }] });
    expect(await build("--review-topics", "1,2")).toBe(1);
    expect(err).toContainEqual(expect.stringContaining("expected an approval date"));
    expect(readOut<MissingReport>(FILES.missing)).toEqual(after);

    rmSync(join(dir("out"), FILES.examples));
    expect(await validate("--review-topics", "1,2")).toBe(1);
    expect(err).toContainEqual(expect.stringContaining("missing-pages.json is not what code builds"));
  });

  it("moves only the confirmed review step out of the outstanding list", async () => {
    await buildAll();
    const registry = { kind: "level_worked_examples", unicaLevel: "9", examples: [] };
    writeOut(FILES.examples, registry);
    expect(await build("--review-topics", "1,2")).toBe(0);
    const before = readOut<MissingReport>(FILES.missing);
    const gap = before.steps.find((step) => step.topic === 1 && step.kind === "no_method");
    if (!gap) throw new Error("Expected an earlier-practice gap");
    const key = { topic: gap.topic, step: gap.step };
    const skip = { confirmedOn: "2026-01-01", steps: [key] };
    writeOut(FILES.examples, { ...registry, priorReviewSkip: skip });
    expect(await build("--review-topics", "1,2")).toBe(0);
    const after = readOut<MissingReport>(FILES.missing);
    expect(after.steps).toEqual(before.steps.filter((step) => step !== gap));
    expect(after.skipped).toEqual([{ ...gap, confirmedOn: "2026-01-01" }]);
    expect(after.counts).toMatchObject({ noMethod: before.counts.noMethod - 1, skipped: 1 });
    expect(await validate("--review-topics", "1,2")).toBe(0);
    expect(await build("--review-topics", "2")).toBe(1);
    expect(err).toContainEqual(expect.stringContaining("expected a worked-example gap in a prior-level review topic"));
    expect(readOut<MissingReport>(FILES.missing)).toEqual(after);

    const [method] = demoMethods(demoLevel(), [1]);
    const taught = method.evidence.steps.find((step) => !method.evidence.gaps.some((candidate) => candidate.step === step.id));
    if (!taught) throw new Error("Expected a step taught by a photographed example");
    const invalid: Array<[unknown, string]> = [
      [{ ...registry, priorReviewSkip: { ...skip, confirmedOn: "2026-02-30" } }, "expected a confirmation date"],
      [{ ...registry, priorReviewSkip: { ...skip, steps: [] } }, "non-empty list"],
      [{ ...registry, priorReviewSkip: { ...skip, steps: [null] } }, "expected a topic and step"],
      [{ ...registry, priorReviewSkip: { ...skip, steps: [key, key] } }, "duplicate topic and step"],
      [{ ...registry, priorReviewSkip: { ...skip, steps: [{ ...key, step: "unknown" }] } }, "expected a worked-example gap"],
      [{ ...registry, priorReviewSkip: { ...skip, steps: [{ ...key, step: taught.id }] } }, "expected a worked-example gap"],
      [{ ...registry, priorReviewSkip: skip, examples: [{ ...key, id: "9-1.1", approvedOn: skip.confirmedOn }] }, "already has an approved worked example"],
    ];
    for (const [value, error] of invalid) {
      err.length = 0;
      writeOut(FILES.examples, value);
      expect(await build("--review-topics", "1,2")).toBe(1);
      expect(err.join("\n")).toContain(error);
      expect(readOut<MissingReport>(FILES.missing)).toEqual(after);
    }
    writeOut(FILES.examples, registry);
    expect(await build("--review-topics", "1,2")).toBe(0);
    expect(readOut<MissingReport>(FILES.missing)).toEqual(before);
  });

  it("validate stops when a page record changed after the method records were drafted", async () => {
    await buildAll();
    writeFileSync(join(dir("final"), "demo-Z-5a.json"), JSON.stringify(makePage("5a", { title: titleOf(1), items: [makeItem(1, add(41, 7))] })));
    expect(await validate("--review-topics", "1,2")).toBe(1);
    expect(err.join("\n")).toMatch(/demo:Z:topic-1: page record demo:Z:5a changed/);
  });

  it("validate compares the ladder with a reviewed pilot and rejects an empty or incomplete pilot", async () => {
    await buildAll();
    writeFileSync(dir("empty-reviewed.json"), JSON.stringify({ topics: [] }));
    expect(await validate("--review-topics", "1,2", "--reviewed", dir("empty-reviewed.json"))).toBe(1);
    expect(err.join("\n")).toMatch(/reviewed: the reviewed file has no topics/);
  });

  it("build-reports stops before writing if --ladders collides with a report destination", async () => {
    await buildAll();
    const ladderText = readFileSync(join(dir("out"), FILES.ladders), "utf8");
    const collisionPath = join(dir("out"), FILES.topicMap);
    writeFileSync(collisionPath, ladderText, { mode: 0o600 });
    expect(await build("--review-topics", "1,2", "--ladders", collisionPath)).toBe(1);
    expect(err.join("\n")).toMatch(/destination collides with --ladders/);
    expect(readFileSync(collisionPath, "utf8")).toBe(ladderText);
  });

  it("writes nothing when the ladder breaks a rule", async () => {
    writeFileSync(dir("ladders.json"), JSON.stringify({ kind: "level_ladder", source: "demo", level: "Z", unicaLevel: "9", lines: [] }));
    expect(await build("--ladders", dir("ladders.json"))).toBe(1);
    expect(err.join("\n")).toMatch(/ladders: 9-1 sheet 1a has no line[\s\S]*Nothing was written/);
    expect(existsSync(dir("out"))).toBe(false);
  });

  it.each([
    ["an --out folder in the checkout outside the levels folder", () => ({ out: join(dir("repo"), "out") }), /Refusing --out .*give the folder docs\/workbook-v2-levels\/level-9/],
    ["the level folder of another Unica level", () => ({ out: join(dir("repo"), "docs", "workbook-v2-levels", "level-8") }), /Refusing --out .*give the folder docs\/workbook-v2-levels\/level-9/],
    ["an --out folder through a link into the levels folder", () => {
      mkdirSync(join(dir("repo"), "docs", "workbook-v2-levels"), { recursive: true });
      symlinkSync(join(dir("repo"), "docs", "workbook-v2-levels"), dir("levels-link"));
      return { out: join(dir("levels-link"), "level-9") };
    }, /Refusing --out .*is a symlink/],
    ["an --out folder inside --records", () => ({ out: join(dir("final"), "out") }), /Refusing --out .*must not be the --records folder/],
    ["a --ladders file in the checkout", () => ({ ladders: join(dir("repo"), "ladders.json") }), /Refusing --ladders/],
    ["--records in the checkout", () => ({ records: join(dir("repo"), "final") }), /Refusing --records/],
    ["--records in the levels folder", () => ({ records: join(dir("repo"), "docs", "workbook-v2-levels", "level-9", "final") }), /Refusing --records .*outside every git checkout/],
    ["--methods in the levels folder", () => ({ methods: join(dir("repo"), "docs", "workbook-v2-levels", "level-9", "methods") }), /Refusing --methods .*outside every git checkout/],
  ])("refuses %s before it reads or writes anything", async (_name, over, problem) => {
    const options = { records: dir("final"), methods: dir("methods"), source: "demo", level: "z", "unica-level": "9", out: dir("out"), ...over() };
    expect(await run("build-reports", ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]))).toBe(1);
    expect(err.join("\n")).toMatch(problem);
    expect(existsSync(join(dir("repo"), "out"))).toBe(false);
    expect(existsSync(join(dir("repo"), "docs", "workbook-v2-levels", "level-9"))).toBe(false);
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
    ["an unknown command with --help", () => ["publish", "--help"], /there is no command "publish"/],
    ["a repeated singleton flag", () => ["build-reports", ...level(), "--source", "other", "--out", dir("out")], /option --source may only be given once/],
    ["--reviewed-topics without --reviewed", () => ["validate", ...level(), "--out", dir("out"), "--reviewed-topics", "6,11"], /--reviewed-topics requires --reviewed/],
    ["an option of another command", () => ["check-private", "--out", dir("out"), "--source", "demo", "--review-topics", "1"], /check-private has no option --review-topics/],
    ["topics outside the level", () => ["build-reports", ...level(), "--out", dir("out"), "--review-topics", "0,21"], /--review-topics must be topic numbers from 1 to 20/],
    ["a Unica level that is not a number", () => ["build-reports", ...level().slice(0, -1), "three", "--out", dir("out")], /unica-level must be a whole number/],
  ])("refuses %s", async (_name, args, problem) => {
    expect(await run(...args())).toBe(1);
    expect(err.join("\n")).toMatch(problem);
  });

  it("prints the help for --help and valid subcommand --help", async () => {
    expect(await run("--help")).toBe(0);
    expect(out[0]).toMatch(/^Usage: npm run reference:prep --/);
    out.length = 0;
    expect(await run("validate", "--help")).toBe(0);
    expect(out[0]).toMatch(/^Usage: npm run reference:prep --/);
  });

  describe("check-private", () => {
    const check = (...more: string[]) => run("check-private", "--out", dir("out"), "--source", "demo", "--methods", dir("methods"), ...more);

    it("passes a private folder when the checkout holds none of its text", async () => {
      await buildAll();
      added = ["+const total = rows.length;"];
      expect(await check("--records", dir("final"))).toBe(0);
      expect(out.at(-1)).toMatch(/private markers, 1 scanned paths\/lines, 0 confirmed leaks, 0 heuristic matches$/);
    });

    it("stops on malformed or unreadable ladder JSON instead of treating it as clean", async () => {
      await buildAll();
      writeFileSync(join(dir("out"), FILES.ladders), "{not valid json", { mode: 0o600 });
      added = ["+const clean = true;"];
      expect(await check()).toBe(1);
      expect(err.join("\n")).toMatch(/the ladder file: invalid JSON/);
    });

    it.each([
      ["a page ref", '+const ref = "demo:Z:41a";', "source_ref"],
      ["a title", `+title: "${titleOf(3)}"`, "title"],
      ["a teaching step", "+// Invented step 4b of 9-6.", "private_text"],
      ["a method sentence", "+// [1a] adds a small number to a number with tens.", "private_text"],
    ])("finds %s in the checkout without printing raw private text", async (_name, line, category) => {
      await buildAll();
      added = [line];
      expect(await check()).toBe(1);
      const stderr = err.join("\n");
      expect(stderr).toMatch(new RegExp(`confirmed leak \\(${category}, sha256:[0-9a-f]{12}, len=\\d+\\)`));
      expect(stderr).not.toContain(titleOf(3));
      expect(stderr).not.toContain("Invented step 4b of 9-6");
    });

    it("detects copied private section instructions when --records is given", async () => {
      await buildAll();
      const pagePath = join(dir("final"), "demo-Z-1a.json");
      const page = JSON.parse(readFileSync(pagePath, "utf8")) as { sections: Array<{ instruction?: string }> };
      page.sections[0].instruction = "Solve every pebble row quietly from left to right.";
      writeFileSync(pagePath, JSON.stringify(page));
      added = ["+// Solve every pebble row quietly from left to right."];
      expect(await check("--records", dir("final"))).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(private_text, sha256:[0-9a-f]{12}/);
      expect(err.join("\n")).not.toContain("pebble row quietly");
    });

    it("finds a file that other users can read", async () => {
      await buildAll();
      chmodSync(join(dir("out"), FILES.topicMap), 0o644);
      expect(await check()).toBe(1);
      expect(err.join("\n")).toMatch(/topic-map\.json has mode 644; it must be 600/);
    });
  });

  describe("reports tracked in the checkout", () => {
    const rel = "docs/workbook-v2-levels/level-9";
    const levelDir = (...names: string[]): string => join(dir("repo"), rel, ...names);
    const buildIn = (...more: string[]) => run("build-reports", ...level(), "--out", levelDir(), "--review-topics", "1,2", ...more);
    const checkIn = (...more: string[]) => run("check-private", "--out", levelDir(), "--source", "demo", ...more);
    const raw = (): string[] => ["--records", dir("final"), "--methods", dir("methods")];

    async function buildTracked(): Promise<void> {
      expect(await buildIn()).toBe(0);
      writeFileSync(levelDir(FILES.ladders), JSON.stringify(validLadder(JSON.parse(readFileSync(levelDir(FILES.topicMap), "utf8")) as TopicMap)));
      expect(await buildIn()).toBe(0);
      out.length = 0;
    }

    it("builds and validates the reports in a level folder of the checkout, with ordinary file modes", async () => {
      await buildTracked();
      expect(readdirSync(levelDir()).sort()).toEqual(["ladders.json", "ladders.md", "missing-pages.json", "missing-pages.md", "shape-map.json", "shape-map.md", "topic-map.json", "topic-map.md"]);
      for (const name of readdirSync(levelDir()).filter((n) => n !== FILES.ladders)) expect(statSync(levelDir(name)).mode & 0o777).toBe(0o644 & ~process.umask());
      expect(await run("validate", ...level(), "--out", levelDir(), "--review-topics", "1,2")).toBe(0);
      expect(out.at(-1)).toMatch(/0 errors$/);
    });

    it("check-private reads every tracked report in full and passes when none holds raw page or method text", async () => {
      await buildTracked();
      // The tracked pages hold titles, page refs and ladder text by design: in the diff they are not leaks.
      added = [...readFileSync(levelDir("ladders.md"), "utf8").split("\n").map((t) => ({ path: `${rel}/ladders.md`, text: `+${t}` })), "+const total = rows.length;"];
      expect(await checkIn(...raw())).toBe(0);
      expect(out).toEqual([
        expect.stringMatching(/ private markers, 1 scanned paths\/lines, 0 confirmed leaks, 0 heuristic matches$/),
        expect.stringMatching(/^docs\/workbook-v2-levels\/level-9: \d+ raw page and method markers and [1-9]\d* printed expressions, 8 files and 0 index\/HEAD blobs \(\d+ lines\) read in full, 0 confirmed leaks$/),
      ]);
      expect(err).toEqual([]);
    });

    it.each([
      ["a method sentence", () => "[1a] adds a small number to a number with tens."],
      ["a printed page instruction", () => {
        const pagePath = join(dir("final"), "demo-Z-1a.json");
        const page = JSON.parse(readFileSync(pagePath, "utf8")) as { sections: Array<{ instruction?: string }> };
        page.sections[0].instruction = "Solve every pebble row quietly from left to right.";
        writeFileSync(pagePath, JSON.stringify(page));
        return "Solve every pebble row quietly from left to right.";
      }],
    ])("check-private finds %s in a tracked report, also when git holds no change to it", async (_name, leak) => {
      await buildTracked();
      writeFileSync(levelDir("README.md"), `# Level 9\n\n${leak()}\n`);
      added = [];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(private_text, sha256:[0-9a-f]{12}, len=\d+\) in docs\/workbook-v2-levels\/level-9\/README\.md line 3/);
      expect(err.join("\n")).not.toContain("pebble row quietly");
      expect(err.join("\n")).not.toContain("adds a small number");
    });

    it.each([
      ["a page ref", '+const ref = "demo:Z:41a";', "source_ref"],
      ["a title", `+title: "${titleOf(3)}"`, "title"],
      ["a teaching step", "+// Invented step 4b of 9-6.", "private_text"],
    ])("check-private still finds %s elsewhere in the checkout", async (_name, line, category) => {
      await buildTracked();
      added = [line];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(new RegExp(`confirmed leak \\(${category}, sha256:[0-9a-f]{12}, len=\\d+\\) at scanned line #1`));
    });

    it("check-private refuses a tracked --out without both --records and --methods", async () => {
      await buildTracked();
      expect(await checkIn("--methods", dir("methods"))).toBe(1);
      expect(err.join("\n")).toMatch(/is in this checkout: give --records and --methods/);
    });

    it("check-private finds raw records that other users can read", async () => {
      await buildTracked();
      chmodSync(join(dir("final"), "status.json"), 0o644);
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/status\.json has mode 644; it must be 600/);
    });

    it("check-private refuses a link inside the tracked level folder", async () => {
      await buildTracked();
      symlinkSync(join(dir("final"), "status.json"), levelDir("status.json"));
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/report folder symlink refused \(sha256:[0-9a-f]{12}\)/);
    });

    const editPage = (sheet: string, edit: (page: Record<string, unknown> & { sections: Array<Record<string, unknown> & { items: Array<Record<string, unknown>> }>; examples: Array<Record<string, unknown>> }) => void): void => {
      const path = join(dir("final"), `demo-Z-${sheet}.json`);
      const page = JSON.parse(readFileSync(path, "utf8"));
      edit(page);
      writeFileSync(path, JSON.stringify(page));
    };

    it.each([
      ["a short printed item", () => editPage("5a", (p) => void (p.sections[0].items[0].printed = "41 + 7")), "Practise sums such as 41+7 here."],
      ["the solved form of a missing-number item", () => editPage("5a", (p) => {
        p.sections[0].items[0].printed = "16 × □ = 272";
        p.sections[0].items[0].responses = [{ cue: null, answer: "17", position: "box", answer_source: "printed" }];
      }), "Think 16 x 17 to fill the box."],
      ["a worked-example step", () => editPage("1a", (p) => void (((p.examples[0].steps as Array<{ printed: string }>)[0]).printed = "21 + 3 = 24")), "The opener shows 21 + 3."],
      ["a worked-example caption", () => editPage("1a", (p) => void (((p.examples[0].parts as Array<{ caption?: string }>)[0]).caption = "Pebble one two")), "Read pebble one two aloud."],
    ])("check-private finds %s of a page in a tracked report", async (_name, edit, leak) => {
      await buildTracked();
      edit();
      writeFileSync(levelDir("README.md"), `# Level 9\n\n${leak}\n`);
      added = [];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \((printed_math|private_phrase), sha256:[0-9a-f]{12}, len=\d+\) in docs\/workbook-v2-levels\/level-9\/README\.md line 3/);
      expect(err.join("\n")).not.toMatch(/41|pebble one/i);
    });

    it("check-private finds a quoted private instruction in the escaped form of a tracked JSON report", async () => {
      await buildTracked();
      const instruction = 'Write "yes" or "no" under each pebble row, then check.';
      editPage("5a", (p) => void (p.sections[0].instruction = instruction));
      const shapes = JSON.parse(readFileSync(levelDir(FILES.shapes), "utf8")) as Record<string, unknown>;
      writeFileSync(levelDir(FILES.shapes), `${JSON.stringify({ ...shapes, note: instruction }, null, 2)}\n`);
      expect(readFileSync(levelDir(FILES.shapes), "utf8")).not.toContain(instruction);
      added = [];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(private_text, sha256:[0-9a-f]{12}, len=\d+\) in docs\/workbook-v2-levels\/level-9\/shape-map\.json line \d+/);
      expect(err.join("\n")).not.toContain("pebble row");
    });

    it("check-private prints a fingerprint, not the name, of a tracked file whose name holds printed math", async () => {
      await buildTracked();
      editPage("5a", (p) => void (p.sections[0].items[0].printed = "41 + 7"));
      writeFileSync(levelDir("sums 41 + 7.md"), "own words\n");
      added = [];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(printed_math, sha256:[0-9a-f]{12}, len=4\) in file sha256:[0-9a-f]{12}$/m);
      expect(err.join("\n")).not.toContain("sums");
    });

    it("check-private keeps printed math in the rest of the checkout heuristic, and confirmed in a file that cites the page", async () => {
      await buildTracked();
      editPage("5a", (p) => void (p.sections[0].items[0].printed = "41 + 7"));
      added = [{ path: "src/sums.test.ts", text: "+expect(add(41 + 7)).toBe(48);" }];
      expect(await checkIn(...raw())).toBe(0);
      expect(out[0]).toMatch(/0 confirmed leaks, 1 heuristic matches$/);
      added = [{ path: "docs/notes.md", text: "+Page 5a of the book." }, { path: "docs/notes.md", text: "+It has 41 + 7." }, { path: "docs/notes.md", text: "+see demo:Z:5a" }];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(printed_math, sha256:[0-9a-f]{12}, len=4\) at scanned line #2/);
    });

    it.each([
      ["no method record of a topic", () => rmSync(join(dir("methods"), "demo-Z-topic-7.json")), /--methods does not cover the topic map: 1 of 20 topics have no method record/],
      ["no page record of a photographed page", () => {
        rmSync(join(dir("final"), "demo-Z-5a.json"));
        const statuses = JSON.parse(readFileSync(join(dir("final"), "status.json"), "utf8")) as Record<string, string>;
        delete statuses["demo:Z:5a"];
        writeFileSync(join(dir("final"), "status.json"), JSON.stringify(statuses));
      }, /--records does not cover the topic map: 1 of \d+ pages are missing/],
      ["an empty methods folder", () => { for (const name of readdirSync(dir("methods"))) rmSync(join(dir("methods"), name)); }, /no method record/],
    ])("check-private refuses records or methods with %s", async (_name, edit, problem) => {
      await buildTracked();
      edit();
      added = [];
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(problem);
    });

    it("check-private refuses a tracked folder of another Unica level than its topic map", async () => {
      await buildTracked();
      const map = JSON.parse(readFileSync(levelDir(FILES.topicMap), "utf8")) as TopicMap;
      writeFileSync(levelDir(FILES.topicMap), JSON.stringify({ ...map, unicaLevel: "8" }));
      expect(await checkIn(...raw())).toBe(1);
      expect(err.join("\n")).toMatch(/holds the reports of Unica level 8: its folder must be level-8/);
    });

    it("check-private reads a staged blob that the clean working tree hides, in a real git checkout", async () => {
      const git = (...args: string[]) => execFileSync("git", ["-C", dir("repo"), "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
      rmSync(join(dir("repo"), ".git"), { recursive: true });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "first");
      await buildTracked();
      git("add", "-A");
      git("commit", "-q", "-m", "reports");
      deps = { ...deps, addedLines: undefined };
      expect(await checkIn(...raw(), "--base", "main")).toBe(0);
      expect(out.at(-1)).toMatch(/8 files and 8 index\/HEAD blobs/);
      writeFileSync(levelDir("README.md"), "[1a] adds a small number to a number with tens.\n");
      git("add", "-A");
      writeFileSync(levelDir("README.md"), "own words\n");
      out.length = 0;
      expect(await checkIn(...raw(), "--base", "main")).toBe(1);
      expect(err.join("\n")).toMatch(/confirmed leak \(private_text, sha256:[0-9a-f]{12}, len=\d+\) in docs\/workbook-v2-levels\/level-9\/README\.md line 1 \(index\)/);
    });
  });
});
