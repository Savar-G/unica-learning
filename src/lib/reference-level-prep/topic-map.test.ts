import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildEvidence } from "@/lib/reference-method/evidence";
import { makeContents, makePage } from "@/lib/reference-method/test-records";
import { checkLadder } from "./ladder";
import { DEMO, demoLevel, demoMethods, firstSheet, titleOf, validLadder } from "./test-level";
import { buildTopicMap, checkTopicMap, unicaPagesOf } from "./topic-map";
import type { TopicMap } from "./types";

function okMap(...args: Parameters<typeof demoLevel>): TopicMap {
  const built = buildTopicMap(DEMO, demoMethods(demoLevel(...args)));
  if (!built.ok) throw new Error(built.problems.join("\n"));
  return built.map;
}

describe("buildTopicMap", () => {
  it("maps twenty topics with their codes, titles, Unica pages, anchors and gaps", () => {
    const map = okMap({ withoutOpener: [20], statuses: { "demo:Z:5a": "machine_read" } });
    expect(map.topics.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `9-${i + 1}`));
    expect(map.topics[0]).toMatchObject({
      title: titleOf(1),
      unicaPages: [1, 20],
      sheets: 10,
      stdTimeMin: [2, 4],
      referenceSheets: [1, 10],
      referenceSheetsFrom: "ten_in_order",
      photographed: ["demo:Z:1a"],
      notVerified: ["demo:Z:5a"],
      unphotographedA: 9,
      unphotographedB: 10,
    });
    expect(map.topics[19]).toMatchObject({ unicaPages: [381, 400], referenceSheets: [191, 200], photographed: ["demo:Z:195a"], unphotographedA: 9 });
    expect(map.topics[1].gaps).toEqual({ noMethod: 1, stepNotKnown: 0 });
    expect(map.topics[1].method.ref).toBe("demo:Z:topic-2");
  });

  it("keeps machine_read pages and machine_read-provenance pages in notVerified even when include_machine_read is true", () => {
    const methods = demoMethods(demoLevel());
    const machineLevel = demoLevel({ statuses: { "demo:Z:5a": "machine_read", "demo:Z:contents": "machine_read" } });
    const withMachine = buildEvidence({ key: { source: DEMO.source, level: DEMO.level, topic: 1 }, ...machineLevel, includeMachineRead: true });
    if (!withMachine.ok) throw new Error(withMachine.problems.join("\n"));
    methods[0] = { ...methods[0], evidence: withMachine.evidence };
    const built = buildTopicMap(DEMO, methods);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.map.topics[0].photographed).toEqual([]);
    expect(built.map.topics[0].notVerified).toEqual(["demo:Z:1a", "demo:Z:5a"]);
    expect(built.map.topics[0].unphotographedA).toBe(10);
    const ladder = validLadder(built.map);
    const line = ladder.lines.find((l) => l.topic === 1 && l.sheet === 5 && l.side === "a");
    if (!line) throw new Error("expected 5a");
    Object.assign(line, { kind: "observed", cites: ["demo:Z:5a"] });
    const checked = checkLadder(ladder, built.map);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.problems.join("\n")).toMatch(/demo:Z:5a is machine_read, so it is not verified/);
  });

  it("takes the sheet ranges of the contents chart when it prints them", () => {
    const topics = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, title: titleOf(i + 1), sheets: [firstSheet(i + 1), firstSheet(i + 1) + 9] as [number, number], std_time_min: [2, 4] as [number, number] }));
    const map = okMap({ contents: makeContents(topics) });
    expect(map.topics.every((t) => t.referenceSheetsFrom === "contents")).toBe(true);
  });

  it.each([
    ["a topic without its method record", () => demoMethods(demoLevel()).slice(1), /the map has 19 topics/],
    ["two records of one topic", () => [...demoMethods(demoLevel()).slice(0, 19), demoMethods(demoLevel())[18]], /topic 19 is in the map twice/],
    [
      "a page outside the ten sheets of its topic",
      () => demoMethods(demoLevel({ extra: [makePage("15a", { title: titleOf(1) })] })),
      /demo:Z:15a is outside the sheets 1 to 10/,
    ],
    [
      "a contents chart with no title",
      () => demoMethods(demoLevel({ contents: makeContents(Array.from({ length: 20 }, (_, i) => ({ n: i + 1, title: i === 3 ? "not_stated" : titleOf(i + 1), sheets: [firstSheet(i + 1), firstSheet(i + 1) + 9] as [number, number], std_time_min: [2, 4] as [number, number] }))) })),
      /demo:Z:topic-4: the contents chart gives no title/,
    ],
  ])("stops on %s", (_name, methods, problem) => {
    const built = buildTopicMap(DEMO, methods());
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.problems.join("\n")).toMatch(problem);
  });
});

describe("checkTopicMap", () => {
  it.each([
    ["a wrong code", (m: TopicMap) => void (m.topics[2].code = "9-4"), /topics\[2\]: the code must be 9-3/],
    ["wrong page bounds", (m: TopicMap) => void (m.topics[4].unicaPages = [80, 99]), /topics\[4\]: the Unica pages must be 81 to 100/],
    ["an empty title", (m: TopicMap) => void (m.topics[5].title = " "), /topics\[5\]: the working title is empty/],
    ["topics out of order", (m: TopicMap) => void m.topics.reverse(), /topics\[0\]: must be topic 1, not 20/],
    ["a missing topic", (m: TopicMap) => void m.topics.pop(), /the map has 19 topics/],
    ["overlapping reference sheets", (m: TopicMap) => void (m.topics[1].referenceSheets = [5, 14]), /overlap the sheets of the topic before it/],
  ])("finds %s", (_name, edit, problem) => {
    const map = structuredClone(okMap());
    expect(checkTopicMap(map)).toEqual([]);
    edit(map);
    expect(checkTopicMap(map).join("\n")).toMatch(problem);
  });

  it("gives each topic twenty contiguous pages, and the twenty topics pages 1 to 400", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 19 }), (topic) => {
        const [first, last] = unicaPagesOf(topic);
        expect(last - first + 1).toBe(20);
        expect(unicaPagesOf(topic + 1)[0]).toBe(last + 1);
      }),
    );
    expect(unicaPagesOf(1)[0]).toBe(1);
    expect(unicaPagesOf(20)[1]).toBe(400);
  });
});
