import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addedLinesOf, findLeaks, isPathUnder, markersOf, openModes, scanCheckout, scanFolder, scanTrackedBlobs, unquoteGitPath } from "./leak";

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "unica-level-prep-leak-")));
  chmodSync(dir, 0o700);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("markersOf and findLeaks", () => {
  const markers = () => markersOf(dir, "demo", ["Pebble Game A", "Tray"], ["demo:Z:11a", "short", "Count the pebbles in each row of the tray."]);

  it("categorises private path, source, titles, page refs, and long texts while skipping short free text", () => {
    expect(markers()).toEqual([
      { text: dir, category: "private_dir" },
      { text: "demo", category: "source_key" },
      { text: "Pebble Game A", category: "title" },
      { text: "Tray", category: "title" },
      { text: "demo:Z:11a", category: "source_ref" },
      { text: "Count the pebbles in each row of the tray.", category: "private_text" },
    ]);
  });

  it.each([
    ["the source name in another case", "+// from the DEMO book", "source_key", "confirmed"],
    ["a page ref", '+const ref = "demo:Z:11a";', "source_ref", "confirmed"],
    ["a title as a whole phrase", "+title: 'Pebble Game A'", "title", "confirmed"],
    ["a teaching step", "+step: Count the pebbles in each row of the tray.", "private_text", "confirmed"],
    ["a filename matching the source", "[path] src/demo-notes.md", "source_key", "confirmed"],
    ["a short title embedded inside an ordinary identifier", "+const betrayValue = 1;", "title", "heuristic"],
  ])("classifies %s without returning raw private text", (_name, line, category, confidence) => {
    const hits = findLeaks([line], markers());
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ category, confidence, lineIndex: 0 });
    expect("marker" in hits[0]).toBe(false);
    expect("line" in hits[0]).toBe(false);
  });

  it("takes several private folders", () => {
    const records = join(dir, "records");
    expect(markersOf([records, join(dir, "methods")], "demo", [], []).filter((m) => m.category === "private_dir").map((m) => m.text)).toEqual([records, join(dir, "methods")]);
  });

  it("matches a short private phrase only as whole words", () => {
    const phrases = markersOf(dir, "demo", [], [], ["Pebble one pebble"]);
    expect(findLeaks(["+// read: pebble one pebble"], phrases)).toMatchObject([{ category: "private_phrase", confidence: "confirmed" }]);
    expect(findLeaks(["+const xpebble one pebblex = 1;"], phrases)).toMatchObject([{ category: "private_phrase", confidence: "heuristic" }]);
  });

  it("splits multi-line private texts into per-line markers", () => {
    const multi = markersOf(dir, "demo", [], ["First private line that is long enough.\nSecond private line that is also long."]);
    expect(findLeaks(["+Second private line that is also long."], multi)).toHaveLength(1);
  });

  it("finds nothing in lines with no private text", () => {
    expect(findLeaks(["+const total = rows.length;", "+short"], markers())).toEqual([]);
  });
});

describe("openModes", () => {
  it("passes 0700 folders and 0600 files, and names each other mode", () => {
    mkdirSync(join(dir, "methods"), { mode: 0o700 });
    writeFileSync(join(dir, "methods", "a.json"), "{}", { mode: 0o600 });
    expect(openModes(dir)).toEqual([]);
    writeFileSync(join(dir, "open.json"), "{}", { mode: 0o644 });
    chmodSync(join(dir, "open.json"), 0o644);
    expect(openModes(dir)).toEqual([`${join(dir, "open.json")} has mode 644; it must be 600`]);
  });
});

