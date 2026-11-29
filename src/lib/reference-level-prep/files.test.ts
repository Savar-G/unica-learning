import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHECKOUT_LEVELS_DIR, checkOutputApart, checkPrivatePaths, checkReportPaths, readJsonFile, writeReportFiles } from "./files";

let root: string;
let repo: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "unica-level-prep-files-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(root, "private"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

// True when this volume treats two letter cases as one name.
function caseInsensitive(): boolean {
  return existsSync(join(root, "REPO"));
}

describe("checkPrivatePaths", () => {
  it("passes private folders outside every checkout", () => {
    expect(checkPrivatePaths(repo, [["--out", join(root, "private", "out")], ["--records", join(root, "private")], ["--ladders", undefined]])).toEqual([]);
  });

  it.each([
    ["the checkout", () => repo],
    ["a folder in the checkout", () => join(repo, "src", "out")],
    ["another git checkout", () => (mkdirSync(join(root, "other", ".git"), { recursive: true }), join(root, "other", "out"))],
    ["a link into the checkout", () => (symlinkSync(repo, join(root, "link")), join(root, "link", "out"))],
    ["an empty path", () => " "],
  ])("refuses %s", (_name, path) => {
    expect(checkPrivatePaths(repo, [["--out", path()]])).toEqual([expect.stringMatching(/^Refusing --out/)]);
  });

  it("refuses the checkout in another letter case when the volume ignores case", () => {
    const upper = join(root, "REPO", "out");
    const problems = checkPrivatePaths(repo, [["--out", upper]]);
    if (caseInsensitive()) expect(problems).toEqual([expect.stringMatching(/outside every git checkout/)]);
    else expect(problems).toEqual([]);
  });

  it("refuses an output folder that is an input folder or inside one", () => {
    const records = join(root, "private", "records");
    expect(checkOutputApart(records, [["--records", records]])).toEqual([expect.stringMatching(/must not be the --records folder/)]);
    expect(checkOutputApart(join(records, "out"), [["--records", records]])).toHaveLength(1);
    expect(checkOutputApart(join(root, "private"), [["--records", records], ["--methods", undefined]])).toEqual([]);
  });
});

describe("checkReportPaths", () => {
  const levels = () => join(repo, CHECKOUT_LEVELS_DIR);

  it("passes a level folder and a ladder file in the checkout, and private paths outside every checkout", () => {
    expect(checkReportPaths(repo, [["--out", join(levels(), "level-9")], ["--ladders", join(levels(), "level-9", "ladders.json")]])).toEqual([]);
    expect(checkReportPaths(repo, [["--out", join(root, "private", "out")], ["--ladders", undefined]])).toEqual([]);
  });

  it.each([
    ["a folder of the checkout outside the levels folder", () => join(repo, "src", "out"), /inside docs\/workbook-v2-levels\/<level>/],
    ["the levels folder itself", () => levels(), /inside docs\/workbook-v2-levels\/<level>/],
    ["the checkout itself", () => repo, /inside docs\/workbook-v2-levels\/<level>/],
    ["a git checkout nested in this one", () => (mkdirSync(join(levels(), "nested", ".git"), { recursive: true }), join(levels(), "nested", "out")), /inside another git checkout/],
    ["a link on the way into the checkout", () => (mkdirSync(levels(), { recursive: true }), symlinkSync(levels(), join(root, "levels-link")), join(root, "levels-link", "level-9")), /is a symlink/],
    ["a link inside the checkout", () => (mkdirSync(join(levels(), "real"), { recursive: true }), symlinkSync(join(levels(), "real"), join(levels(), "level-9")), join(levels(), "level-9")), /is a symlink/],
    ["another git checkout", () => (mkdirSync(join(root, "other", ".git"), { recursive: true }), join(root, "other", "out")), /outside every git checkout/],
    ["an empty path", () => " ", /give a path/],
  ])("refuses %s", (_name, path, problem) => {
    expect(checkReportPaths(repo, [["--out", path()]])).toEqual([expect.stringMatching(problem)]);
  });

  it("keeps the page and method records private: checkPrivatePaths still refuses the levels folder", () => {
    expect(checkPrivatePaths(repo, [["--records", join(levels(), "level-9")], ["--methods", join(levels(), "level-9", "methods")]])).toEqual([
      expect.stringMatching(/^Refusing --records .*outside every git checkout/),
      expect.stringMatching(/^Refusing --methods .*outside every git checkout/),
    ]);
  });
});

