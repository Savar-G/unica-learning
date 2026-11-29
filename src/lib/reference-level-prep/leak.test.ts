import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addedLinesOf, findLeaks, markersOf, openModes } from "./leak";

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "unica-level-prep-leak-")));
  chmodSync(dir, 0o700);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("markersOf and findLeaks", () => {
  const markers = () => markersOf(dir, "demo", ["Pebble Game A"], ["demo:Z:11a", "short", "Count the pebbles in each row of the tray."]);

  it("takes the source, the folder, the titles, the page refs and each long text, and no short text", () => {
    expect(markers()).toEqual([dir, "demo", "Pebble Game A", "demo:Z:11a", "Count the pebbles in each row of the tray."]);
  });

  it.each([
    ["the source name in another case", "+// from the DEMO book", "demo"],
    ["a page ref", '+const ref = "demo:Z:11a";', "demo:Z:11a"],
    ["a title", "+title: 'Pebble Game A'", "Pebble Game A"],
    ["a teaching step", "+step: Count the pebbles in each row of the tray.", "Count the pebbles in each row of the tray."],
  ])("finds %s", (_name, line, marker) => {
    expect(findLeaks([line], markers())).toEqual([{ marker, line }]);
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

describe("addedLinesOf", () => {
  it("reads the lines that the branch adds and the untracked files, not the later work of the base", () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "first\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "first");
    git("checkout", "-q", "-b", "work");
    writeFileSync(join(dir, "a.txt"), "first\nbranch line\n");
    git("commit", "-q", "-am", "branch");
    git("checkout", "-q", "main");
    writeFileSync(join(dir, "b.txt"), "later on main\n");
    git("add", "b.txt");
    git("commit", "-q", "-m", "later");
    git("checkout", "-q", "work");
    writeFileSync(join(dir, "new.txt"), "untracked line\n");
    const lines = addedLinesOf(dir, "main");
    expect(lines).toContain("+branch line");
    expect(lines).toContain("untracked line");
    expect(lines.join("\n")).not.toMatch(/later on main/);
  });
});
