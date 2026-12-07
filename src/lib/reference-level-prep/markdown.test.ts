import { describe, expect, it } from "vitest";
import { ladderMarkdown, topicMapMarkdown } from "./markdown";
import { DEMO, demoLevel, demoMethods, validLadder } from "./test-level";
import { buildTopicMap } from "./topic-map";

const built = buildTopicMap(DEMO, demoMethods(demoLevel()));
if (!built.ok) throw new Error(built.problems.join("\n"));
const map = built.map;

describe("the Markdown pages", () => {
  it("print one table row for each topic and each ladder side", () => {
    expect(topicMapMarkdown(map).split("\n").filter((l) => l.startsWith("| 9-"))).toHaveLength(20);
    expect(ladderMarkdown(validLadder(map), map).split("\n").filter((l) => /^\| \d+ \| \d+[ab] \|/.test(l))).toHaveLength(400);
  });

  it("keep a pipe or a line break of a text inside its cell", () => {
    const ladder = validLadder(map);
    ladder.lines[0].step = "Add | then\ncheck.";
    const row = ladderMarkdown(ladder, map).split("\n").find((l) => l.startsWith("| 1 | 1a |"));
    expect(row).toContain("Add \\| then check.");
  });
});