describe("writeReportFiles and readJsonFile", () => {
  it("writes files with mode 0600 in a folder with mode 0700, and reads them back", async () => {
    const out = join(root, "private", "reports");
    const [path] = writeReportFiles(out, [["a.json", '{"x":1}\n']], repo);
    expect(statSync(out).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await readJsonFile(path, "a.json")).toEqual({ ok: true, value: { x: 1 } });
  });

  it("writes nothing in the checkout outside the levels folder", () => {
    expect(() => writeReportFiles(join(repo, "reports"), [["a.json", "{}"]], repo)).toThrow(/Refusing/);
    expect(readdirSync(repo)).toEqual([".git"]);
  });

  it("writes tracked files with ordinary modes in a level folder of the checkout", () => {
    const out = join(repo, CHECKOUT_LEVELS_DIR, "level-9");
    const [path] = writeReportFiles(out, [["a.json", '{"x":1}\n']], repo);
    expect(path).toBe(join(realpathSync(out), "a.json"));
    expect(statSync(path).mode & 0o777).toBe(0o644 & ~process.umask());
    expect(readdirSync(out)).toEqual(["a.json"]);
  });

  it("refuses before writing any file when a later destination is a directory or symlink", () => {
    const out = join(root, "private", "atomic");
    mkdirSync(join(out, "b.json"), { recursive: true });
    expect(() =>
      writeReportFiles(out, [["a.json", '{"first":1}\n'], ["b.json", '{"second":2}\n']], repo),
    ).toThrow(/b\.json: destination exists and is not a regular file/);
    expect(existsSync(join(out, "a.json"))).toBe(false);

    const out2 = join(root, "private", "atomic-link");
    mkdirSync(out2, { mode: 0o700 });
    writeFileSync(join(root, "private", "target.json"), "{}");
    symlinkSync(join(root, "private", "target.json"), join(out2, "b.json"));
    expect(() =>
      writeReportFiles(out2, [["a.json", '{"first":1}\n'], ["b.json", '{"second":2}\n']], repo),
    ).toThrow(/b\.json: destination is a symlink/);
    expect(existsSync(join(out2, "a.json"))).toBe(false);
  });

  it("refuses before writing when a destination collides with a forbidden input file", () => {
    const out = join(root, "private", "collide");
    mkdirSync(out, { mode: 0o700 });
    const ladderInput = join(out, "topic-map.json");
    writeFileSync(ladderInput, '{"keep":true}\n', { mode: 0o600 });
    expect(() =>
      writeReportFiles(out, [["topic-map.json", '{"overwrite":true}\n'], ["other.json", "{}\n"]], repo, [["--ladders", ladderInput]]),
    ).toThrow(/destination collides with --ladders/);
    expect(readFileSync(ladderInput, "utf8")).toBe('{"keep":true}\n');
    expect(existsSync(join(out, "other.json"))).toBe(false);
  });

  it("refuses a link and damaged JSON without quoting private JSON tokens", async () => {
    writeFileSync(join(root, "private", "bad.json"), '{"secret_token": bad');
    symlinkSync(join(root, "private", "bad.json"), join(root, "private", "link.json"));
    expect(await readJsonFile(join(root, "private", "link.json"), "link.json")).toMatchObject({ ok: false, problems: [expect.stringMatching(/symlink/)] });
    const bad = await readJsonFile(join(root, "private", "bad.json"), "bad.json");
    expect(bad).toEqual({ ok: false, problems: ["bad.json: invalid JSON"] });
  });
});
