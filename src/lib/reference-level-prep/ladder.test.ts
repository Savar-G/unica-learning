import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkLadder, unicaPageOf } from "./ladder";
import { DEMO, demoLevel, demoMethods, validLadder } from "./test-level";
import { buildTopicMap } from "./topic-map";
import type { Ladder, LadderLine, TopicMap } from "./types";

function demoMap(): TopicMap {
  const built = buildTopicMap(DEMO, demoMethods(demoLevel({ withoutOpener: [20], statuses: { "demo:Z:15a": "machine_read" } })));
  if (!built.ok) throw new Error(built.problems.join("\n"));
  return built.map;
}

const map = demoMap();
const find = (ladder: Ladder, topic: number, sheet: number, side: "a" | "b"): LadderLine => {
  const line = ladder.lines.find((l) => l.topic === topic && l.sheet === sheet && l.side === side);
  if (!line) throw new Error("no line");
  return line;
};
const problemsOf = (ladder: unknown): string => {
  const checked = checkLadder(ladder, map);
  return checked.ok ? "" : checked.problems.join("\n");
};

describe("checkLadder", () => {
  it("passes a ladder of 400 lines that keeps every rule", () => {
    const ladder = validLadder(map);
    expect(ladder.lines).toHaveLength(400);
    expect(problemsOf(ladder)).toBe("");
  });

  it("passes a word sheet on sheet 10 only, a word side citing a photo with kind own, and a photographed back side that is observed", () => {
    const ladder = validLadder(map);
    for (const side of ["a", "b"] as const) find(ladder, 3, 9, side).role = "practice";
    const wordFront = find(ladder, 1, 9, "a");
    Object.assign(wordFront, { kind: "own", cites: ["demo:Z:1a"] });
    const back = find(ladder, 2, 5, "b");
    map.topics[1].photographed.push("demo:Z:15b");
    Object.assign(back, { kind: "observed", cites: ["demo:Z:15b"] });
    delete back.hasExample;
    delete back.dropsScaffold;
    delete back.reviewPosition;
    try {
      expect(problemsOf(ladder)).toBe("");
    } finally {
      map.topics[1].photographed.pop();
    }
  });

  it("allows valid b-side prose placing easier review first with no example", () => {
    const ladder = validLadder(map);
    const back = find(ladder, 1, 2, "b");
    back.step = "Start with an easier problem of this topic at the top of the page. Then continue with no example and fewer guides.";
    back.reason = "Unica continuation; review of this topic comes first, never at the end, and the side never gets easier than its front.";
    expect(problemsOf(ladder)).toBe("");
  });

  // Each row breaks one rule of one line and must stop with its own message.
  const ROWS: Array<[string, (l: Ladder) => void, RegExp]> = [
    ["a missing side", (l) => void l.lines.splice(l.lines.indexOf(find(l, 4, 6, "b")), 1), /9-4 sheet 6b has no line[\s\S]*has 399 lines/],
    ["a side twice", (l) => void l.lines.push({ ...find(l, 4, 6, "a") }), /9-4 sheet 6a is also lines\[/],
    ["a wrong Unica page", (l) => void (find(l, 7, 3, "a").unicaPage = 999), /9-7 sheet 3a\): the Unica page must be 125, not 999/],
    ["a wrong code", (l) => void (find(l, 7, 3, "a").code = "3-7"), /the code must be 9-7/],
    ["a first side that is not the example", (l) => void (find(l, 2, 1, "a").role = "practice"), /9-2 sheet 1a\): the first side of a topic must be its example/],
    ["a word sheet before sheet 9", (l) => void (find(l, 2, 8, "a").role = "word"), /9-2 sheet 8a\): only sheet 9 or 10 may be a word sheet/],
    ["a sheet 10 that is not a word sheet", (l) => void (find(l, 2, 10, "b").role = "practice"), /9-2 sheet 10b\): sheet 10 must be a word sheet/],
    ["a reserved word side marked observed", (l) => Object.assign(find(l, 1, 9, "a"), { kind: "observed", cites: ["demo:Z:1a"] }), /a reserved word side is a Unica choice: kind must be "own"/],
    ["half of sheet 9 as a word sheet", (l) => void (find(l, 2, 9, "a").role = "practice"), /9-2 sheet 9: both sides are word sides, or neither is/],
    ["a cross-topic word sheet", (l) => void (find(l, 5, 10, "a").sameTopicOnly = false), /a word sheet uses only the skills of its own topic/],
    ["a word step naming another topic in prose", (l) => void (find(l, 5, 10, "a").step = "Mix word problems from another topic."), /contradicts sameTopicOnly: true/],
    ["a practice side of another topic", (l) => void (find(l, 5, 3, "a").sameTopicOnly = false), /every side uses only its own topic/],
    ["an observed line with no citation", (l) => Object.assign(find(l, 1, 3, "a"), { kind: "observed", cites: [] }), /an observed line must cite at least one/],
    ["an interpolated line with no citation", (l) => Object.assign(find(l, 1, 3, "a"), { kind: "interpolated", cites: [] }), /an interpolated line must cite at least one/],
    ["a citation of a page with no photo", (l) => Object.assign(find(l, 1, 3, "a"), { kind: "observed", cites: ["demo:Z:3a"] }), /demo:Z:3a is not a photographed page of 9-1/],
    ["a citation of another topic", (l) => Object.assign(find(l, 1, 3, "a"), { kind: "interpolated", cites: ["demo:Z:11a"] }), /demo:Z:11a is a page of another topic/],
    ["a citation of a machine_read page", (l) => Object.assign(find(l, 2, 3, "a"), { kind: "observed", cites: ["demo:Z:15a"] }), /demo:Z:15a is machine_read, so it is not verified/],
    ["a page cited twice", (l) => void (find(l, 1, 1, "a").cites = ["demo:Z:1a", "demo:Z:1a"]), /a page is cited twice/],
    ["an own line with no reason", (l) => void (find(l, 1, 3, "a").reason = ""), /reason must be one line/],
    ["an empty step", (l) => void (find(l, 1, 3, "a").step = " "), /step must be one line/],
    ["a back side with no photo that is observed", (l) => Object.assign(find(l, 1, 2, "b"), { kind: "observed", cites: ["demo:Z:1a"] }), /a back side with no photo is a Unica choice: kind "own"/],
    ["a back side with an example", (l) => void delete find(l, 1, 2, "b").hasExample, /a back side with no photo has no example/],
    ["a back side prose calling for a worked example", (l) => void (find(l, 1, 2, "b").step = "Show a worked example before practice."), /contradicts hasExample: false/],
    ["a back side prose putting review at the bottom", (l) => void (find(l, 1, 2, "b").step = "Continue practice, then add review at the bottom."), /contradicts reviewPosition: "top_of_page"/],
    ["a back side prose calling for cross-topic review and an easier problem", (l) => void (find(l, 1, 2, "b").step = "Give an easier problem and add cross-topic review at the bottom."), /contradicts sameTopicOnly[\s\S]*contradicts reviewPosition/],
    ["a back side prose adding guides", (l) => void (find(l, 1, 2, "b").step = "Add guides and keep answer boxes on every row."), /contradicts dropsScaffold: true/],
    ["a back side that keeps the scaffold", (l) => void delete find(l, 1, 2, "b").dropsScaffold, /a back side never gets easier than its front/],
    ["a back side with no review place", (l) => void delete find(l, 1, 2, "b").reviewPosition, /reviewPosition must be "top_of_page"/],
    ["review at the end of a back side", (l) => Object.assign(find(l, 1, 2, "b"), { reviewPosition: "end_of_page" }), /review questions go at the top of the second page, never at the end/],
    ["back-side fields on a front", (l) => Object.assign(find(l, 1, 2, "a"), { hasExample: false }), /hasExample is only for a back side/],
    ["an unknown field", (l) => Object.assign(find(l, 1, 2, "a"), { note: "x" }), /note/],
    ["a topic that is not in the map", (l) => void (find(l, 1, 2, "a").topic = 21), /topic 21 is not in the topic map/],
    ["another level", (l) => void (l.unicaLevel = "3"), /unicaLevel must be "9"/],
  ];

  it.each(ROWS)("stops on %s", (_name, edit, problem) => {
    const ladder = structuredClone(validLadder(map));
    edit(ladder);
    expect(problemsOf(ladder)).toMatch(problem);
  });

  it("refuses a file that is not a ladder", () => {
    expect(problemsOf([])).toMatch(/kind "level_ladder"/);
    expect(problemsOf({ ...validLadder(map), lines: "x" })).toMatch(/lines must be a list/);
  });

  it("numbers every side of the level once, from page 1 to page 400", () => {
    const pages = new Set<number>();
    for (let topic = 1; topic <= 20; topic += 1) for (let sheet = 1; sheet <= 10; sheet += 1) for (const side of ["a", "b"] as const) pages.add(unicaPageOf(topic, sheet, side));
    expect([...pages].sort((a, b) => a - b)).toEqual(Array.from({ length: 400 }, (_, i) => i + 1));
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 10 }), (topic, sheet) => {
        const front = unicaPageOf(topic, sheet, "a");
        expect(unicaPageOf(topic, sheet, "b")).toBe(front + 1);
        expect(front % 2).toBe(1);
        expect(Math.ceil(front / 20)).toBe(topic);
      }),
    );
  });
});
