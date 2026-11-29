import { describe, expect, it } from "vitest";
import { checkLadder } from "./ladder";
import { compareToReviewed, linesFromReviewed } from "./reviewed";
import { DEMO, demoLevel, demoMethods, validLadder } from "./test-level";
import { buildTopicMap } from "./topic-map";
import type { Ladder, TopicMap } from "./types";

const built = buildTopicMap(DEMO, demoMethods(demoLevel()));
if (!built.ok) throw new Error(built.problems.join("\n"));
const map: TopicMap = built.map;

// An invented reviewed pilot of topic 3, in the form of the pilot file.
function reviewedTopic3() {
  const kindOf = (sheet: number, side: string) => (sheet >= 9 ? "word-reserved" : sheet === 1 && side === "a" ? "example" : "arithmetic");
  const basis_lines = [];
  for (let sheet = 1; sheet <= 10; sheet += 1) {
    for (const side of ["a", "b"]) {
      const observed = side === "a" && (sheet === 1 || sheet === 5);
      basis_lines.push({
        sheet,
        side,
        page: 40 + (sheet - 1) * 2 + (side === "a" ? 1 : 2),
        kind: kindOf(sheet, side),
        basis: observed ? "observed" : "own",
        teaching_step: `Reviewed step ${sheet}${side}.`,
        source_refs: observed ? [`demo:Z:${sheet === 1 ? 21 : 25}a`] : [],
        evidence_or_reason: `Reviewed reason ${sheet}${side}.`,
      });
    }
  }
  return { topics: [{ topic: 3, basis_lines }] };
}

function withReviewed(): Ladder {
  const ladder = validLadder(map);
  const kept = ladder.lines.filter((l) => l.topic !== 3);
  return { ...ladder, lines: [...kept, ...linesFromReviewed(reviewedTopic3(), 3, "9-3")] };
}

describe("the reviewed pilot ladders", () => {
  it("turn into ladder lines that keep every rule and match the reviewed lines", () => {
    const ladder = withReviewed();
    expect(checkLadder(ladder, map).ok).toBe(true);
    expect(compareToReviewed(ladder, reviewedTopic3())).toEqual([]);
    expect(ladder.lines.find((l) => l.topic === 3 && l.sheet === 2 && l.side === "b")).toMatchObject({ kind: "own", hasExample: false, dropsScaffold: true, reviewPosition: "top_of_page" });
  });

  it.each([
    ["step", { step: "Another step." }],
    ["kind", { kind: "interpolated" }],
    ["role", { role: "practice" }],
    ["cites", { cites: [] }],
    ["reason", { reason: "Another reason." }],
    ["unicaPage", { unicaPage: 1 }],
  ])("find a changed %s", (field, change) => {
    const ladder = withReviewed();
    Object.assign(ladder.lines.find((l) => l.topic === 3 && l.sheet === 1 && l.side === "a") ?? {}, change);
    expect(compareToReviewed(ladder, reviewedTopic3())).toEqual([`topic 3 sheet 1a: ${field} is not the reviewed ${field}. Keep the line as the founders reviewed it`]);
  });

  it("find a missing reviewed line and refuse a file with no topics", () => {
    const ladder = withReviewed();
    ladder.lines = ladder.lines.filter((l) => !(l.topic === 3 && l.sheet === 4 && l.side === "b"));
    expect(compareToReviewed(ladder, reviewedTopic3())).toEqual(["topic 3: the ladder has 19 lines, and the reviewed ladder has 20", "topic 3 sheet 4b: the reviewed line is missing"]);
    expect(compareToReviewed(ladder, {})).toEqual(["the reviewed file must have a list of topics"]);
  });
});