describe("scanCheckout and addedLinesOf", () => {
  const initRepo = () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "first\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "first");
    git("checkout", "-q", "-b", "work");
    return git;
  };

  it("reads added paths, added lines, and untracked files, not later work on base", () => {
    const git = initRepo();
    writeFileSync(join(dir, "a.txt"), "first\nbranch line\n");
    git("commit", "-q", "-am", "branch");
    git("checkout", "-q", "main");
    writeFileSync(join(dir, "b.txt"), "later on main\n");
    git("add", "b.txt");
    git("commit", "-q", "-m", "later");
    git("checkout", "-q", "work");
    writeFileSync(join(dir, "new.txt"), "untracked line\n");
    const lines = addedLinesOf(dir, "main");
    expect(lines).toContain("[path] a.txt");
    expect(lines).toContain("[path] new.txt");
    expect(lines).toContain("+branch line");
    expect(lines).toContain("untracked line");
    expect(lines.join("\n")).not.toMatch(/later on main/);
  });

  it("scans staged (--cached) content even after working tree is restored, and redacts symlink filenames", () => {
    const git = initRepo();
    writeFileSync(join(dir, "a.txt"), "first\nstaged private line\n");
    git("add", "a.txt");
    writeFileSync(join(dir, "a.txt"), "first\n");
    const staged = scanCheckout(dir, "main");
    expect(staged.lines).toContainEqual({ path: "a.txt", text: "+staged private line" });

    const outside = realpathSync(mkdtempSync(join(tmpdir(), "unica-level-prep-outside-")));
    try {
      const secret = join(outside, "secret.txt");
      writeFileSync(secret, "private text that must not be read\n");
      symlinkSync(secret, join(dir, "demo:Z:11a.txt"));
      const scanned = scanCheckout(dir, "main");
      expect(scanned.problems).toEqual([expect.stringMatching(/^untracked symlink refused \(sha256:[0-9a-f]{12}\)$/)]);
      expect(scanned.problems.join("\n")).not.toContain("demo:Z:11a.txt");
      expect(scanned.lines.map((l) => l.text).join("\n")).not.toContain("private text that must not be read");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("names the file of each added line, also of a line that starts with +++", () => {
    const git = initRepo();
    mkdirSync(join(dir, "docs", "level-9"), { recursive: true });
    writeFileSync(join(dir, "docs", "level-9", "ladders.md"), "own ladder line\n");
    writeFileSync(join(dir, "a.txt"), "first\n++ counted twice\n");
    git("add", "-A");
    git("commit", "-q", "-m", "reports");
    const lines = scanCheckout(dir, "main").lines;
    expect(lines).toContainEqual({ path: "docs/level-9/ladders.md", text: "+own ladder line" });
    expect(lines).toContainEqual({ path: "a.txt", text: "+++ counted twice" });
    // The staged and the working-tree diff both hold each committed line.
    expect(new Set(lines.filter((l) => isPathUnder(l.path, "docs/level-9")).map((l) => l.text))).toEqual(new Set(["[path] docs/level-9/ladders.md", "+own ladder line"]));
  });

  it.each([["diff.noprefix"], ["diff.mnemonicPrefix"]])("names the file of each added line when %s is set", (option) => {
    const git = initRepo();
    git("config", option, "true");
    writeFileSync(join(dir, "a.txt"), "first\nprefixed line\n");
    git("add", "-A");
    expect(scanCheckout(dir, "main").lines).toContainEqual({ path: "a.txt", text: "+prefixed line" });
  });

  it("names quoted and non-ASCII paths, counts a rename as new lines, and reads binary files in full", () => {
    const git = initRepo();
    mkdirSync(join(dir, "docs", "level-9"), { recursive: true });
    writeFileSync(join(dir, "docs", "level-9", 'odd\t"name".md'), "quoted path line\n");
    writeFileSync(join(dir, "docs", "level-9", "café.md"), "accent path line\n");
    writeFileSync(join(dir, "docs", "level-90.md"), "prefix line\n");
    git("mv", "a.txt", "moved.txt");
    writeFileSync(join(dir, "blob.bin"), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from("\nbinary private line\n")]));
    git("add", "-A");
    const lines = scanCheckout(dir, "main").lines;
    expect(lines).toContainEqual({ path: 'docs/level-9/odd\t"name".md', text: "+quoted path line" });
    expect(lines).toContainEqual({ path: "docs/level-9/café.md", text: "+accent path line" });
    expect(lines.filter((l) => isPathUnder(l.path, "docs/level-9")).map((l) => l.text)).not.toContain("+prefix line");
    expect(lines).toContainEqual({ path: "moved.txt", text: "+first" });
    expect(lines).toContainEqual({ path: "blob.bin", text: "binary private line", line: 2, where: "index" });
  });
});

