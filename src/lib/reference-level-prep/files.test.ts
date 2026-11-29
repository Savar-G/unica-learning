import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkOutputApart, checkPrivatePaths, readJsonFile, writePrivateFiles } from "./files";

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

describe("writePrivateFiles and readJsonFile", () => {
  it("writes files with mode 0600 in a folder with mode 0700, and reads them back", async () => {
    const out = join(root, "private", "reports");
    const [path] = writePrivateFiles(out, [["a.json", '{"x":1}\n']], repo);
    expect(statSync(out).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await readJsonFile(path, "a.json")).toEqual({ ok: true, value: { x: 1 } });
  });

  it("writes nothing in the checkout", () => {
    expect(() => writePrivateFiles(join(repo, "reports"), [["a.json", "{}"]], repo)).toThrow(/Refusing/);
    expect(readdirSync(repo)).toEqual([".git"]);
  });

  it("refuses a link and damaged JSON", async () => {
    writeFileSync(join(root, "private", "bad.json"), "{");
    symlinkSync(join(root, "private", "bad.json"), join(root, "private", "link.json"));
    expect(await readJsonFile(join(root, "private", "link.json"), "link.json")).toEqual({ ok: false, problems: ["link.json: refusing symlink"] });
    expect(await readJsonFile(join(root, "private", "bad.json"), "bad.json")).toMatchObject({ ok: false, problems: [expect.stringMatching(/invalid JSON/)] });
  });
});
