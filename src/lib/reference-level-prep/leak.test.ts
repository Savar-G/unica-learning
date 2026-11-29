import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addedLinesOf, findLeaks, isPathUnder, markersOf, openModes, scanCheckout, scanFolder } from "./leak";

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