describe("git paths", () => {
  it.each([
    ["a plain path", "b/docs/a.md", "b/docs/a.md"],
    ["a tab and a quote", '"b/docs/a\\tb\\"c.md"', 'b/docs/a\tb"c.md'],
    ["octal UTF-8 bytes", '"b/docs/caf\\303\\251.md"', "b/docs/café.md"],
    ["a broken quote", '"b/docs/a', null],
  ])("unquotes %s", (_name, raw, want) => {
    expect(unquoteGitPath(raw)).toBe(want);
  });

  it.each([
    ["the folder", "docs/level-9", true],
    ["a file in it", "docs/level-9/a.md", true],
    ["a folder with the same prefix", "docs/level-90/a.md", false],
    ["a parent", "docs", false],
    ["no path", null, false],
  ])("isPathUnder takes %s", (_name, path, want) => {
    expect(isPathUnder(path, "docs/level-9")).toBe(want);
  });
});

describe("scanTrackedBlobs", () => {
  it("reads the staged and the committed blobs under a folder, also when the working tree is clean", () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    mkdirSync(join(dir, "docs", "level-9"), { recursive: true });
    writeFileSync(join(dir, "docs", "level-9", "a.md"), "committed line\n");
    writeFileSync(join(dir, "docs", "level-9", "tab\tname.md"), "tab name line\n");
    writeFileSync(join(dir, "docs", "level-90.md"), "other folder\n");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    writeFileSync(join(dir, "docs", "level-9", "a.md"), "staged line\n");
    git("add", "-A");
    writeFileSync(join(dir, "docs", "level-9", "a.md"), "committed line\n");
    symlinkSync("a.md", join(dir, "docs", "level-9", "link.md"));
    git("add", "docs/level-9/link.md");
    const scanned = scanTrackedBlobs(dir, "docs/level-9");
    expect(scanned.lines).toContainEqual({ path: "docs/level-9/a.md", text: "staged line", line: 1, where: "index" });
    expect(scanned.lines).toContainEqual({ path: "docs/level-9/a.md", text: "committed line", line: 1, where: "HEAD" });
    expect(scanned.lines).toContainEqual({ path: "docs/level-9/tab\tname.md", text: "tab name line", line: 1, where: "index" });
    expect(scanned.lines.map((l) => l.text)).not.toContain("other folder");
    expect(scanned.problems).toEqual([expect.stringMatching(/^index symlink refused \(sha256:[0-9a-f]{12}\)$/)]);
  });
});

describe("scanFolder", () => {
  it("reads every file of a folder in full, with line numbers, whatever git holds", () => {
    mkdirSync(join(dir, "docs", "level-9", "more"), { recursive: true });
    writeFileSync(join(dir, "docs", "level-9", "a.md"), "one\ntwo\n");
    writeFileSync(join(dir, "docs", "level-9", "more", "b.json"), "{}");
    expect(scanFolder(dir, "docs/level-9")).toEqual({
      lines: [
        { path: "docs/level-9/a.md", text: "[path] docs/level-9/a.md", line: 0 },
        { path: "docs/level-9/a.md", text: "one", line: 1 },
        { path: "docs/level-9/a.md", text: "two", line: 2 },
        { path: "docs/level-9/a.md", text: "", line: 3 },
        { path: "docs/level-9/more/b.json", text: "[path] docs/level-9/more/b.json", line: 0 },
        { path: "docs/level-9/more/b.json", text: "{}", line: 1 },
      ],
      problems: [],
    });
  });

  it("refuses a link without reading what it points to", () => {
    mkdirSync(join(dir, "docs", "level-9"), { recursive: true });
    writeFileSync(join(dir, "secret.txt"), "private text behind a link\n");
    symlinkSync(join(dir, "secret.txt"), join(dir, "docs", "level-9", "link.md"));
    const scanned = scanFolder(dir, "docs/level-9");
    expect(scanned.problems).toEqual([expect.stringMatching(/^report folder symlink refused \(sha256:[0-9a-f]{12}\)$/)]);
    expect(scanned.lines.map((l) => l.text).join("\n")).not.toContain("private text behind a link");
  });
});
